/**
 * 서버 API 클라이언트 — "서버가 있으면 쓰고, 없으면 기존 방식" 의 판정과 호출
 *
 * 이 앱은 원래 서버가 없어서 모든 자료를 브라우저에만 두었습니다.
 * 서버(Cloudflare Worker)를 붙이는 중이지만, **아직 배포되지 않았을 수 있습니다.**
 * 그래서 앱이 스스로 확인합니다.
 *
 *   기동 시 GET /api/health 를 1.5초 안에 시도
 *     → 응답이 오면  '서버 모드'
 *     → 실패하면      '로컬 모드' (지금까지와 완전히 동일하게 동작)
 *
 * ⚠️ 서버 모드에서도 화면 표시용 세션 사본은 localStorage 에 둡니다.
 *    진짜 인증·권한 검사는 서버(HttpOnly 쿠키)가 합니다.
 *    사본을 조작해도 서버 API 는 401 을 돌려주므로 관리자가 될 수 없습니다.
 */

export type AppMode = 'server' | 'local';

const MODE_CACHE_KEY = 'gubo_app_mode';

let cachedMode: AppMode | null = null;

/** 서버 주소 — 같은 출처면 빈 문자열 */
const API_BASE = '';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** 응답 봉투 { ok, data } / { ok, error } 해석 */
interface Envelope<T> {
  ok?: boolean;
  data?: T;
  error?: { code?: string; message?: string };
}

const timeout = (ms: number): { signal: AbortSignal; clear: () => void } => {
  const controller = new AbortController();
  const id = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, clear: () => clearTimeout(id) };
};

/**
 * 서버가 있는지 확인합니다. 결과는 세션 동안 기억합니다.
 * `force` 를 주면 다시 확인합니다(배포 직후 재시도용).
 */
export const detectMode = async (force = false): Promise<AppMode> => {
  if (!force && cachedMode) return cachedMode;

  try {
    const t = timeout(1500);
    const res = await fetch(`${API_BASE}/api/health`, {
      method: 'GET',
      credentials: 'include',
      signal: t.signal,
      cache: 'no-store',
    });
    t.clear();
    if (!res.ok) {
      cachedMode = 'local';
    } else {
      const body = (await res.json()) as Envelope<{ app?: string }>;
      cachedMode = body?.data?.app === 'gubo-safety-api' ? 'server' : 'local';
    }
  } catch {
    cachedMode = 'local';
  }

  try {
    sessionStorage.setItem(MODE_CACHE_KEY, cachedMode);
  } catch {
    /* 저장 실패는 무시합니다. */
  }
  return cachedMode;
};

/** 마지막으로 확인된 모드 (확인 전이면 null) */
export const currentMode = (): AppMode | null => cachedMode;

export const isServerMode = (): boolean => cachedMode === 'server';

/** 모드 기억을 지웁니다 (설정 화면의 '다시 확인' 버튼용). */
export const resetModeCache = (): void => {
  cachedMode = null;
  try {
    sessionStorage.removeItem(MODE_CACHE_KEY);
  } catch {
    /* 무시 */
  }
};

/**
 * API 호출. 실패하면 ApiError 를 던집니다.
 * 204(본문 없음)는 undefined 를 돌려줍니다.
 */
export const apiRequest = async <T>(
  path: string,
  init: RequestInit = {},
): Promise<T> => {
  const t = timeout(30_000);
  let res: Response;
  try {
    res = await fetch(`${API_BASE}${path}`, {
      ...init,
      credentials: 'include',
      signal: init.signal ?? t.signal,
      headers: {
        ...(init.body && !(init.body instanceof FormData)
          ? { 'content-type': 'application/json' }
          : {}),
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    t.clear();
    /* 서버가 사라졌으면 로컬 모드로 되돌립니다. */
    cachedMode = 'local';
    throw new ApiError(0, 'network', `서버에 연결하지 못했습니다. (${String(error)})`);
  }
  t.clear();

  if (res.status === 204) return undefined as T;

  let body: Envelope<T> | null = null;
  try {
    body = (await res.json()) as Envelope<T>;
  } catch {
    body = null;
  }

  if (!res.ok || body?.ok === false) {
    const message = body?.error?.message ?? `요청이 실패했습니다. (HTTP ${res.status})`;
    const code = body?.error?.code ?? 'http_error';
    throw new ApiError(res.status, code, message);
  }

  return body?.data as T;
};

/** 로그인 사용자 정보 (서버 응답) */
export interface ServerUser {
  id: string;
  username: string;
  name: string;
  role: 'owner' | 'manager';
  mustChangePassword?: boolean;
}

/** 서버 현장 */
export interface ServerSite {
  id: number;
  name: string;
  location: string;
  status: 'active' | 'inactive' | 'completed';
  completedAt?: string;
}

/** 서버 계정 */
export interface ServerAccount {
  id: string;
  username: string;
  name: string;
  role: 'owner' | 'manager';
  mustChangePassword?: boolean;
  disabled?: boolean;
  lastLoginAt?: string;
  createdAt?: string;
  updatedAt?: string;
}

/** 서버 감사 로그 1건 */
export interface ServerAuditLog {
  id: string;
  at: string;
  accountId: string;
  username: string;
  name: string;
  action: string;
  area: string;
  summary: string;
  siteId?: number;
  siteName?: string;
  docId?: string;
  sha256?: string;
}
