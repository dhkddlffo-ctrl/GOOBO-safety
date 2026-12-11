/**
 * 세션 — HttpOnly 쿠키 + D1 sessions 테이블
 *
 * 토큰 원본은 쿠키에만 있고 서버는 **해시만** 저장합니다(설계서 §4.1).
 * → localStorage 를 조작해 관리자가 되는 현재 구멍이 닫힙니다.
 */

import type { AccountRow, AuthUser, Ctx, Env, Role } from './types';
import { randomToken, sha256Hex } from './crypto';
import { HttpError } from './http';

export const COOKIE_NAME = 'gubo_sid';

const sessionHours = (env: Env): number => {
  const n = Number(env.SESSION_HOURS ?? '12');
  return Number.isFinite(n) && n > 0 && n <= 24 * 30 ? n : 12;
};

/** Set-Cookie 문자열 */
export const buildSessionCookie = (token: string, maxAgeSeconds: number): string => {
  const parts = [
    `${COOKIE_NAME}=${token}`,
    'Path=/',
    'HttpOnly',
    'Secure',
    'SameSite=Lax',
    `Max-Age=${maxAgeSeconds}`,
  ];
  /* 로컬(wrangler dev, http://localhost)에서는 Secure 쿠키가 저장되지 않습니다.
     운영(https)에서는 반드시 Secure 가 붙습니다. */
  return parts.join('; ');
};

export const buildClearCookie = (): string =>
  `${COOKIE_NAME}=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0`;

/** 요청 쿠키에서 세션 토큰 읽기 */
export const readSessionToken = (req: Request): string | null => {
  const header = req.headers.get('cookie');
  if (!header) return null;
  for (const part of header.split(';')) {
    const [k, ...rest] = part.trim().split('=');
    if (k === COOKIE_NAME) return rest.join('=') || null;
  }
  return null;
};

export interface SessionRecord {
  token_hash: string;
  account_id: string;
  expires_at: string;
}

/** 세션 생성 → 토큰 원본 반환 (원본은 이 순간에만 존재) */
export const createSession = async (ctx: Ctx, accountId: string): Promise<string> => {
  const token = randomToken();
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const expires = new Date(now.getTime() + sessionHours(ctx.env) * 3600_000);

  await ctx.env.DB.prepare(
    `INSERT INTO sessions (token_hash, account_id, created_at, expires_at, ip, user_agent)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      tokenHash,
      accountId,
      now.toISOString(),
      expires.toISOString(),
      ctx.req.headers.get('cf-connecting-ip') ?? '',
      (ctx.req.headers.get('user-agent') ?? '').slice(0, 400),
    )
    .run();

  return token;
};

export const deleteSession = async (ctx: Ctx, token: string): Promise<void> => {
  const tokenHash = await sha256Hex(token);
  await ctx.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
};

/** 만료 세션 청소 — 요청이 올 때 지연 실행(관리형 호스팅은 cron 불가) */
export const purgeExpiredSessions = async (env: Env): Promise<void> => {
  await env.DB.prepare('DELETE FROM sessions WHERE expires_at < ?')
    .bind(new Date().toISOString())
    .run();
};

const toAuthUser = (row: AccountRow): AuthUser => ({
  id: row.id,
  username: row.username,
  name: row.name,
  role: (row.role === 'owner' ? 'owner' : 'manager') as Role,
  mustChangePassword: row.must_change_password === 1,
});

/** 쿠키 토큰 → 계정 (없거나 만료·중지면 null) */
export const resolveUser = async (env: Env, req: Request): Promise<AuthUser | null> => {
  const token = readSessionToken(req);
  if (!token) return null;

  const tokenHash = await sha256Hex(token);
  const row = await env.DB.prepare(
    `SELECT a.id, a.username, a.name, a.role, a.salt, a.password_hash,
            a.must_change_password, a.disabled, a.last_login_at, a.created_at, a.updated_at,
            s.expires_at
       FROM sessions s
       JOIN accounts a ON a.id = s.account_id
      WHERE s.token_hash = ?`,
  )
    .bind(tokenHash)
    .first<AccountRow & { expires_at: string }>();

  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  if (row.disabled === 1) return null;
  return toAuthUser(row);
};

/** 로그인 필수 */
export const requireUser = (ctx: Ctx): AuthUser => {
  if (!ctx.user) throw new HttpError(401, 'unauthorized', '로그인이 필요합니다.');
  return ctx.user;
};

/** 최고관리자 필수 */
export const requireOwner = (ctx: Ctx): AuthUser => {
  const user = requireUser(ctx);
  if (user.role !== 'owner') {
    throw new HttpError(403, 'forbidden', '최고관리자만 할 수 있는 작업입니다.');
  }
  return user;
};
