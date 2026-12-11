/**
 * 관리자 계정 (사람별 계정 · 비밀번호 해시)
 *
 * 예전에는 아이디·비밀번호가 `goobo90 / goobo90` 하나로 코드에 박혀 있어서
 * **누가 로그인했는지 알 수 없었습니다.** 그러면 "이 문서를 누가 작성했는가"를
 * 증명할 수 없어, 사고 시 기록의 신뢰도가 크게 떨어집니다.
 *
 * 이 모듈은 계정을 사람별로 나누고, 비밀번호는 **salt + SHA-256 해시**로만 보관합니다.
 * (평문 비밀번호는 어디에도 저장하지 않습니다)
 *
 * ⚠️ 한계: 서버가 없으므로 해시도 브라우저에 저장됩니다. 즉 이 화면은
 *    "여러 사람이 같은 계정을 쓰지 않게 한다"는 목적에 맞춘 것이고,
 *    외부 침입자를 막는 보안 장치는 아닙니다.
 */

import { readArray, writeArray } from './safeStorage';

/** 계정 권한 */
export type AccountRole =
  /** 최고관리자 — 계정 관리 · 감사 로그 삭제까지 가능 */
  | 'owner'
  /** 관리자 — 문서 작성 · 수정 · 삭제 */
  | 'manager';

/** 계정 1건 */
export interface Account {
  id: string;
  /** 로그인 아이디 */
  username: string;
  /** 성명 (문서 작성자로 기록됩니다) */
  name: string;
  role: AccountRole;
  /** 비밀번호 해시용 salt (계정마다 다름) */
  salt: string;
  /** SHA-256(salt:비밀번호) */
  passwordHash: string;
  createdAt: string;
  updatedAt: string;
  /** 마지막 로그인 시각 (ISO) */
  lastLoginAt?: string;
  /** 아직 기본 비밀번호를 쓰는 계정 — 화면에서 경고합니다. */
  mustChangePassword?: boolean;
  /** 사용 중지된 계정 */
  disabled?: boolean;
}

export const ACCOUNTS_KEY = 'gubo_accounts';

/** 첫 실행 때 만들어지는 기본 계정 (기존 앱과 같은 아이디·비밀번호) */
export const DEFAULT_ADMIN_USERNAME = 'goobo90';
export const DEFAULT_ADMIN_PASSWORD = 'goobo90';

/** 아이디 규칙 — 영문·숫자·밑줄 4~20자 */
const USERNAME_PATTERN = /^[a-zA-Z0-9_]{4,20}$/;

/** 비밀번호 최소 길이 */
export const MIN_PASSWORD_LENGTH = 4;

const makeId = (): string =>
  `acc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** 무작위 16바이트 salt (hex) */
const randomHex = (bytes = 16): string => {
  const arr = new Uint8Array(bytes);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(arr);
  } else {
    for (let i = 0; i < bytes; i += 1) arr[i] = Math.floor(Math.random() * 256);
  }
  return [...arr].map(b => b.toString(16).padStart(2, '0')).join('');
};

const toHex = (buffer: ArrayBuffer): string =>
  [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');

/** crypto.subtle 을 쓸 수 없을 때의 대체 해시 (같은 환경에서는 항상 같은 값) */
const fallbackHash = (text: string): string => {
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    h1 = (h1 ^ code) * 16777619;
    h2 = (h2 + code * 31) ^ (h2 << 5);
    h1 >>>= 0;
    h2 >>>= 0;
  }
  return `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
};

/** 비밀번호 → 해시 (평문은 저장하지 않습니다) */
export const hashPassword = async (password: string, salt: string): Promise<string> => {
  const text = `${salt}:${password}`;
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const data = new TextEncoder().encode(text);
      const digest = await crypto.subtle.digest('SHA-256', data);
      return toHex(digest);
    }
  } catch {
    /* 아래 대체 해시로 넘어갑니다. */
  }
  return fallbackHash(text);
};

/* ------------------------------------------------------------------ */
/* 조회                                                                */
/* ------------------------------------------------------------------ */

