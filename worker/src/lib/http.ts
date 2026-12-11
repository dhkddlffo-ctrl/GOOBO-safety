/**
 * HTTP 공통 처리 — 응답 형식 · 오류 · CORS · 경로 매칭
 *
 * 모든 응답은 설계서 §4 대로
 *   성공 { ok: true, data }
 *   실패 { ok: false, error: { code, message } }
 * 형태입니다.
 */

import type { Ctx, Env } from './types';

/** 처리 중단용 오류 (status · code · 한국어 메시지) */
export class HttpError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export const json = (data: unknown, status = 200, extraHeaders?: HeadersInit): Response =>
  new Response(JSON.stringify({ ok: true, data }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...(extraHeaders ?? {}) },
  });

const fail = (error: HttpError): Response =>
  new Response(JSON.stringify({ ok: false, error: { code: error.code, message: error.message } }), {
    status: error.status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });

/** 요청 본문(JSON) 읽기 — 형식 오류는 400 으로 바꿉니다. */
export const readJson = async <T>(req: Request): Promise<T> => {
  try {
    return (await req.json()) as T;
  } catch {
    throw new HttpError(400, 'invalid_json', '요청 본문이 올바른 JSON 이 아닙니다.');
  }
};

/** 경로 패턴 매칭 — '/api/sites/:id/info' → { id: '3' } */
export const matchPath = (pattern: string, pathname: string): Record<string, string> | null => {
  const p = pattern.split('/').filter(Boolean);
  const a = pathname.split('/').filter(Boolean);
  if (p.length !== a.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < p.length; i += 1) {
    if (p[i].startsWith(':')) {
      params[p[i].slice(1)] = decodeURIComponent(a[i]);
    } else if (p[i] !== a[i]) {
      return null;
    }
  }
  return params;
};

/** 허용 출처 판정 — ALLOWED_ORIGINS 가 비어 있으면 같은 출처만 허용 */
export const resolveOrigin = (env: Env, req: Request): string | null => {
  const origin = req.headers.get('origin');
  if (!origin) return null;
  const list = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);
  if (list.includes('*')) return origin;
  if (list.includes(origin)) return origin;
  return null;
};

const corsHeaders = (env: Env, req: Request): Record<string, string> => {
  const origin = resolveOrigin(env, req);
  if (!origin) return {};
  return {
    'access-control-allow-origin': origin,
    'access-control-allow-credentials': 'true',
    'access-control-allow-methods': 'GET,POST,PATCH,PUT,DELETE,OPTIONS',
    'access-control-allow-headers': 'content-type',
    vary: 'origin',
  };
};

/** CORS 사전 요청 응답 */
export const preflight = (env: Env, req: Request): Response => {
  const headers = corsHeaders(env, req);
  if (!headers['access-control-allow-origin']) {
    return new Response(null, { status: 403 });
  }
  return new Response(null, { status: 204, headers });
};

/** 공통 응답 마무리 (CORS 헤더 부착) */
export const finalize = (env: Env, req: Request, res: Response): Response => {
  const headers = corsHeaders(env, req);
  if (Object.keys(headers).length === 0) return res;
  const merged = new Headers(res.headers);
  Object.entries(headers).forEach(([k, v]) => merged.set(k, v));
  return new Response(res.body, { status: res.status, headers: merged });
};

/** 오류 → 응답 */
export const toErrorResponse = (error: unknown): Response => {
  if (error instanceof HttpError) return fail(error);
  const message = error instanceof Error ? error.message : '알 수 없는 오류입니다.';
  console.error('처리 오류:', error);
  return fail(new HttpError(500, 'internal', `서버 오류: ${message}`));
};

/**
 * 라우트 처리기 — 경로가 맞으면 응답, 아니면 null.
 * 각 라우트 모듈이 이 함수 하나를 내보냅니다.
 */
export type Handler = (ctx: Ctx) => Promise<Response> | Response | null;
