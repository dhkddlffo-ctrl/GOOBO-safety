/**
 * 본사 게시판 라우트 — 2단계
 *
 * 왜 필요한가:
 *   지금까지 게시글은 브라우저(gubo_hq_posts)에만 쌓여서, 한 PC 에 올린 글이
 *   다른 PC 에서 보이지 않았습니다. 이 라우트가 그 글을 D1 으로 옮깁니다.
 *
 * 권한
 *   읽기  → 로그인한 사람이면 누구나 (현장 안전관리자도 본사 자료를 봐야 합니다)
 *   쓰기  → 최고관리자(owner) 만
 *
 * ⚠️ 첨부 '본문'은 여기서 다루지 않습니다. R2 가 켜진 뒤 별도 단계에서 붙입니다.
 *    지금은 첨부 '정보'(파일명·크기·해시키)만 hq_posts.attachments_json 에 둡니다.
 */

import type { Ctx } from '../lib/types';
import { HttpError, json, matchPath, readJson } from '../lib/http';
import { logAudit } from '../lib/audit';
import { requireOwner, requireUser } from '../lib/session';

interface HqPostRow {
  id: string;
  category: string;
  subcategory: string | null;
  title: string;
  body: string | null;
  attachments_json: string | null;
  series_id: string;
  version: string;
  revision_summary: string | null;
  status: string;
  effective_date: string | null;
  legal_basis: string | null;
  pinned: number;
  important: number;
  require_ack: number;
  tags_json: string | null;
  author: string;
  author_id: string | null;
  views: number;
  created_at: string;
  updated_at: string;
}

