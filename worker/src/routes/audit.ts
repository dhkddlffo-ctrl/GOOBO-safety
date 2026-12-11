/**
 * 감사 로그 라우트 — 설계서 §4.6
 *
 * 조회와 CSV 내보내기만 있습니다. **삭제 API 를 만들지 않습니다**(append-only).
 * 최고관리자만 조회할 수 있습니다.
 */

import type { Ctx } from '../lib/types';
import { json, matchPath } from '../lib/http';
import { requireOwner } from '../lib/session';

interface AuditRow {
  id: string;
  at: string;
  account_id: string;
  username: string;
  name: string;
  action: string;
  area: string;
  summary: string;
  site_id: number | null;
  site_name: string | null;
  doc_id: string | null;
  sha256: string | null;
}

const csvCell = (value: string | number | null | undefined): string => {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

const fmtTime = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
};

const ACTION_LABEL: Record<string, string> = {
  login: '로그인',
  logout: '로그아웃',
  'login-fail': '로그인 실패',
  create: '작성',
  update: '수정',
  delete: '삭제',
  export: '내보내기',
  restore: '복원',
  account: '계정',
  lock: '확정',
};

export const handleAudit = async (ctx: Ctx): Promise<Response | null> => {
  const { url } = ctx;

  const isExport = matchPath('/api/audit/export', url.pathname);
  const isList = matchPath('/api/audit', url.pathname);
  if ((!isList && !isExport) || ctx.req.method !== 'GET') return null;

  requireOwner(ctx);

  const action = url.searchParams.get('action') ?? '';
  const area = url.searchParams.get('area') ?? '';
  const q = (url.searchParams.get('q') ?? '').trim();
  const siteId = url.searchParams.get('siteId');
  const from = url.searchParams.get('from');
  const to = url.searchParams.get('to');
  const limitRaw = Number(url.searchParams.get('limit') ?? '500');
  const limit = Math.min(Math.max(Number.isFinite(limitRaw) ? limitRaw : 500, 1), 1000);

  const where: string[] = [];
  const values: (string | number)[] = [];
  if (action) {
    where.push('action = ?');
    values.push(action);
  }
  if (area) {
    where.push('area = ?');
    values.push(area);
  }
  if (siteId && Number.isFinite(Number(siteId))) {
    where.push('site_id = ?');
    values.push(Number(siteId));
  }
  if (from) {
    where.push('at >= ?');
    values.push(from);
  }
  if (to) {
    where.push('at <= ?');
    values.push(to);
  }
  if (q) {
    where.push('(summary LIKE ? OR area LIKE ? OR name LIKE ? OR username LIKE ?)');
    const like = `%${q}%`;
    values.push(like, like, like, like);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const { results } = await ctx.env.DB.prepare(
    `SELECT id, at, account_id, username, name, action, area, summary,
            site_id, site_name, doc_id, sha256
       FROM audit_logs ${whereSql}
      ORDER BY at DESC
      LIMIT ?`,
  )
    .bind(...values, limit)
    .all<AuditRow>();

  const logs = results.map(r => ({
    id: r.id,
    at: r.at,
    accountId: r.account_id,
    username: r.username,
    name: r.name,
    action: r.action,
    area: r.area,
    summary: r.summary,
    ...(typeof r.site_id === 'number' ? { siteId: r.site_id } : {}),
    ...(r.site_name ? { siteName: r.site_name } : {}),
    ...(r.doc_id ? { docId: r.doc_id } : {}),
    ...(r.sha256 ? { sha256: r.sha256 } : {}),
  }));

  if (isExport) {
    const head = ['일시', '행위', '영역', '내용', '성명', '아이디', '현장', '해시'];
    const rows = results.map(r =>
      [
        fmtTime(r.at),
        ACTION_LABEL[r.action] ?? r.action,
        r.area,
        r.summary,
        r.name,
        r.username,
        r.site_name ?? '',
        r.sha256 ?? '',
      ]
        .map(csvCell)
        .join(','),
    );
    /* 엑셀에서 한글이 깨지지 않도록 BOM 을 붙입니다. */
    const csv = `\uFEFF${[head.join(','), ...rows].join('\r\n')}`;
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '');
    return new Response(csv, {
      status: 200,
      headers: {
        'content-type': 'text/csv; charset=utf-8',
        'content-disposition': `attachment; filename="audit-${stamp}.csv"`,
        'cache-control': 'no-store',
      },
    });
  }

  return json(logs);
};
