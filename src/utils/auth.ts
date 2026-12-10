/**
 * 관리자 인증 (사람별 계정 · 세션)
 *
 * 예전에는 `goobo90 / goobo90` 한 쌍이 코드에 박혀 있어서
 *  - 누가 로그인했는지 알 수 없고
 *  - 비밀번호를 아무도 바꿀 수 없으며
 *  - 모든 기록의 "작성자"가 사라졌습니다.
 *
 * 지금은 계정을 `gubo_accounts` 에 사람별로 저장하고,
 * 로그인에 성공하면 **세션**(계정 id · 성명 · 권한)을 남깁니다.
 * 문서를 저장할 때마다 이 세션의 성명이 감사 로그에 기록됩니다.
 *
 * ⚠️ 계정 파일이 없으면 첫 로그인 시 기본 계정을 자동으로 만듭니다.
 *    (goobo90 / goobo90 — 기존 사용자가 그대로 쓸 수 있게)
 *    기본 비밀번호 상태에서는 화면에 경고가 표시됩니다.
 */

import {
  authenticate,
  ensureDefaultAccount,
  findAccount,
  type AccountRole,
} from './accountsStorage';
import { logAudit, SESSION_KEY, type SessionLike } from './auditStorage';

/** 로그인 세션 (감사 로그와 같은 모양을 씁니다) */
export type AuthSession = SessionLike;

export { SESSION_KEY };

export interface LoginResult {
  ok: boolean;
  /** 실패 사유 */
  error?: string;
}

/** 저장된 세션 읽기 (없거나 형식이 다르면 null) */
export const getSession = (): AuthSession | null => {
  const raw = localStorage.getItem(SESSION_KEY);
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (!parsed.accountId || !parsed.username) return null;
    return {
      accountId: parsed.accountId,
      username: parsed.username,
      name: typeof parsed.name === 'string' ? parsed.name : '',
      role: parsed.role === 'owner' ? 'owner' : 'manager',
      loginAt: typeof parsed.loginAt === 'string' ? parsed.loginAt : '',
    };
  } catch {
    /* 예전 형식(base64 문자열)은 로그아웃 상태로 봅니다. → 다시 로그인하면 됩니다. */
    return null;
  }
};

/**
 * 로그인합니다.
 * 비밀번호 확인이 비동기(해시)이므로 Promise 를 돌려줍니다.
 */
export const login = async (username: string, password: string): Promise<LoginResult> => {
  const result = await authenticate(username, password);

  if (!result.account) {
    /* 실패도 기록합니다 — 누가 언제 몇 번 시도했는지 남깁니다. */
    logAudit({
      action: 'login-fail',
      area: '접속',
      summary: `로그인 실패 (아이디: ${username.trim() || '-'})`,
    });
    return { ok: false, error: result.error ?? '로그인에 실패했습니다.' };
  }

  const account = result.account;
  const session: AuthSession = {
    accountId: account.id,
    username: account.username,
    name: account.name,
    role: account.role,
    loginAt: new Date().toISOString(),
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));

  logAudit(
    {
      action: 'login',
      area: '접속',
      summary: `${account.name || account.username}(${account.username}) 로그인`,
    },
    session,
  );
  return { ok: true };
};

/** 로그아웃 — 세션을 지우기 전에 기록을 남깁니다. */
export const logout = (): void => {
  const session = getSession();
  if (session) {
    logAudit(
      {
        action: 'logout',
        area: '접속',
        summary: `${session.name || session.username}(${session.username}) 로그아웃`,
      },
      session,
    );
  }
  localStorage.removeItem(SESSION_KEY);
};

/** 로그인 여부 (형식이 올바른 세션이 있을 때만 true) */
export const isAuthenticated = (): boolean => getSession() !== null;

/** 현재 로그인한 계정의 권한 */
export const currentRole = (): AccountRole | null => {
  const role = getSession()?.role;
  if (role === 'owner') return 'owner';
  return role ? 'manager' : null;
};

/** 계정 관리(추가·권한 변경·삭제)는 최고관리자만 */
export const canManageAccounts = (): boolean => currentRole() === 'owner';

/** 현재 로그인한 계정의 성명 (문서 작성자로 표시) */
export const currentUserName = (): string => getSession()?.name ?? '';

/** 현재 로그인한 계정 (계정 정보가 지워졌으면 null) */
export const currentAccount = () => {
  const session = getSession();
  if (!session) return null;
  return findAccount(session.username) ?? null;
};

/** 예전 호출부 호환용 — 세션 문자열을 돌려줍니다. */
export const getAuthToken = (): string | null => localStorage.getItem(SESSION_KEY);

/** 앱 시작 시 계정 저장소를 준비합니다. */
export const initAuth = async (): Promise<void> => {
  await ensureDefaultAccount();
};