/** DB 행 → 앱 HqPost (화면이 그대로 쓰는 모양) */
const toPost = (row: HqPostRow) => {
  const parse = <T>(raw: string | null, fallback: T): T => {
    if (!raw) return fallback;
    try {
      const parsed = JSON.parse(raw);
      return (parsed ?? fallback) as T;
    } catch {
      return fallback;
    }
  };

  return {
    id: row.id,
    category: row.category,
    ...(row.subcategory ? { subcategory: row.subcategory } : {}),
    title: row.title,
    ...(row.body ? { body: row.body } : {}),
    attachments: parse<unknown[]>(row.attachments_json, []),
    seriesId: row.series_id,
    version: row.version,
    ...(row.revision_summary ? { revisionSummary: row.revision_summary } : {}),
    status: row.status === 'archived' ? ('archived' as const) : ('active' as const),
    ...(row.effective_date ? { effectiveDate: row.effective_date } : {}),
    ...(row.legal_basis ? { legalBasis: row.legal_basis } : {}),
    ...(row.pinned ? { pinned: true } : {}),
    ...(row.important ? { important: true } : {}),
    ...(row.require_ack ? { requireAck: true } : {}),
    tags: parse<string[]>(row.tags_json, []),
    author: row.author,
    views: row.views,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const POST_COLS = `id, category, subcategory, title, body, attachments_json,
  series_id, version, revision_summary, status, effective_date, legal_basis,
  pinned, important, require_ack, tags_json, author, author_id, views,
  created_at, updated_at`;

/** 저장 요청 본문 — 화면이 보내는 HqPost 모양 */
interface PostInput {
  id?: string;
  category?: string;
  subcategory?: string;
  title?: string;
  body?: string;
  attachments?: unknown[];
  seriesId?: string;
  version?: string;
  revisionSummary?: string;
  status?: string;
  effectiveDate?: string;
  legalBasis?: string;
  pinned?: boolean;
  important?: boolean;
  requireAck?: boolean;
  tags?: string[];
  author?: string;
  views?: number;
  createdAt?: string;
  /** true 면 같은 seriesId 의 다른 글을 구본으로 내립니다. */
  archiveOthers?: boolean;
}

const text = (value: unknown, max: number): string =>
  typeof value === 'string' ? value.slice(0, max) : '';

const LIMIT_JSON = 4 * 1024 * 1024; // 글 1건 본문 상한 (첨부 본문은 제외)

export const handlePosts = async (ctx: Ctx): Promise<Response | null> => {
  const { url } = ctx;

  /* ---------- GET /api/posts  (목록) ---------- */
  if (matchPath('/api/posts', url.pathname) && ctx.req.method === 'GET') {
    requireUser(ctx);
    const { results } = await ctx.env.DB.prepare(
      `SELECT ${POST_COLS} FROM hq_posts
        WHERE deleted_at IS NULL
        ORDER BY created_at DESC`,
    ).all<HqPostRow>();
    return json(results.map(toPost));
  }

  /* ---------- POST /api/posts  (등록 — owner) ---------- */
  if (matchPath('/api/posts', url.pathname) && ctx.req.method === 'POST') {
    const user = requireOwner(ctx);
    const body = await readJson<PostInput>(ctx.req);

    const title = text(body.title, 300).trim();
    if (!title) throw new HttpError(400, 'missing_title', '제목을 입력해 주세요.');

    const now = new Date().toISOString();
    const id = text(body.id, 100).trim() || `hq-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const attachmentsJson = JSON.stringify(Array.isArray(body.attachments) ? body.attachments : []);
    if (attachmentsJson.length > LIMIT_JSON) {
      throw new HttpError(413, 'too_large', '글 정보가 너무 큽니다.');
    }

    await ctx.env.DB.prepare(
      `INSERT INTO hq_posts
         (id, category, subcategory, title, body, attachments_json, series_id, version,
          revision_summary, status, effective_date, legal_basis, pinned, important,
          require_ack, tags_json, author, author_id, views, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         category         = excluded.category,
         subcategory      = excluded.subcategory,
         title            = excluded.title,
         body             = excluded.body,
         attachments_json = excluded.attachments_json,
         series_id        = excluded.series_id,
         version          = excluded.version,
         revision_summary = excluded.revision_summary,
         status           = excluded.status,
         effective_date   = excluded.effective_date,
         legal_basis      = excluded.legal_basis,
         pinned           = excluded.pinned,
         important        = excluded.important,
         require_ack      = excluded.require_ack,
         tags_json        = excluded.tags_json,
         author           = excluded.author,
         updated_at       = excluded.updated_at`,
    )
      .bind(
        id,
        text(body.category, 100),
        body.subcategory ? text(body.subcategory, 100) : null,
        title,
        body.body ? text(body.body, 200_000) : null,
        attachmentsJson,
        text(body.seriesId, 100) || id,
        text(body.version, 40) || 'v1.0',
        body.revisionSummary ? text(body.revisionSummary, 500) : null,
        body.status === 'archived' ? 'archived' : 'active',
        body.effectiveDate ? text(body.effectiveDate, 40) : null,
        body.legalBasis ? text(body.legalBasis, 300) : null,
        body.pinned ? 1 : 0,
        body.important ? 1 : 0,
        body.requireAck ? 1 : 0,
        JSON.stringify(Array.isArray(body.tags) ? body.tags.slice(0, 50) : []),
        text(body.author, 100) || user.name,
        user.id,
        typeof body.views === 'number' && body.views >= 0 ? Math.floor(body.views) : 0,
        text(body.createdAt, 40) || now,
        now,
      )
      .run();

    /* 새 개정본을 올리면 같은 계열의 이전 글을 구본으로 내립니다. */
    if (body.archiveOthers) {
      await ctx.env.DB.prepare(
        `UPDATE hq_posts SET status = 'archived', updated_at = ?
          WHERE series_id = ? AND id <> ? AND deleted_at IS NULL`,
      )
        .bind(now, text(body.seriesId, 100) || id, id)
        .run();
    }

    await logAudit(ctx, {
      action: 'create',
      area: '본사 게시판',
      summary: `게시글 등록 — ${title}`,
      docId: id,
    });
    return json({ ok: true, id });
  }

  /* ---------- /api/posts/:id ---------- */
  const params = matchPath('/api/posts/:id', url.pathname);
  if (params) {
    const id = params.id;

    /* 조회수 +1 (로그인한 사람이면 누구나) */
    if (ctx.req.method === 'PATCH') {
      const body = await readJson<{ views?: number; patch?: PostInput }>(ctx.req);

      /* 조회수만 올리는 경우 — 글쓴이 권한 없이도 됩니다. */
      if (typeof body.views === 'number' && !body.patch) {
        requireUser(ctx);
        await ctx.env.DB.prepare(
          'UPDATE hq_posts SET views = views + 1 WHERE id = ? AND deleted_at IS NULL',
        )
          .bind(id)
          .run();
        return json({ ok: true });
      }

      requireOwner(ctx);
      const patch = body.patch ?? {};
      const now = new Date().toISOString();
      const sets: string[] = [];
      const values: (string | number | null)[] = [];

      if (patch.title !== undefined) {
        sets.push('title = ?');
        values.push(text(patch.title, 300));
      }
      if (patch.body !== undefined) {
        sets.push('body = ?');
        values.push(text(patch.body, 200_000) || null);
      }
      if (patch.category !== undefined) {
        sets.push('category = ?');
        values.push(text(patch.category, 100));
      }
      if (patch.status !== undefined) {
        sets.push('status = ?');
        values.push(patch.status === 'archived' ? 'archived' : 'active');
      }
      if (patch.attachments !== undefined) {
        sets.push('attachments_json = ?');
        values.push(JSON.stringify(Array.isArray(patch.attachments) ? patch.attachments : []));
      }
      if (sets.length === 0) return json({ ok: true });

      sets.push('updated_at = ?');
      values.push(now);
      await ctx.env.DB.prepare(
        `UPDATE hq_posts SET ${sets.join(', ')} WHERE id = ? AND deleted_at IS NULL`,
      )
        .bind(...values, id)
        .run();

      await logAudit(ctx, {
        action: 'update',
        area: '본사 게시판',
        summary: `게시글 수정 — ${text(patch.title, 300) || id}`,
        docId: id,
      });
      return json({ ok: true, updatedAt: now });
    }

    /* 삭제 — 소프트 삭제 (행을 지우지 않습니다) */
    if (ctx.req.method === 'DELETE') {
      requireOwner(ctx);
      const now = new Date().toISOString();
      await ctx.env.DB.prepare(
        'UPDATE hq_posts SET deleted_at = ?, updated_at = ? WHERE id = ?',
      )
        .bind(now, now, id)
        .run();
      await logAudit(ctx, {
        action: 'delete',
        area: '본사 게시판',
        summary: `게시글 삭제 — ${id}`,
        docId: id,
      });
      return json({ ok: true });
    }
  }

  return null;
};