const asAccount = (value: unknown): Account | null => {
  const raw = (value ?? {}) as Partial<Account>;
  const id = typeof raw.id === 'string' ? raw.id : '';
  const username = typeof raw.username === 'string' ? raw.username : '';
  if (!id || !username) return null;
  const role: AccountRole = raw.role === 'owner' ? 'owner' : 'manager';
  return {
    id,
    username,
    name: typeof raw.name === 'string' ? raw.name : '',
    role,
    salt: typeof raw.salt === 'string' ? raw.salt : '',
    passwordHash: typeof raw.passwordHash === 'string' ? raw.passwordHash : '',
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : '',
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
    ...(typeof raw.lastLoginAt === 'string' ? { lastLoginAt: raw.lastLoginAt } : {}),
    ...(raw.mustChangePassword === true ? { mustChangePassword: true } : {}),
    ...(raw.disabled === true ? { disabled: true } : {}),
  };
};

/** 저장된 계정 목록 (아이디 순) */
export const getAccounts = (): Account[] =>
  readArray<unknown>(ACCOUNTS_KEY)
    .items.map(asAccount)
    .filter((a): a is Account => a !== null)
    .sort((a, b) => a.username.localeCompare(b.username, 'ko'));

const persist = (accounts: Account[]): void => {
  writeArray(ACCOUNTS_KEY, accounts);
};

/** 아이디로 계정 찾기 (대소문자 구분 없음) */
export const findAccount = (username: string): Account | undefined => {
  const target = username.trim().toLowerCase();
  return getAccounts().find(a => a.username.toLowerCase() === target);
};

export const accountById = (id: string): Account | undefined =>
  getAccounts().find(a => a.id === id);

/** 계정이 하나도 없으면 기본 계정을 만듭니다. */
export const ensureDefaultAccount = async (): Promise<void> => {
  if (getAccounts().length > 0) return;
  const salt = randomHex();
  const now = new Date().toISOString();
  const owner: Account = {
    id: makeId(),
    username: DEFAULT_ADMIN_USERNAME,
    name: '최고관리자',
    role: 'owner',
    salt,
    passwordHash: await hashPassword(DEFAULT_ADMIN_PASSWORD, salt),
    createdAt: now,
    updatedAt: now,
    /* 기본 비밀번호이므로 화면에서 바꾸도록 안내합니다. */
    mustChangePassword: true,
  };
  persist([owner]);
};

/** 최고관리자가 몇 명인지 */
export const countOwners = (): number => getAccounts().filter(a => a.role === 'owner').length;

/* ------------------------------------------------------------------ */
/* 로그인                                                              */
/* ------------------------------------------------------------------ */

export interface AuthResult {
  account?: Account;
  /** 실패 사유 (사용자에게 그대로 보여줍니다) */
  error?: string;
}

/** 아이디·비밀번호 확인 */
export const authenticate = async (username: string, password: string): Promise<AuthResult> => {
  if (!username.trim() || !password) return { error: '아이디와 비밀번호를 입력해주세요.' };
  await ensureDefaultAccount();

  const account = findAccount(username);
  if (!account) return { error: '아이디 또는 비밀번호가 올바르지 않습니다.' };
  if (account.disabled) return { error: '사용이 중지된 계정입니다. 최고관리자에게 문의하세요.' };

  const hash = await hashPassword(password, account.salt);
  if (hash !== account.passwordHash) {
    return { error: '아이디 또는 비밀번호가 올바르지 않습니다.' };
  }

  /* 마지막 로그인 시각을 남깁니다. */
  const now = new Date().toISOString();
  persist(getAccounts().map(a => (a.id === account.id ? { ...a, lastLoginAt: now } : a)));
  return { account: { ...account, lastLoginAt: now } };
};

/* ------------------------------------------------------------------ */
/* 계정 관리 (최고관리자)                                              */
/* ------------------------------------------------------------------ */

export interface AccountInput {
  username: string;
  name: string;
  role: AccountRole;
  password: string;
}

