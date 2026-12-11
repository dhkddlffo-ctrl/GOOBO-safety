/**
 * 감사 로그 (누가 · 언제 · 무엇을 했는가)
 *
 * 이 앱은 서버가 없어서 "누가 이 문서를 만들었는지"를 증명할 방법이 없었습니다.
 * 그래서 계정을 사람별로 나누고, 문서를 저장·삭제할 때마다
 * **로그인한 계정 이름**과 **시각**을 함께 남깁니다.
 *
 * ⚠️ 한계를 분명히 해 둡니다.
 *   - 시각은 이 컴퓨터의 시계값입니다. (서버가 없으므로 어쩔 수 없습니다)
 *     → 그래서 화면에서 CSV 로 내려받아 **외부(메일·등기·출력)로 고정**하는 것을 권합니다.
 *   - 브라우저 저장소를 직접 고치면 로그도 고칠 수 있습니다.
 *     → 그래서 "로그가 있다"보다 **"로그를 정기적으로 외부에 보냈다"** 가 더 강한 증거입니다.
 *
 * 이 모듈은 auth 를 import 하지 않습니다. (auth → audit 단방향)
 * 로그인 세션은 아래 SESSION_KEY 를 직접 읽어 사용합니다.
 */

import { readArray, writeArray } from './safeStorage';

/** 로그인 세션 키 — auth.ts 와 같은 값을 씁니다. */
export const SESSION_KEY = 'gubo_admin_auth';

/** 감사 로그 저장 키 */
export const AUDIT_KEY = 'gubo_audit_logs';

/** 보관할 최대 건수 — 넘치면 오래된 것부터 버립니다. */
export const MAX_AUDIT_LOGS = 3000;

/** 로그인 세션 (auth.ts 의 AuthSession 과 같은 모양) */
export interface SessionLike {
  accountId: string;
  username: string;
  name: string;
  role: string;
  loginAt: string;
}

/**
 * 행위 종류
 *  - login / logout / login-fail : 접속 기록
 *  - create / update / delete    : 문서 작성 · 수정 · 삭제
 *  - export / restore            : 백업 내려받기 · 복원
 *  - account                     : 계정 만들기 · 권한 변경 · 비밀번호 변경
 */
export type AuditAction =
  | 'login'
  | 'logout'
  | 'login-fail'
  | 'create'
  | 'update'
  | 'delete'
  | 'export'
  | 'restore'
  | 'account'
  /** 확정(잠금) — 서버가 스냅샷 확정 시 남깁니다. */
  | 'lock';

/** 감사 로그 1건 */
export interface AuditLog {
  /** 식별자 */
  id: string;
  /** 기록 시각 (ISO) */
  at: string;
  /** 계정 식별자 (로그인 전이면 빈 값) */
  accountId: string;
  /** 로그인 아이디 */
  username: string;
  /** 계정 성명 */
  name: string;
  action: AuditAction;
  /** 영역 (경영방침 · 위험성평가 · 비상연락망 …) */
  area: string;
  /** 내용 (사람이 읽는 한 줄 설명) */
  summary: string;
  /** 현장 식별자 (현장 문서인 경우) */
  siteId?: number;
  /** 현장 이름 */
  siteName?: string;
}

/** 기록 요청 (작성자 정보는 자동으로 채웁니다) */
export interface AuditInput {
  action: AuditAction;
  area: string;
  summary: string;
  siteId?: number;
  siteName?: string;
}

/** 세션에서 작성자 정보만 읽습니다. (없으면 '알 수 없음') */
export const currentActor = (): { accountId: string; username: string; name: string } => {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SessionLike>;
      if (parsed && typeof parsed === 'object' && parsed.username) {
        return {
          accountId: typeof parsed.accountId === 'string' ? parsed.accountId : '',
          username: String(parsed.username),
          name: typeof parsed.name === 'string' ? parsed.name : '',
        };
      }
    }
  } catch {
    /* 로그인 전이거나 예전 형식(문자열)이면 아래 기본값을 씁니다. */
  }
  return { accountId: '', username: '', name: '' };
};

