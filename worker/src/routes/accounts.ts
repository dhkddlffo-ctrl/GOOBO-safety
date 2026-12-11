/**
 * 계정 관리 라우트 — 최고관리자 전용 (설계서 §4.2)
 *
 * 기존 localStorage 계정(gubo_accounts)을 그대로 옮길 수 있도록
 * salt · password_hash 를 복사하는 이전 경로를 함께 둡니다.
 */

import type { AccountRow, Ctx, Role } from '../lib/types';
import { HttpError, json, matchPath, readJson } from '../lib/http';
import { hashPassword, newId, randomHex } from '../lib/crypto';
import { logAudit } from '../lib/audit';
import { requireOwner } from '../lib/session';

const USERNAME_PATTERN = /^[a-zA-Z0-9_]{4,20}$/;
const MIN_PASSWORD_LENGTH = 4;

const publicAccount = (row: AccountRow) => ({
  id: row.id,
  username: row.username,
  name: row.name,
  role: (row.role === 'owner' ? 'owner' : 'manager') as Role,
  mustChangePassword: row.must_change_password === 1,
  disabled: row.disabled === 1,
  lastLoginAt: row.last_login_at ?? undefined,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

export const handleAccounts = async (ctx: Ctx): Promise<Response | null> => {
  const { url } = ctx;

  /* ---------- GET /api/accounts ---------- */
  if (matchPath('/api/accounts', url.pathname) && ctx.req.method === 'GET') {
    requireOwner(ctx);
    const { results } = await ctx.env.DB.prepare(
      `SELECT id, username, name, role, salt, password_hash, must_change_password,
              disabled, last_login_at, created_at, updated_at
         FROM accounts ORDER BY username`,
    ).all<AccountRow>();
    return json(results.map(publicAccount));
  }

  /* ---------- POST /api/accounts ---------- */
  if (matchPath('/api/accounts', url.pathname) && ctx.req.method === 'POST') {
    requireOwner(ctx);
    const body = await readJson<{
      username?: string;
      name?: string;
      role?: Role;
      password?: string;
      /** 기존 로컬 계정 이전용 — 있으면 password 대신 그대로 씁니다 */
      salt?: string;
      passwordHash?: string;
    }>(ctx.req);

    const username = (body.username ?? '').trim();
    const name = (body.name ?? '').trim();
    const role: Role = body.role === 'owner' ? 'owner' : 'manager';

    if (!USERNAME_PATTERN.test(username)) {
      throw new HttpError(400, 'bad_username', '아이디는 영문·숫자·밑줄 4~20자로 입력해주세요.');
    }
    if (!name) throw new HttpError(400, 'bad_name', '성명을 입력해주세요.');

    const dup = await ctx.env.DB.prepare('SELECT 1 AS ok FROM accounts WHERE username = ?')
      .bind(username)
      .first<{ ok: number }>();
    if (dup) throw new HttpError(409, 'duplicate', '이미 사용 중인 아이디입니다.');

    let salt: string;
    let passwordHash: string;
    if (body.salt && body.passwordHash) {
      /* 이전 모드 — 이미 해시된 값을 그대로 옮깁니다. */
      salt = body.salt;
      passwordHash = body.passwordHash;
    } else {
      const password = body.password ?? '';
      if (password.length < MIN_PASSWORD_LENGTH) {
        throw new HttpError(400, 'weak_password', `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`);
      }
      salt = randomHex();
      passwordHash = await hashPassword(password, salt);
    }

    const now = new Date().toISOString();
    const id = newId('acc');
    await ctx.env.DB.prepare(
      `INSERT INTO accounts
         (id, username, name, role, salt, password_hash, must_change_password,
          disabled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?)`,
    )
      .bind(id, username, name, role, salt, passwordHash, now, now)
      .run();

    await logAudit(ctx, {
      action: 'account',
      area: '계정',
      summary: `계정 추가 — ${name}(${username}) ${role === 'owner' ? '최고관리자' : '관리자'}`,
    });
    return json({ id }, 201);
  }

  /* ---------- PATCH /api/accounts/:id ---------- */
  {
    const params = matchPath('/api/accounts/:id', url.pathname);
    if (params && ctx.req.method === 'PATCH') {
      requireOwner(ctx);
      const body = await readJson<{ name?: string; role?: Role; disabled?: boolean }>(ctx.req);
      const target = await ctx.env.DB.prepare('SELECT id, role, disabled FROM accounts WHERE id = ?')
        .bind(params.id)
        .first<{ id: string; role: string; disabled: number }>();
      if (!target) throw new HttpError(404, 'not_found', '계정을 찾을 수 없습니다.');

      if (body.name !== undefined && !body.name.trim()) {
        throw new HttpError(400, 'bad_name', '성명을 입력해주세요.');
      }

      /* 마지막 최고관리자는 권한을 내리거나 중지할 수 없습니다. */
      const owners = await ctx.env.DB.prepare(
        "SELECT COUNT(*) AS n FROM accounts WHERE role = 'owner' AND disabled = 0",
      ).first<{ n: number }>();
      const isLastOwner = target.role === 'owner' && (owners?.n ?? 0) <= 1;
      if (isLastOwner && body.role === 'manager') {
        throw new HttpError(400, 'last_owner', '최고관리자가 한 명뿐이라 권한을 내릴 수 없습니다.');
      }
      if (isLastOwner && body.disabled === true) {
        throw new HttpError(400, 'last_owner', '최고관리자가 한 명뿐이라 사용 중지할 수 없습니다.');
      }

      const sets: string[] = [];
      const values: (string | number)[] = [];
      if (body.name !== undefined) {
        sets.push('name = ?');
        values.push(body.name.trim());
      }
      if (body.role !== undefined) {
        sets.push('role = ?');
        values.push(body.role === 'owner' ? 'owner' : 'manager');
      }
      if (body.disabled !== undefined) {
        sets.push('disabled = ?');
        values.push(body.disabled ? 1 : 0);
      }
      if (sets.length === 0) return json({ ok: true });

      sets.push('updated_at = ?');
      values.push(new Date().toISOString());
      values.push(params.id);
      await ctx.env.DB.prepare(`UPDATE accounts SET ${sets.join(', ')} WHERE id = ?`)
        .bind(...values)
        .run();

      /* 중지시킨 계정의 세션은 즉시 끊습니다. */
      if (body.disabled === true) {
        await ctx.env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(params.id).run();
      }

      await logAudit(ctx, { action: 'account', area: '계정', summary: `계정 수정 — ${params.id}` });
      return json({ ok: true });
    }
  }

  /* ---------- POST /api/accounts/:id/password ---------- */
  {
    const params = matchPath('/api/accounts/:id/password', url.pathname);
    if (params && ctx.req.method === 'POST') {
      requireOwner(ctx);
      const body = await readJson<{ password?: string }>(ctx.req);
      const password = body.password ?? '';
      if (password.length < MIN_PASSWORD_LENGTH) {
        throw new HttpError(400, 'weak_password', `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`);
      }
      const exists = await ctx.env.DB.prepare('SELECT 1 AS ok FROM accounts WHERE id = ?')
        .bind(params.id)
        .first<{ ok: number }>();
      if (!exists) throw new HttpError(404, 'not_found', '계정을 찾을 수 없습니다.');

      const salt = randomHex();
      const passwordHash = await hashPassword(password, salt);
      await ctx.env.DB.prepare(
        `UPDATE accounts SET salt = ?, password_hash = ?, must_change_password = 0, updated_at = ?
          WHERE id = ?`,
      )
        .bind(salt, passwordHash, new Date().toISOString(), params.id)
        .run();
      await ctx.env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(params.id).run();

      await logAudit(ctx, {
        action: 'account',
        area: '계정',
        summary: `비밀번호 재설정 — ${params.id}`,
      });
      return json({ ok: true });
    }
  }

  /* ---------- DELETE /api/accounts/:id ---------- */
  {
    const params = matchPath('/api/accounts/:id', url.pathname);
    if (params && ctx.req.method === 'DELETE') {
      requireOwner(ctx);
      const target = await ctx.env.DB.prepare('SELECT id, role, username, name FROM accounts WHERE id = ?')
        .bind(params.id)
        .first<{ id: string; role: string; username: string; name: string }>();
      if (!target) throw new HttpError(404, 'not_found', '계정을 찾을 수 없습니다.');

      const owners = await ctx.env.DB.prepare(
        "SELECT COUNT(*) AS n FROM accounts WHERE role = 'owner' AND disabled = 0",
      ).first<{ n: number }>();
      if (target.role === 'owner' && (owners?.n ?? 0) <= 1) {
        throw new HttpError(400, 'last_owner', '최고관리자가 한 명뿐이라 삭제할 수 없습니다.');
      }

      await ctx.env.DB.prepare('DELETE FROM accounts WHERE id = ?').bind(params.id).run();
      await logAudit(ctx, {
        action: 'account',
        area: '계정',
        summary: `계정 삭제 — ${target.name}(${target.username})`,
      });
      return json({ ok: true });
    }
  }

  /* ---------- PUT /api/accounts/:id/sites (현장 배정) ---------- */
  {
    const params = matchPath('/api/accounts/:id/sites', url.pathname);
    if (params && ctx.req.method === 'PUT') {
      const me = requireOwner(ctx);
      const body = await readJson<{ siteIds?: number[] }>(ctx.req);
      const siteIds = Array.isArray(body.siteIds) ? body.siteIds : [];

      const exists = await ctx.env.DB.prepare('SELECT 1 AS ok FROM accounts WHERE id = ?')
        .bind(params.id)
        .first<{ ok: number }>();
      if (!exists) throw new HttpError(404, 'not_found', '계정을 찾을 수 없습니다.');

      const now = new Date().toISOString();
      /* 배정은 "이 목록으로 교체"입니다. 한 트랜잭션으로 처리합니다. */
      const statements = [
        ctx.env.DB.prepare('DELETE FROM account_sites WHERE account_id = ?').bind(params.id),
        ...siteIds
          .filter(id => Number.isInteger(id) && (id as number) > 0)
          .map(id =>
            ctx.env.DB.prepare(
              'INSERT OR IGNORE INTO account_sites (account_id, site_id, granted_at, granted_by) VALUES (?, ?, ?, ?)',
            ).bind(params.id, id, now, me.id),
          ),
      ];
      await ctx.env.DB.batch(statements);

      await logAudit(ctx, {
        action: 'account',
        area: '계정',
        summary: `현장 배정 변경 — ${params.id} (${siteIds.length}곳)`,
      });
      return json({ ok: true, siteIds });
    }
  }

  return null;
};
