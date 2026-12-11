/**
 * 인증 라우트 — 로그인 / 로그아웃 / 내 정보 / 비밀번호 변경
 *
 * 설계서 §4.1. 세션 쿠키는 HttpOnly 이므로 클라이언트 JS 로 읽을 수 없습니다.
 */

import type { AccountRow, Ctx } from '../lib/types';
import { HttpError, json, matchPath, readJson } from '../lib/http';
import { hashPassword, randomHex, safeEqual } from '../lib/crypto';
import { logAudit } from '../lib/audit';
import {
  buildClearCookie,
  buildSessionCookie,
  createSession,
  deleteSession,
  readSessionToken,
  requireUser,
} from '../lib/session';

const ACCOUNT_COLS =
  'id, username, name, role, salt, password_hash, must_change_password, disabled, last_login_at, created_at, updated_at';

const sessionMaxAge = (env: Ctx['env']): number => {
  const n = Number(env.SESSION_HOURS ?? '12');
  const hours = Number.isFinite(n) && n > 0 && n <= 24 * 30 ? n : 12;
  return Math.floor(hours * 3600);
};

export const handleAuth = async (ctx: Ctx): Promise<Response | null> => {
  const { url } = ctx;

  /* ---------- POST /api/auth/login ---------- */
  if (matchPath('/api/auth/login', url.pathname) && ctx.req.method === 'POST') {
    const body = await readJson<{ username?: string; password?: string }>(ctx.req);
    const username = (body.username ?? '').trim();
    const password = body.password ?? '';
    if (!username || !password) {
      throw new HttpError(400, 'missing_fields', '아이디와 비밀번호를 입력해주세요.');
    }

    const row = await ctx.env.DB.prepare(`SELECT ${ACCOUNT_COLS} FROM accounts WHERE username = ?`)
      .bind(username)
      .first<AccountRow>();

    if (!row || row.disabled === 1) {
      await logAudit(ctx, {
        action: 'login-fail',
        area: '접속',
        summary: `로그인 실패 (아이디: ${username || '-'})`,
        actor: { id: row?.id ?? '', username, name: row?.name ?? '' },
      });
      throw new HttpError(
        401,
        'login_failed',
        row?.disabled === 1
          ? '사용이 중지된 계정입니다. 최고관리자에게 문의하세요.'
          : '아이디 또는 비밀번호가 올바르지 않습니다.',
      );
    }

    const expected = await hashPassword(password, row.salt);
    if (!safeEqual(expected, row.password_hash)) {
      await logAudit(ctx, {
        action: 'login-fail',
        area: '접속',
        summary: `로그인 실패 (아이디: ${username})`,
        actor: { id: row.id, username: row.username, name: row.name },
      });
      throw new HttpError(401, 'login_failed', '아이디 또는 비밀번호가 올바르지 않습니다.');
    }

    const now = new Date().toISOString();
    await ctx.env.DB.prepare('UPDATE accounts SET last_login_at = ? WHERE id = ?')
      .bind(now, row.id)
      .run();

    ctx.user = {
      id: row.id,
      username: row.username,
      name: row.name,
      role: row.role === 'owner' ? 'owner' : 'manager',
      mustChangePassword: row.must_change_password === 1,
    };

    const token = await createSession(ctx, row.id);
    await logAudit(ctx, {
      action: 'login',
      area: '접속',
      summary: `${row.name || row.username}(${row.username}) 로그인`,
    });

    return json(
      {
        id: row.id,
        username: row.username,
        name: row.name,
        role: ctx.user.role,
        mustChangePassword: ctx.user.mustChangePassword,
      },
      200,
      { 'set-cookie': buildSessionCookie(token, sessionMaxAge(ctx.env)) },
    );
  }

  /* ---------- POST /api/auth/logout ---------- */
  if (matchPath('/api/auth/logout', url.pathname) && ctx.req.method === 'POST') {
    const token = readSessionToken(ctx.req);
    if (ctx.user) {
      await logAudit(ctx, {
        action: 'logout',
        area: '접속',
        summary: `${ctx.user.name || ctx.user.username}(${ctx.user.username}) 로그아웃`,
      });
    }
    if (token) await deleteSession(ctx, token);
    return json({ ok: true }, 200, { 'set-cookie': buildClearCookie() });
  }

  /* ---------- GET /api/auth/me ---------- */
  if (matchPath('/api/auth/me', url.pathname) && ctx.req.method === 'GET') {
    const user = requireUser(ctx);
    return json({
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      mustChangePassword: user.mustChangePassword,
    });
  }

  /* ---------- POST /api/auth/password (본인 비밀번호 변경) ---------- */
  if (matchPath('/api/auth/password', url.pathname) && ctx.req.method === 'POST') {
    const user = requireUser(ctx);
    const body = await readJson<{ currentPassword?: string; newPassword?: string }>(ctx.req);
    const currentPassword = body.currentPassword ?? '';
    const newPassword = body.newPassword ?? '';

    if (!currentPassword || !newPassword) {
      throw new HttpError(400, 'missing_fields', '현재 비밀번호와 새 비밀번호를 입력해주세요.');
    }
    if (newPassword.length < 4) {
      throw new HttpError(400, 'weak_password', '비밀번호는 4자 이상이어야 합니다.');
    }

    const row = await ctx.env.DB.prepare('SELECT salt, password_hash FROM accounts WHERE id = ?')
      .bind(user.id)
      .first<{ salt: string; password_hash: string }>();
    if (!row) throw new HttpError(404, 'not_found', '계정을 찾을 수 없습니다.');

    const expected = await hashPassword(currentPassword, row.salt);
    if (!safeEqual(expected, row.password_hash)) {
      throw new HttpError(400, 'bad_password', '현재 비밀번호가 올바르지 않습니다.');
    }

    const salt = randomHex();
    const passwordHash = await hashPassword(newPassword, salt);
    await ctx.env.DB.prepare(
      `UPDATE accounts SET salt = ?, password_hash = ?, must_change_password = 0, updated_at = ?
        WHERE id = ?`,
    )
      .bind(salt, passwordHash, new Date().toISOString(), user.id)
      .run();

    /* 비밀번호를 바꾸면 다른 기기의 세션은 모두 끊습니다(현재 세션 제외). */
    const token = readSessionToken(ctx.req);
    if (token) {
      const { sha256Hex } = await import('../lib/crypto');
      const keepHash = await sha256Hex(token);
      await ctx.env.DB.prepare('DELETE FROM sessions WHERE account_id = ? AND token_hash <> ?')
        .bind(user.id, keepHash)
        .run();
    }

    await logAudit(ctx, { action: 'account', area: '계정', summary: '본인 비밀번호 변경' });
    return json({ ok: true });
  }

  return null;
};
