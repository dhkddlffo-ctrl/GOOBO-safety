/**
 * 현장 라우트 — 설계서 §4.3
 *
 * ⚠️ 강제 지점 ①: `GET /api/sites` 는 **목록 자체를 필터링**합니다.
 *    manager 에게 배정된 현장이 없으면 빈 배열이 돌아갑니다.
 */

import type { Ctx, SiteRow } from '../lib/types';
import { HttpError, json, matchPath, readJson } from '../lib/http';
import { logAudit } from '../lib/audit';
import { requireOwner, requireUser } from '../lib/session';
import { accessibleSiteIds, assertSiteAccess, siteNameOf } from '../lib/access';

const toSite = (row: SiteRow) => ({
  id: row.id,
  name: row.name,
  location: row.location,
  status: row.status as 'active' | 'inactive' | 'completed',
  ...(row.completed_at ? { completedAt: row.completed_at } : {}),
});

const SITE_COLS = 'id, name, location, status, completed_at, created_at, updated_at';

export const handleSites = async (ctx: Ctx): Promise<Response | null> => {
  const { url } = ctx;

  /* ---------- GET /api/sites ---------- */
  if (matchPath('/api/sites', url.pathname) && ctx.req.method === 'GET') {
    const user = requireUser(ctx);

    /* ?status=completed 로 준공 현장만 받을 수 있습니다. */
    const statusFilter = url.searchParams.get('status');

    const allowed = await accessibleSiteIds(ctx, user);
    if (allowed !== null && allowed.length === 0) return json([]);

    const statusClause = statusFilter ? ' AND status = ?' : '';
    const sql = `SELECT ${SITE_COLS} FROM sites WHERE 1=1${statusClause} ORDER BY id`;

    if (allowed === null) {
      const stmt = statusFilter
        ? ctx.env.DB.prepare(sql).bind(statusFilter)
        : ctx.env.DB.prepare(sql);
      const { results } = await stmt.all<SiteRow>();
      return json(results.map(toSite));
    }

    const placeholders = allowed.map(() => '?').join(',');
    const sqlScoped =
      `SELECT ${SITE_COLS} FROM sites WHERE id IN (${placeholders})` +
      `${statusClause} ORDER BY id`;
    const bindings: (string | number)[] = [...allowed];
    if (statusFilter) bindings.push(statusFilter);
    const { results } = await ctx.env.DB.prepare(sqlScoped)
      .bind(...bindings)
      .all<SiteRow>();
    return json(results.map(toSite));
  }

  /* ---------- POST /api/sites (owner) ---------- */
  if (matchPath('/api/sites', url.pathname) && ctx.req.method === 'POST') {
    requireOwner(ctx);
    const body = await readJson<{ name?: string; location?: string }>(ctx.req);
    const name = (body.name ?? '').trim();
    if (!name) throw new HttpError(400, 'bad_name', '현장 이름을 입력해주세요.');

    /* id 는 서버가 정합니다. 기존 최대값+1 (앱의 generateSiteId 와 같은 규칙이되,
       삭제된 id 를 재사용하지 않도록 최대값 기준으로만 올립니다). */
    const maxRow = await ctx.env.DB.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM sites').first<{
      m: number;
    }>();
    const nextId = (maxRow?.m ?? 0) + 1;

    const now = new Date().toISOString();
    await ctx.env.DB.prepare(
      `INSERT INTO sites (id, name, location, status, created_at, updated_at)
       VALUES (?, ?, ?, 'active', ?, ?)`,
    )
      .bind(nextId, name, (body.location ?? '').trim(), now, now)
      .run();

    await logAudit(ctx, {
      action: 'create',
      area: '현장',
      summary: `현장 등록 — ${name}`,
      siteId: nextId,
      siteName: name,
    });
    return json({ id: nextId }, 201);
  }

  /* ---------- /api/sites/:id ---------- */
  {
    const params = matchPath('/api/sites/:id', url.pathname);
    if (params) {
      const siteId = Number(params.id);
      const user = requireUser(ctx);
      await assertSiteAccess(ctx, user, siteId);

      if (ctx.req.method === 'GET') {
        const row = await ctx.env.DB.prepare(`SELECT ${SITE_COLS} FROM sites WHERE id = ?`)
          .bind(siteId)
          .first<SiteRow>();
        if (!row) throw new HttpError(404, 'not_found', '현장을 찾을 수 없습니다.');
        return json(toSite(row));
      }

      if (ctx.req.method === 'PATCH') {
        requireOwner(ctx);
        const body = await readJson<{
          name?: string;
          location?: string;
          status?: 'active' | 'inactive' | 'completed';
        }>(ctx.req);

        const sets: string[] = [];
        const values: (string | number | null)[] = [];
        if (body.name !== undefined) {
          if (!body.name.trim()) throw new HttpError(400, 'bad_name', '현장 이름을 입력해주세요.');
          sets.push('name = ?');
          values.push(body.name.trim());
        }
        if (body.location !== undefined) {
          sets.push('location = ?');
          values.push(body.location.trim());
        }
        if (body.status !== undefined) {
          const status = ['active', 'inactive', 'completed'].includes(body.status)
            ? body.status
            : 'active';
          sets.push('status = ?');
          values.push(status);
          sets.push('completed_at = ?');
          values.push(status === 'completed' ? new Date().toISOString() : null);
        }
        if (sets.length === 0) return json({ ok: true });

        sets.push('updated_at = ?');
        values.push(new Date().toISOString());
        values.push(siteId);
        await ctx.env.DB.prepare(`UPDATE sites SET ${sets.join(', ')} WHERE id = ?`)
          .bind(...values)
          .run();

        await logAudit(ctx, {
          action: 'update',
          area: '현장',
          summary: `현장 정보 수정 — ${await siteNameOf(ctx, siteId)}`,
          siteId,
          siteName: await siteNameOf(ctx, siteId),
        });
        return json({ ok: true });
      }

      if (ctx.req.method === 'DELETE') {
        requireOwner(ctx);
        const name = await siteNameOf(ctx, siteId);
        if (!name) throw new HttpError(404, 'not_found', '현장을 찾을 수 없습니다.');
        await ctx.env.DB.prepare('DELETE FROM sites WHERE id = ?').bind(siteId).run();
        await logAudit(ctx, {
          action: 'delete',
          area: '현장',
          summary: `현장 삭제 — ${name}`,
          siteId: siteId as number,
          siteName: name,
        });
        return json({ ok: true });
      }
    }
  }

  /* ---------- /api/sites/:id/info ---------- */
  {
    const params = matchPath('/api/sites/:id/info', url.pathname);
    if (params) {
      const siteId = Number(params.id);
      const user = requireUser(ctx);
      await assertSiteAccess(ctx, user, siteId);

      if (ctx.req.method === 'GET') {
        const row = await ctx.env.DB.prepare(
          'SELECT site_id, site_name, data_json, updated_at FROM site_info WHERE site_id = ?',
        )
          .bind(siteId)
          .first<{ site_id: number; site_name: string; data_json: string; updated_at: string }>();
        if (!row) return json(null);
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(row.data_json);
        } catch {
          parsed = null;
        }
        return json({ siteId: row.site_id, siteName: row.site_name, data: parsed, updatedAt: row.updated_at });
      }

      if (ctx.req.method === 'PUT') {
        const body = await readJson<{ data?: unknown; siteName?: string }>(ctx.req);
        if (body.data === undefined) {
          throw new HttpError(400, 'missing_data', '저장할 현장 정보가 없습니다.');
        }
        const dataJson = JSON.stringify(body.data);
        if (dataJson.length > 1024 * 1024) {
          throw new HttpError(413, 'too_large', '현장 정보가 1MB 를 넘습니다. 첨부는 파일로 올려주세요.');
        }
        const now = new Date().toISOString();
        const siteName = (body.siteName ?? (await siteNameOf(ctx, siteId))).slice(0, 200);

        await ctx.env.DB.prepare(
          `INSERT INTO site_info (site_id, site_name, data_json, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(site_id) DO UPDATE SET
             site_name = excluded.site_name,
             data_json = excluded.data_json,
             updated_at = excluded.updated_at`,
        )
          .bind(siteId, siteName, dataJson, now)
          .run();

        await logAudit(ctx, {
          action: 'update',
          area: '현장',
          summary: `현장 기본정보 저장 — ${siteName}`,
          siteId,
          siteName,
        });
        return json({ ok: true, updatedAt: now });
      }
    }
  }

  /* ---------- /api/sites/:id/org (안전조직도) ---------- */
  {
    const params = matchPath('/api/sites/:id/org', url.pathname);
    if (params) {
      const siteId = Number(params.id);
      const user = requireUser(ctx);
      await assertSiteAccess(ctx, user, siteId);

      if (ctx.req.method === 'GET') {
        const row = await ctx.env.DB.prepare(
          'SELECT site_id, site_name, data_json, updated_at FROM org_charts WHERE site_id = ?',
        )
          .bind(siteId)
          .first<{ site_id: number; site_name: string; data_json: string; updated_at: string }>();
        /* 아직 저장된 조직도가 없으면 null — 화면이 기본 서식을 씁니다. */
        if (!row) return json(null);
        let parsed: unknown = null;
        try {
          parsed = JSON.parse(row.data_json);
        } catch {
          parsed = null;
        }
        return json({
          siteId: row.site_id,
          siteName: row.site_name,
          data: parsed,
          updatedAt: row.updated_at,
        });
      }

      if (ctx.req.method === 'PUT') {
        const body = await readJson<{ data?: unknown; siteName?: string }>(ctx.req);
        if (body.data === undefined) {
          throw new HttpError(400, 'missing_data', '저장할 안전조직도가 없습니다.');
        }
        const dataJson = JSON.stringify(body.data);
        if (dataJson.length > 1024 * 1024) {
          throw new HttpError(413, 'too_large', '안전조직도가 1MB 를 넘습니다.');
        }
        const now = new Date().toISOString();
        const siteName = (body.siteName ?? (await siteNameOf(ctx, siteId))).slice(0, 200);

        await ctx.env.DB.prepare(
          `INSERT INTO org_charts (site_id, site_name, data_json, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?)
           ON CONFLICT(site_id) DO UPDATE SET
             site_name  = excluded.site_name,
             data_json  = excluded.data_json,
             updated_by = excluded.updated_by,
             updated_at = excluded.updated_at`,
        )
          .bind(siteId, siteName, dataJson, user.id, now)
          .run();

        await logAudit(ctx, {
          action: 'update',
          area: '안전조직도',
          summary: `${siteName} 안전조직도 저장`,
          siteId,
          siteName,
        });
        return json({ ok: true, updatedAt: now });
      }

      if (ctx.req.method === 'DELETE') {
        const siteName = await siteNameOf(ctx, siteId);
        await ctx.env.DB.prepare('DELETE FROM org_charts WHERE site_id = ?').bind(siteId).run();
        await logAudit(ctx, {
          action: 'delete',
          area: '안전조직도',
          summary: `${siteName} 안전조직도 삭제`,
          siteId,
          siteName,
        });
        return json({ ok: true });
      }
    }
  }

  return null;
};
