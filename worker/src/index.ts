/**
 * 구보공영 안전관리 — 진입점 (Worker)
 *
 * 이 Worker 는 **API 와 앱 화면을 함께** 서빙합니다.
 *   /api/*   → 아래 라우트들이 처리
 *   그 외     → 정적 자산(빌드된 React 앱)을 그대로 돌려줍니다
 *
 * ⚠️ 예전에는 /api 가 아니면 404 를 돌려줬습니다. 그래서 배포 주소로 접속하면
 *    화면이 뜨지 않고 흰 바탕만 보였습니다. ASSETS 바인딩이 있으면
 *    화면을 서빙하고, 없으면(순수 API 로 띄운 경우) 404 를 유지합니다.
 *
 * 관리형 호스팅 제약 — D1 1개 · R2 1개만. cron(triggers) 없음.
 *   주기 작업은 요청이 올 때 지연 실행합니다(만료 세션 정리·첫 계정 생성 등).
 */

import type { Ctx, Env } from './lib/types';
import { preflight, finalize, toErrorResponse, json } from './lib/http';
import { purgeExpiredSessions, resolveUser } from './lib/session';
import { ensureBootstrapOwner } from './lib/bootstrap';
import { handleAuth } from './routes/auth';
import { handleAccounts } from './routes/accounts';
import { handleSites } from './routes/sites';
import { handleAudit } from './routes/audit';
import { handlePosts } from './routes/posts';

const ROUTES = [handleAuth, handleAccounts, handleSites, handlePosts, handleAudit];

/** 앱을 서빙할 정적 자산이 붙어 있는지 */
const hasAssets = (env: Env): env is Env & { ASSETS: Fetcher } =>
  Boolean((env as Env & { ASSETS?: Fetcher }).ASSETS);

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);

    /* ---------- 화면(정적 자산) 서빙 ---------- */
    /* API 가 아닌 요청은 앱이 처리합니다. SPA 이므로 없는 경로는 index.html 로 돌려줍니다. */
    if (!url.pathname.startsWith('/api/')) {
      if (!hasAssets(env)) return json({ message: 'not found' }, 404);
      /* 자산이 있으면 먼저 그대로 시도합니다. */
      const direct = await env.ASSETS.fetch(req);
      if (direct.status !== 404) return direct;
      /* SPA 새로고침(#/admin 등) 대응 — index.html 을 돌려줍니다. */
      const indexUrl = new URL('/index.html', url.origin);
      return env.ASSETS.fetch(new Request(indexUrl.toString(), req));
    }

    const ctx: Ctx = { env, req, url, params: {}, user: null };

    /* CORS 사전 요청 */
    if (req.method === 'OPTIONS') {
      return preflight(env, req);
    }

    try {
      /* 서버 존재 확인 — 화면이 "서버가 있으면 쓰고 없으면 로컬" 을 판단하는 데 씁니다. */
      if (url.pathname === '/api/health') {
        return finalize(
          env,
          req,
          json({ app: 'gubo-safety-api', schema: 1, at: new Date().toISOString() }),
        );
      }

      /* 만료 세션 정리 + 첫 계정 준비 — cron 이 없으므로 접속 시도 때 함께 합니다. */
      if (url.pathname.startsWith('/api/auth/')) {
        await purgeExpiredSessions(env).catch(() => undefined);
        /* 계정이 하나도 없으면 기본 최고관리자를 만듭니다(첫 배포 직후 로그인용). */
        await ensureBootstrapOwner(env).catch(() => undefined);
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
