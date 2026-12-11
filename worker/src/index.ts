/**
 * 구보공영 안전관리 API — 진입점
 *
 * 1단계(기반 구축) 범위:
 *   · 세션 인증 (HttpOnly 쿠키 + D1 sessions)
 *   · 계정 관리 (최고관리자 전용) + 현장 배정
 *   · 현장 목록 (권한 필터)
 *   · 감사 로그 (append-only)
 *   · 서류 화면에 필요한 최소 조회 경로
 *
 * ⚠️ 관리형 호스팅 제약 — D1 1개 · R2 1개만. cron(triggers) 없음.
 *    주기 작업은 요청이 올 때 지연 실행합니다(만료 세션 정리 등).
 */

import type { Ctx, Env } from './lib/types';
import { preflight, finalize, toErrorResponse, json } from './lib/http';
import { purgeExpiredSessions, resolveUser } from './lib/session';
import { handleAuth } from './routes/auth';
import { handleAccounts } from './routes/accounts';
import { handleSites } from './routes/sites';
import { handleAudit } from './routes/audit';

const ROUTES = [handleAuth, handleAccounts, handleSites, handleAudit];

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    const ctx: Ctx = { env, req, url, params: {}, user: null };

    /* CORS 사전 요청 */
    if (req.method === 'OPTIONS') {
      return preflight(env, req);
    }

    try {
      /* API 가 아니면 404 (화면은 정적 자산이 서빙합니다) */
      if (!url.pathname.startsWith('/api/')) {
        return finalize(env, req, json({ message: 'not found' }, 404));
      }

      /* 서버 존재 확인 — 화면이 "서버가 있으면 쓰고 없으면 로컬" 을 판단하는 데 씁니다. */
      if (url.pathname === '/api/health') {
        return finalize(
          env,
          req,
          json({ app: 'gubo-safety-api', schema: 1, at: new Date().toISOString() }),
        );
      }

      /* 만료 세션 정리 — cron 이 없으므로 요청마다 가볍게 시도합니다. */
      if (url.pathname.startsWith('/api/auth/')) {
        await purgeExpiredSessions(env).catch(() => undefined);
      }

      /* 세션 복원 (공개 경로는 결과가 null 이어도 그대로 진행) */
      ctx.user = await resolveUser(env, req).catch(() => null);

      for (const route of ROUTES) {
        const res = await route(ctx);
        if (res) return finalize(env, req, res);
      }

      return finalize(env, req, json({ message: '없는 경로입니다.' }, 404));
    } catch (error) {
      return finalize(env, req, toErrorResponse(error));
    }
  },
};
