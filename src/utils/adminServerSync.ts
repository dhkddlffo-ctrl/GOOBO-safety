/**
 * 계정 관리 · 감사 로그의 서버 연동
 *
 * 왜 필요한가:
 *   로그인은 이미 서버(D1)에서 검사하는데, 계정 관리 탭과 감사 로그 탭은
 *   브라우저 저장소(gubo_accounts / gubo_audit_logs)만 읽고 있었습니다.
 *   그래서 서버 모드에서는 **화면과 실제 데이터가 어긋났습니다.**
 *     - 계정 목록: 서버에 새로 만든 계정이 안 보이고, 지운 계정이 계속 보임
 *     - 감사 로그: 서버가 남긴 기록(로그인 등)이 안 보임
 *
 *   현장 목록과 같은 방식(미러링)으로 맞춥니다.
 *     읽기 → 서버에서 받아 화면에 그대로 씁니다.
 *     쓰기 → 서버에 먼저 반영하고, 성공하면 다시 읽어 옵니다.
 *
 * ⚠️ 서버 계정 사본은 **로컬 계정과 다른 키**에 둡니다.
 *    같은 키에 덮어쓰면 서버 계정에는 salt·passwordHash 가 없어서
 *    (서버는 내려주지 않습니다) 로컬 로그인이 망가집니다.
 *    서버가 잠깐 죽어 로컬 모드로 떨어져도 예전 계정으로 계속 쓸 수 있어야 합니다.
 *
 * ⚠️ 서버 모드가 아니면 아무 것도 하지 않습니다.
 */

import type { Account, AccountRole } from './accountsStorage';
import type { AuditAction, AuditLog } from './auditStorage';
import { readArray, writeArray } from './safeStorage';
import {
  ApiError,
  apiRequest,
  isServerMode,
  type ServerAccount,
  type ServerAuditLog,
} from './apiClient';

/** 서버 계정 사본 저장 키 — 로컬 계정(gubo_accounts)과 분리합니다. */
export const SERVER_ACCOUNTS_KEY = 'gubo_server_accounts';

const DEFAULT_ERROR = '서버 요청에 실패했습니다.';

/** 오류 → 화면에 보여줄 한 줄 */
const messageOf = (error: unknown): string => {
  if (error instanceof ApiError) {
    if (error.status === 401) return '로그인이 만료되었습니다. 다시 로그인해주세요.';
    if (error.status === 403) return '최고관리자만 할 수 있는 작업입니다.';
    return error.message;
  }
  return DEFAULT_ERROR;
};

/** 서버 계정 → 앱 계정 (서버는 해시를 내려주지 않으므로 빈 값) */
const toAccount = (row: ServerAccount): Account => {
  const role: AccountRole = row.role === 'owner' ? 'owner' : 'manager';
  return {
    id: row.id,
    username: row.username,
    name: row.name,
    role,
    salt: '',
    passwordHash: '',
    createdAt: row.createdAt ?? '',
    updatedAt: row.updatedAt ?? '',
    ...(row.lastLoginAt ? { lastLoginAt: row.lastLoginAt } : {}),
    ...(row.mustChangePassword ? { mustChangePassword: true } : {}),
    ...(row.disabled ? { disabled: true } : {}),
  };
};

/** 저장된 사본을 읽습니다 (동기 — 화면 첫 렌더에 쓰기 위해). */
export const getServerAccountsMirror = (): Account[] =>
  readArray<unknown>(SERVER_ACCOUNTS_KEY)
    .items.map(raw => {
      const row = (raw ?? {}) as Partial<ServerAccount>;
      if (typeof row.id !== 'string' || typeof row.username !== 'string') return null;
      return toAccount({
        id: row.id,
        username: row.username,
        name: typeof row.name === 'string' ? row.name : '',
        role: row.role === 'owner' ? 'owner' : 'manager',
        ...(row.mustChangePassword === true ? { mustChangePassword: true } : {}),
        ...(row.disabled === true ? { disabled: true } : {}),
        ...(typeof row.lastLoginAt === 'string' ? { lastLoginAt: row.lastLoginAt } : {}),
        ...(typeof row.createdAt === 'string' ? { createdAt: row.createdAt } : {}),
        ...(typeof row.updatedAt === 'string' ? { updatedAt: row.updatedAt } : {}),
      });
    })
    .filter((a): a is Account => a !== null)
    .sort((a, b) => a.username.localeCompare(b.username, 'ko'));

/**
 * 서버의 계정 목록을 받아 사본에 저장합니다. (최고관리자 전용 API)
 * @returns ok=false 이면 message 에 이유가 담깁니다.
 */