const validatePassword = (password: string): string => {
  if (password.length < MIN_PASSWORD_LENGTH) {
    return `비밀번호는 ${MIN_PASSWORD_LENGTH}자 이상이어야 합니다.`;
  }
  return '';
};

/** 계정 추가 */
export const createAccount = async (input: AccountInput): Promise<string> => {
  const username = input.username.trim();
  const name = input.name.trim();

  if (!USERNAME_PATTERN.test(username)) {
    return '아이디는 영문·숫자·밑줄 4~20자로 입력해주세요.';
  }
  if (!name) return '성명을 입력해주세요. (문서 작성자로 기록됩니다)';
  if (findAccount(username)) return '이미 사용 중인 아이디입니다.';
  const pwdError = validatePassword(input.password);
  if (pwdError) return pwdError;

  await ensureDefaultAccount();
  const salt = randomHex();
  const now = new Date().toISOString();
  const account: Account = {
    id: makeId(),
    username,
    name,
    role: input.role,
    salt,
    passwordHash: await hashPassword(input.password, salt),
    createdAt: now,
    updatedAt: now,
  };
  persist([...getAccounts(), account]);
  return '';
};

/** 성명·권한·사용 여부 변경 */
export const updateAccount = (
  id: string,
  patch: { name?: string; role?: AccountRole; disabled?: boolean },
): string => {
  const accounts = getAccounts();
  const target = accounts.find(a => a.id === id);
  if (!target) return '계정을 찾을 수 없습니다.';

  if (patch.name !== undefined && !patch.name.trim()) return '성명을 입력해주세요.';

  /* 마지막 최고관리자는 권한을 내리거나 사용 중지할 수 없습니다. */
  const owners = accounts.filter(a => a.role === 'owner' && !a.disabled);
  const isLastOwner = target.role === 'owner' && owners.length <= 1;
  if (isLastOwner && patch.role === 'manager') {
    return '최고관리자가 한 명뿐이라 권한을 내릴 수 없습니다.';
  }
  if (isLastOwner && patch.disabled === true) {
    return '최고관리자가 한 명뿐이라 사용 중지할 수 없습니다.';
  }

  const now = new Date().toISOString();
  persist(
    accounts.map(a =>
      a.id === id
        ? {
            ...a,
            ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
            ...(patch.role !== undefined ? { role: patch.role } : {}),
            ...(patch.disabled !== undefined
              ? patch.disabled
                ? { disabled: true as const }
                : { disabled: undefined }
              : {}),
            updatedAt: now,
          }
        : a,
    ),
  );
  return '';
};

/** 비밀번호 변경 (본인 또는 최고관리자) */
export const changePassword = async (
  id: string,
  newPassword: string,
): Promise<string> => {
  const pwdError = validatePassword(newPassword);
  if (pwdError) return pwdError;

  const accounts = getAccounts();
  const target = accounts.find(a => a.id === id);
  if (!target) return '계정을 찾을 수 없습니다.';

  const salt = randomHex();
  const passwordHash = await hashPassword(newPassword, salt);
  const now = new Date().toISOString();
  persist(
    accounts.map(a =>
      a.id === id
        ? {
            ...a,
            salt,
            passwordHash,
            updatedAt: now,
            /* 새 비밀번호로 바꿨으므로 기본 비밀번호 경고를 끕니다. */
            mustChangePassword: undefined,
          }
        : a,
    ),
  );
  return '';
};

/** 계정 삭제 — 마지막 최고관리자는 지울 수 없습니다. */
export const deleteAccount = (id: string): string => {
  const accounts = getAccounts();
  const target = accounts.find(a => a.id === id);
  if (!target) return '계정을 찾을 수 없습니다.';
  if (target.role === 'owner' && countOwners() <= 1) {
    return '최고관리자가 한 명뿐이라 삭제할 수 없습니다.';
  }
  persist(accounts.filter(a => a.id !== id));
  return '';
};

/** 권한 이름 */
export const roleLabel = (role: AccountRole): string =>
  role === 'owner' ? '최고관리자' : '관리자';