const makeId = (): string =>
  `au-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;

/** 로그 목록 (최신순으로 저장되어 있습니다) */
export const getAuditLogs = (): AuditLog[] => readArray<AuditLog>(AUDIT_KEY).items;

/**
 * 감사 로그를 남깁니다.
 * 저장에 실패해도(용량 초과 등) 문서 저장 자체를 막지 않습니다.
 */
export const logAudit = (input: AuditInput, actorOverride?: SessionLike): void => {
  const actor = actorOverride
    ? { accountId: actorOverride.accountId, username: actorOverride.username, name: actorOverride.name }
    : currentActor();

  const entry: AuditLog = {
    id: makeId(),
    at: new Date().toISOString(),
    accountId: actor.accountId,
    username: actor.username,
    name: actor.name,
    action: input.action,
    area: input.area,
    summary: input.summary,
    ...(typeof input.siteId === 'number' ? { siteId: input.siteId } : {}),
    ...(input.siteName ? { siteName: input.siteName } : {}),
  };

  try {
    const next = [entry, ...getAuditLogs()];
    writeArray(AUDIT_KEY, next.slice(0, MAX_AUDIT_LOGS));
  } catch (error) {
    /* 로그를 못 남겨도 원래 작업은 계속 진행합니다. */
    console.warn('감사 로그 저장 실패:', error);
  }
};

/** 로그 전체 삭제 (최고관리자만 — 화면에서 권한을 확인합니다) */
export const clearAuditLogs = (): void => {
  localStorage.removeItem(AUDIT_KEY);
};

/** 감사 로그 건수 */
export const countAuditLogs = (): number => getAuditLogs().length;

/** 행위 이름 (화면 표시용) */
export const auditActionLabel = (action: AuditAction): string => {
  switch (action) {
    case 'login':
      return '로그인';
    case 'logout':
      return '로그아웃';
    case 'login-fail':
      return '로그인 실패';
    case 'create':
      return '작성';
    case 'update':
      return '수정';
    case 'delete':
      return '삭제';
    case 'export':
      return '내보내기';
    case 'restore':
      return '복원';
    case 'account':
      return '계정';
    case 'lock':
      return '확정';
    default:
      return action;
  }
};

/** 행위별 강조 색 (CSS 클래스 접미사) */
export const auditActionTone = (action: AuditAction): string => {
  if (action === 'delete' || action === 'login-fail') return 'danger';
  if (action === 'create') return 'create';
  if (action === 'update') return 'update';
  if (action === 'login' || action === 'logout') return 'login';
  return 'etc';
};

/** 2026-12-10 14:05:32 형태 */
export const formatAuditTime = (iso: string): string => {
  if (!iso) return '-';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
};

/** 로그 1건이 검색어에 해당하는지 */
const matches = (log: AuditLog, query: string): boolean => {
  if (!query) return true;
  const q = query.toLowerCase();
  return [log.summary, log.area, log.name, log.username, log.siteName ?? '']
    .join(' ')
    .toLowerCase()
    .includes(q);
};

export interface AuditFilter {
  /** 행위 (빈 값이면 전체) */
  action?: AuditAction | '';
  /** 영역 (빈 값이면 전체) */
  area?: string;
  /** 검색어 */
  query?: string;
  /** 최대 건수 */
  limit?: number;
}

/** 조건에 맞는 로그 (최신순) */
export const filterAuditLogs = (filter: AuditFilter = {}): AuditLog[] => {
  const { action = '', area = '', query = '', limit = 500 } = filter;
  return getAuditLogs()
    .filter(log => (action ? log.action === action : true))
    .filter(log => (area ? log.area === area : true))
    .filter(log => matches(log, query.trim()))
    .slice(0, limit);
};

/** 로그에 등장한 영역 목록 (필터용) */
export const auditAreas = (): string[] => {
  const set = new Set<string>();
  getAuditLogs().forEach(log => {
    if (log.area) set.add(log.area);
  });
  return [...set].sort((a, b) => a.localeCompare(b, 'ko'));
};

/** CSV 한 칸 escaping */
const csvCell = (value: string | number | undefined): string => {
  const text = value === undefined ? '' : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
};

/** 감사 로그 → CSV 문자열 (엑셀에서 바로 열립니다) */
export const buildAuditCsv = (logs: AuditLog[]): string => {
  const head = ['일시', '행위', '영역', '내용', '성명', '아이디', '현장'];
  const rows = logs.map(log =>
    [
      formatAuditTime(log.at),
      auditActionLabel(log.action),
      log.area,
      log.summary,
      log.name,
      log.username,
      log.siteName ?? '',
    ]
      .map(csvCell)
      .join(','),
  );
  return [head.join(','), ...rows].join('\n');
};

/** 감사 로그 CSV 파일로 내려받기 */
export const downloadAuditCsv = (logs: AuditLog[]): string => {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_` +
    `${pad(d.getHours())}${pad(d.getMinutes())}`;
  const fileName = `구보공영_감사로그_${stamp}.csv`;

  /* 엑셀에서 한글이 깨지지 않도록 BOM 을 붙입니다. */
  const blob = new Blob(['\uFEFF', buildAuditCsv(logs)], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return fileName;
};