export const syncAccountsFromServer = async (): Promise<{ ok: boolean; message?: string }> => {
  if (!isServerMode()) return { ok: false, message: '로컬 모드입니다.' };
  try {
    const list = await apiRequest<ServerAccount[]>('/api/accounts');
    writeArray(SERVER_ACCOUNTS_KEY, list);
    return { ok: true };
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
};

/* ------------------------------------------------------------------ */
/* 쓰기 — 성공하면 '' , 실패하면 화면에 보여줄 메시지                    */
/* ------------------------------------------------------------------ */

export interface ServerAccountInput {
  username: string;
  name: string;
  role: AccountRole;
  password: string;
}

/** 계정 추가 */
export const pushAccountCreate = async (input: ServerAccountInput): Promise<string> => {
  if (!isServerMode()) return '로컬 모드입니다.';
  try {
    await apiRequest<{ id: string }>('/api/accounts', {
      method: 'POST',
      body: JSON.stringify({
        username: input.username.trim(),
        name: input.name.trim(),
        role: input.role,
        password: input.password,
      }),
    });
    return '';
  } catch (error) {
    return messageOf(error);
  }
};

/** 성명 · 권한 · 사용 여부 변경 */
export const pushAccountUpdate = async (
  id: string,
  patch: { name?: string; role?: AccountRole; disabled?: boolean },
): Promise<string> => {
  if (!isServerMode()) return '로컬 모드입니다.';
  try {
    await apiRequest<{ ok: boolean }>(`/api/accounts/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return '';
  } catch (error) {
    return messageOf(error);
  }
};

/** 비밀번호 재설정 (최고관리자) — 서버는 해당 계정의 세션을 모두 끊습니다. */
export const pushAccountPassword = async (id: string, password: string): Promise<string> => {
  if (!isServerMode()) return '로컬 모드입니다.';
  try {
    await apiRequest<{ ok: boolean }>(`/api/accounts/${id}/password`, {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    return '';
  } catch (error) {
    return messageOf(error);
  }
};

/** 계정 삭제 */
export const pushAccountDelete = async (id: string): Promise<string> => {
  if (!isServerMode()) return '로컬 모드입니다.';
  try {
    await apiRequest<{ ok: boolean }>(`/api/accounts/${id}`, { method: 'DELETE' });
    return '';
  } catch (error) {
    return messageOf(error);
  }
};

/* ------------------------------------------------------------------ */
/* 감사 로그 — 서버는 삭제 API 가 없습니다 (append-only)                */
/* ------------------------------------------------------------------ */

/** 서버 감사 로그의 행위 이름을 앱의 행위 종류로 맞춥니다. */
const toAuditAction = (action: string): AuditAction => {
  switch (action) {
    case 'login':
    case 'logout':
    case 'login-fail':
    case 'create':
    case 'update':
    case 'delete':
    case 'export':
    case 'restore':
    case 'account':
    case 'lock':
      return action;
    default:
      /* 앱이 모르는 행위도 기록은 사라지지 않게 '수정'으로 표시합니다. */
      return 'update';
  }
};

const toAuditLog = (row: ServerAuditLog): AuditLog => ({
  id: row.id,
  at: row.at,
  accountId: row.accountId ?? '',
  username: row.username ?? '',
  name: row.name ?? '',
  action: toAuditAction(row.action),
  area: row.area ?? '',
  summary: row.summary ?? '',
  ...(typeof row.siteId === 'number' ? { siteId: row.siteId } : {}),
  ...(row.siteName ? { siteName: row.siteName } : {}),
});

export interface ServerAuditFilter {
  action?: AuditAction | '';
  area?: string;
  query?: string;
  limit?: number;
}

/**
 * 서버 감사 로그를 조회합니다.
 * 서버가 필터를 처리하므로(localStorage 사본이 아님) 전체 기간에서 걸러집니다.
 * @returns 실패하면 null
 */
export const fetchServerAudit = async (
  filter: ServerAuditFilter = {},
): Promise<AuditLog[] | null> => {
  if (!isServerMode()) return null;
  const params = new URLSearchParams();
  if (filter.action) params.set('action', filter.action);
  if (filter.area) params.set('area', filter.area);
  if (filter.query?.trim()) params.set('q', filter.query.trim());
  params.set('limit', String(filter.limit ?? 500));
  try {
    const rows = await apiRequest<ServerAuditLog[]>(`/api/audit?${params.toString()}`);
    return rows.map(toAuditLog);
  } catch {
    return null;
  }
};
