/**
 * 전체 데이터 백업 / 복원
 *
 * 이 앱은 서버 없이 LocalStorage + IndexedDB 에만 데이터를 보관하므로
 * 브라우저 캐시 정리·시크릿 모드·PC 교체 시 모든 자료가 사라질 수 있습니다.
 * 이 모듈은 전체 데이터를 파일 하나(.json)로 내려받고 되돌리는 기능을 제공합니다.
 *
 * 저장 데이터는 '가공하지 않은 원본 문자열'로 담습니다.
 * → 앱 구조(스키마)가 바뀌어도 백업 파일은 그대로 유효하고,
 *   복원 시 손실 없이 원래 상태로 되돌릴 수 있습니다.
 *
 * ⚠️ 첨부파일 본문(Blob)은 IndexedDB **세 곳**에 나뉘어 저장됩니다.
 *    (v1 백업은 첫 번째 저장소만 담아 본사게시판·안전인력 첨부가 누락되었습니다)
 *     - documents : 현장문서 · 약도 · 서명 · 사진대지 · 위험성평가 첨부 · 직인
 *     - hq        : 본사 게시판 첨부
 *     - staff     : 안전인력 지정서 · 교육이수증
 *    파일 항목마다 `source` 를 기록해 복원 시 원래 저장소로 되돌립니다.
 *    (source 가 없는 v1 파일은 documents 로 간주 — 구버전 파일도 복원 가능)
 */

import { getAllFiles, getAllFileKeys, putFile, deleteFile } from './documentStorage';
import { getAllHqFiles, getAllHqFileKeys, putHqFile, deleteHqFile } from './hqStorage';
import {
  getAllStaffDocFiles,
  getAllStaffDocFileKeys,
  putStaffDocFile,
  deleteStaffDocFile,
} from './staffDocsStorage';
import { logAudit } from './auditStorage';

/* ------------------------------------------------------------------ */
/* 백업 대상 정의                                                       */
/* ------------------------------------------------------------------ */

/** LocalStorage 병합 방식 */
export type BackupMergeMode =
  /** 배열 — idField 기준 중복 제외하고 추가 */
  | 'array'
  /** 객체 맵(현장ID → 값) — 기존 키 우선 */
  | 'map'
  /** 원시값 배열(string[]) — 합집합 */
  | 'union'
  /** 병합 시 건드리지 않음 (덮어쓰기에서만 반영) */
  | 'skip';

export interface BackupKeySpec {
  key: string;
  label: string;
  /** 병합 시 중복 판단에 쓰는 식별 필드 (기본 'id') */
  idField?: string;
  /** 병합 방식 (기본 'array') */
  merge?: BackupMergeMode;
  /** 백업 화면에서 묶어 보여줄 그룹 */
  group: string;
}

/**
 * 백업 대상 LocalStorage 키.
 * `gubo_admin_auth`(로그인 상태)는 기기별 값이므로 백업하지 않습니다.
 * `gubo_corrupted_*`(손상 원본 격리본)도 사용자 데이터가 아니므로 제외합니다.
 */
export const BACKUP_DATA_KEYS: BackupKeySpec[] = [
  /* ---- 현장 ---- */
  { key: 'gubo_sites', label: '현장 목록', group: '현장' },
  { key: 'gubo_completed_sites', label: '준공 현장', group: '현장' },
  { key: 'gubo_site_info', label: '현장 기본정보·안전인력', merge: 'map', group: '현장' },

  /* ---- 현장 문서 ---- */
  { key: 'gubo_site_documents', label: '현장문서 (목록)', group: '현장 문서' },
  { key: 'gubo_doc_categories', label: '문서 분류', idField: 'key', group: '현장 문서' },

  /* ---- 사고사례 ---- */
  { key: 'gubo_accident_cases', label: '사고사례', group: '사고사례' },
  { key: 'gubo_accident_drafts', label: '사고사례 임시저장', group: '사고사례' },
  {
    key: 'gubo_accident_work_hours',
    label: '재해율 기준 근로시간',
    merge: 'map',
    group: '사고사례',
  },

  /* ---- 위험성평가 ---- */
  { key: 'gubo_risk_assessments', label: '위험성평가표', group: '위험성평가' },
  { key: 'gubo_risk_attachments', label: '위험성평가 부속서식', group: '위험성평가' },
  { key: 'gubo_risk_uploads', label: '올린 위험성평가 (사진)', group: '위험성평가' },
  { key: 'gubo_risk_comments', label: '위험성평가 댓글', group: '위험성평가' },
  { key: 'gubo_high_grade_records', label: '상등급 관리 시트', group: '위험성평가' },
  {
    key: 'gubo_report_bundles',
    label: '안전보건 보고서 묶음',
    idField: 'assessmentId',
    group: '위험성평가',
  },

  /* ---- 현장 서식 ---- */
  { key: 'gubo_emergency_plans', label: '비상연락망', merge: 'map', group: '현장 서식' },
  { key: 'gubo_safety_policies', label: '현장소장 경영방침', merge: 'map', group: '현장 서식' },
  { key: 'gubo_org_charts', label: '안전조직도', merge: 'map', group: '현장 서식' },

  /* ---- 건의 · 작업중지 ---- */
  { key: 'gubo_suggestions', label: '건의사항', group: '건의·작업중지' },
  { key: 'gubo_work_stops', label: '작업중지권', group: '건의·작업중지' },

  /* ---- 본사 게시판 ---- */
  { key: 'gubo_hq_posts', label: '본사 게시판 글·첨부정보', group: '본사 게시판' },
  { key: 'gubo_hq_categories', label: '본사 게시판 분류', idField: 'key', group: '본사 게시판' },
  { key: 'gubo_hq_acks', label: '필독 확인 기록', group: '본사 게시판' },
  { key: 'gubo_hq_favorites', label: '즐겨찾기', merge: 'union', group: '본사 게시판' },
  { key: 'gubo_hq_recent', label: '최근 본 자료', merge: 'union', group: '본사 게시판' },
  { key: 'gubo_hq_last_seen', label: '새 글 확인 시각', merge: 'skip', group: '본사 게시판' },

  /* ---- 계정 · 감사 ---- */
  /* 계정은 복원 시 덮어쓰기에서만 반영합니다(병합 시 건너뜀).
     → 다른 기기 백업을 합쳐도 현재 로그인 계정이 사라지지 않습니다. */
  { key: 'gubo_accounts', label: '관리자 계정', merge: 'skip', group: '계정·감사' },
  { key: 'gubo_audit_logs', label: '감사 로그', group: '계정·감사' },
];

/** 백업 화면 그룹 순서 */
export const BACKUP_GROUPS = [
  '현장',
  '현장 문서',
  '사고사례',
  '위험성평가',
  '현장 서식',
  '건의·작업중지',
  '본사 게시판',
  '계정·감사',
] as const;

/** 복원 시 허용하는 키 목록 (그 외 키는 무시 → 임의 키 주입 방지) */
const ALLOWED_KEYS = new Set<string>(BACKUP_DATA_KEYS.map(d => d.key));

/** 첨부파일 저장소 */
export type FileSourceId = 'documents' | 'hq' | 'staff';

interface FileSourceSpec {
  id: FileSourceId;
  label: string;
  readAll: () => Promise<{ key: string; blob: Blob }[]>;
  readKeys: () => Promise<string[]>;
  put: (key: string, blob: Blob) => Promise<void>;
  remove: (key: string) => Promise<void>;
}

export const FILE_SOURCES: FileSourceSpec[] = [
  {
    id: 'documents',
    label: '현장문서·약도·서명·사진·위험성평가 첨부',
    readAll: getAllFiles,
    readKeys: getAllFileKeys,
    put: putFile,
    remove: deleteFile,
  },
  {
    id: 'hq',
    label: '본사 게시판 첨부',
    readAll: getAllHqFiles,
    readKeys: getAllHqFileKeys,
    put: putHqFile,
    remove: deleteHqFile,
  },
  {
    id: 'staff',
    label: '안전인력 지정서·교육이수증',
    readAll: getAllStaffDocFiles,
    readKeys: getAllStaffDocFileKeys,
    put: putStaffDocFile,
    remove: deleteStaffDocFile,
  },
];

const findFileSource = (id: string | undefined): FileSourceSpec | undefined =>
  FILE_SOURCES.find(s => s.id === (id ?? 'documents'));

export const BACKUP_APP_ID = 'gubo-safety';
export const BACKUP_FORMAT_VERSION = 2;

/* ------------------------------------------------------------------ */
/* 타입                                                                */
/* ------------------------------------------------------------------ */

export interface BackupFileEntry {
  /** 어느 IndexedDB 에 있던 파일인지 (v1 백업에는 없음 → documents) */
  source?: FileSourceId;
  key: string;
  type: string;
  base64: string;
}

export interface BackupPayload {
  app: string;
  formatVersion: number;
  createdAt: string;
  includeFiles: boolean;
  /** LocalStorage 원본 문자열 (없는 키는 null) */
  data: Record<string, string | null>;
  files?: BackupFileEntry[];
}

export interface BackupSourceStat {
  id: FileSourceId;
  label: string;
  count: number;
  bytes: number;
}

export interface BackupSummary {
  createdAt: string;
  includeFiles: boolean;
  /** 데이터별 건수 (표시용) */
  counts: { label: string; count: number }[];
  fileCount: number;
  /** 파일 본문 총 바이트 */
  fileBytes: number;
  /** 저장소별 첨부 현황 */
  sources: BackupSourceStat[];
  /** 읽지 못한 저장소 (있으면 안내) */
  failedSources: string[];
}

export type RestoreMode = 'merge' | 'replace';

export interface RestoreResult {
  /** 실제로 데이터가 반영된 키 수 (빈 항목은 세지 않음) */
  appliedKeys: number;
  /** 덮어쓰기에서 비어 있어 지운 키 수 */
  removedKeys: number;
  /** 복원한 파일 수 */
  restoredFiles: number;
  /** 병합 모드에서 건너뛴 항목 수 */
  skipped: number;
  /** 저장소별 복원 파일 수 */
  restoredBySource: BackupSourceStat[];
  /** 실패한 파일 수 */
  failedFiles: number;
}

/* ------------------------------------------------------------------ */
/* base64 변환 (대용량 안전)                                            */
/* ------------------------------------------------------------------ */

const blobToBase64 = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result);
      // "data:...;base64,XXXX" → XXXX
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error('파일을 읽지 못했습니다.'));
    reader.readAsDataURL(blob);
  });

const base64ToBlob = (base64: string, type: string): Blob => {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: type || 'application/octet-stream' });
};

const base64Bytes = (base64: string): number => Math.floor((base64.length * 3) / 4);

/* ------------------------------------------------------------------ */
/* 내보내기                                                            */
/* ------------------------------------------------------------------ */

export interface CreateBackupResult {
  payload: BackupPayload;
  /** 읽지 못한 저장소 이름 */
  failedSources: string[];
}

/** 현재 저장된 데이터로 백업 객체를 만듭니다. */
export const createBackup = async (includeFiles: boolean): Promise<CreateBackupResult> => {
  const data: Record<string, string | null> = {};
  BACKUP_DATA_KEYS.forEach(({ key }) => {
    data[key] = localStorage.getItem(key);
  });

  let files: BackupFileEntry[] = [];
  const failedSources: string[] = [];

  if (includeFiles) {
    // 저장소 하나가 실패해도 나머지는 백업합니다. (실패는 화면에 알림)
    for (const source of FILE_SOURCES) {
      try {
        const all = await source.readAll();
        const entries = await Promise.all(
          all.map(async f => ({
            source: source.id,
            key: f.key,
            type: f.blob.type || 'application/octet-stream',
            base64: await blobToBase64(f.blob),
          })),
        );
        files = [...files, ...entries];
      } catch {
        failedSources.push(source.label);
      }
    }
  }

  const payload: BackupPayload = {
    app: BACKUP_APP_ID,
    formatVersion: BACKUP_FORMAT_VERSION,
    createdAt: new Date().toISOString(),
    includeFiles,
    data,
    ...(includeFiles ? { files } : {}),
  };

  return { payload, failedSources };
};

/** 백업 파일명: 구보공영_전체백업_2026-11-18_1430.json */
export const buildBackupFileName = (date: Date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp =
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `_${pad(date.getHours())}${pad(date.getMinutes())}`;
  return `구보공영_전체백업_${stamp}.json`;
};

/** 백업 객체를 파일로 내려받습니다. */
export const downloadBackup = async (includeFiles: boolean): Promise<CreateBackupResult> => {
  const result = await createBackup(includeFiles);
  const text = JSON.stringify(result.payload);
  const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const a = document.createElement('a');
  a.href = url;
  a.download = buildBackupFileName();
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  // 다운로드가 시작된 뒤 정리
  setTimeout(() => URL.revokeObjectURL(url), 10_000);

  logAudit({
    action: 'export',
    area: '백업',
    summary: `전체 백업 내려받기${includeFiles ? ' (첨부파일 포함)' : ' (데이터만)'}`,
  });
  return result;
};

/* ------------------------------------------------------------------ */
/* 검증 / 미리보기                                                      */
/* ------------------------------------------------------------------ */

const countRecords = (raw: string | null): number => {
  if (!raw) return 0;
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.length;
    if (parsed && typeof parsed === 'object') return Object.keys(parsed).length;
    return 1;
  } catch {
    return 0;
  }
};

/** 백업 객체의 요약 정보 */
export const summarizeBackup = (payload: BackupPayload): BackupSummary => {
  const counts = BACKUP_DATA_KEYS.map(({ key, label }) => ({
    label,
    count: countRecords(payload.data?.[key] ?? null),
  })).filter(c => c.count > 0);

  const files = payload.files ?? [];

  const sources: BackupSourceStat[] = FILE_SOURCES.map(spec => {
    const mine = files.filter(f => (f.source ?? 'documents') === spec.id);
    return {
      id: spec.id,
      label: spec.label,
      count: mine.length,
      bytes: mine.reduce((sum, f) => sum + base64Bytes(f.base64), 0),
    };
  });

  return {
    createdAt: payload.createdAt,
    includeFiles: Boolean(payload.includeFiles),
    counts,
    fileCount: files.length,
    fileBytes: files.reduce((sum, f) => sum + base64Bytes(f.base64), 0),
    sources,
    failedSources: [],
  };
};

/** 백업 텍스트(JSON)를 검증하고 파싱합니다. 실패 시 한국어 오류 메시지를 던집니다. */
export const parseBackup = (text: string): { payload: BackupPayload; summary: BackupSummary } => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('백업 파일을 읽을 수 없습니다. JSON 형식이 올바르지 않습니다.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('백업 파일 형식이 올바르지 않습니다.');
  }

  const obj = parsed as Partial<BackupPayload>;

  if (obj.app !== BACKUP_APP_ID) {
    throw new Error('구보공영 안전관리 시스템의 백업 파일이 아닙니다.');
  }

  if (typeof obj.formatVersion !== 'number' || obj.formatVersion > BACKUP_FORMAT_VERSION) {
    throw new Error(
      `지원하지 않는 백업 버전입니다. (파일 v${String(obj.formatVersion)}, 지원 v${BACKUP_FORMAT_VERSION})`,
    );
  }

  if (!obj.data || typeof obj.data !== 'object') {
    throw new Error('백업 파일에 데이터가 없습니다.');
  }

  const data: Record<string, string | null> = {};
  Object.entries(obj.data).forEach(([key, value]) => {
    // 허용된 키만 복원 대상으로 인정합니다.
    if (!ALLOWED_KEYS.has(key)) return;
    data[key] = typeof value === 'string' ? value : null;
  });

  const payload: BackupPayload = {
    app: BACKUP_APP_ID,
    formatVersion: obj.formatVersion,
    createdAt: typeof obj.createdAt === 'string' ? obj.createdAt : new Date().toISOString(),
    includeFiles: Boolean(obj.includeFiles),
    data,
    ...(Array.isArray(obj.files)
      ? {
          files: obj.files.filter(
            (f): f is BackupFileEntry =>
              Boolean(f) && typeof f.key === 'string' && typeof f.base64 === 'string',
          ),
        }
      : {}),
  };

  return { payload, summary: summarizeBackup(payload) };
};

/* ------------------------------------------------------------------ */
/* 복원                                                                */
/* ------------------------------------------------------------------ */

const parseArray = (raw: string | null): unknown[] => {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

const parseMap = (raw: string | null): Record<string, unknown> => {
  if (!raw) return {};
  try {
    const v = JSON.parse(raw);
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

const idOf = (item: unknown, field: string): string | null => {
  if (item && typeof item === 'object' && field in item) {
    const value = (item as Record<string, unknown>)[field];
    return value === undefined || value === null ? null : String(value);
  }
  return null;
};

/** 배열 병합 — idField 기준 중복 제외 (기존 우선) */
const mergeArray = (
  existingRaw: string | null,
  incomingRaw: string | null,
  idField: string,
): { merged: string; skipped: number } => {
  const existing = parseArray(existingRaw);
  const incoming = parseArray(incomingRaw);

  const seen = new Set(existing.map(item => idOf(item, idField)).filter((v): v is string => !!v));
  let skipped = 0;
  const additions: unknown[] = [];

  incoming.forEach(item => {
    const id = idOf(item, idField);
    if (id !== null && seen.has(id)) {
      skipped += 1;
      return;
    }
    if (id !== null) seen.add(id);
    additions.push(item);
  });

  return { merged: JSON.stringify([...existing, ...additions]), skipped };
};

/** 문자열 배열 합집합 (즐겨찾기·최근 본 자료) */
const mergeUnion = (
  existingRaw: string | null,
  incomingRaw: string | null,
): { merged: string; skipped: number } => {
  const existing = parseArray(existingRaw).filter((v): v is string => typeof v === 'string');
  const incoming = parseArray(incomingRaw).filter((v): v is string => typeof v === 'string');
  const set = new Set(existing);
  let skipped = 0;
  incoming.forEach(v => {
    if (set.has(v)) skipped += 1;
    else set.add(v);
  });
  return { merged: JSON.stringify([...set]), skipped };
};

/** 객체 맵 병합 (기존 키 우선) */
const mergeMap = (
  existingRaw: string | null,
  incomingRaw: string | null,
): { merged: string; skipped: number } => {
  const existing = parseMap(existingRaw);
  const incoming = parseMap(incomingRaw);
  let skipped = 0;

  Object.keys(incoming).forEach(k => {
    if (k in existing) {
      skipped += 1;
      return;
    }
    existing[k] = incoming[k];
  });

  return { merged: JSON.stringify(existing), skipped };
};

/**
 * 백업을 복원합니다.
 * - replace : 백업 시점 상태로 완전히 되돌립니다. (기존 데이터 삭제)
 * - merge   : 기존 데이터를 유지하고 백업에만 있는 항목을 추가합니다.
 *
 * 복원 후에는 화면 전체를 새로고침해야 모든 컴포넌트가 새 데이터를 읽습니다.
 */
export const applyBackup = async (
  payload: BackupPayload,
  mode: RestoreMode,
): Promise<RestoreResult> => {
  let appliedKeys = 0;
  let removedKeys = 0;
  let skipped = 0;

  BACKUP_DATA_KEYS.forEach(spec => {
    const { key } = spec;
    const incoming = payload.data[key];
    if (incoming === undefined) return;

    if (mode === 'replace') {
      // 빈 항목은 실제로 지워진 경우에만 셉니다. (없던 키는 그냥 두면 됨)
      if (incoming === null) {
        if (localStorage.getItem(key) !== null) {
          localStorage.removeItem(key);
          removedKeys += 1;
        }
      } else {
        localStorage.setItem(key, incoming);
        appliedKeys += 1;
      }
      return;
    }

    // merge: 백업 값이 없으면 건드리지 않습니다.
    if (incoming === null) return;

    const existing = localStorage.getItem(key);
    if (existing === null) {
      localStorage.setItem(key, incoming);
      appliedKeys += 1;
      return;
    }

    const mergeMode: BackupMergeMode = spec.merge ?? 'array';
    if (mergeMode === 'skip') return;

    let merged: string | null = null;
    let localSkipped = 0;

    try {
      if (mergeMode === 'map') {
        const r = mergeMap(existing, incoming);
        merged = r.merged;
        localSkipped = r.skipped;
      } else if (mergeMode === 'union') {
        const r = mergeUnion(existing, incoming);
        merged = r.merged;
        localSkipped = r.skipped;
      } else {
        const r = mergeArray(existing, incoming, spec.idField ?? 'id');
        merged = r.merged;
        localSkipped = r.skipped;
      }
    } catch {
      skipped += 1;
      return;
    }

    if (merged === null) {
      skipped += 1;
      return;
    }

    localStorage.setItem(key, merged);
    skipped += localSkipped;
    appliedKeys += 1;
  });

  /* ---------- 파일 본문 ---------- */
  const files = payload.files ?? [];
  let restoredFiles = 0;
  let failedFiles = 0;

  const restoredBySource: BackupSourceStat[] = FILE_SOURCES.map(s => ({
    id: s.id,
    label: s.label,
    count: 0,
    bytes: 0,
  }));

  if (mode === 'replace' && payload.includeFiles) {
    // 완전 복원: 백업에 없는 파일은 저장소별로 정리합니다.
    for (const source of FILE_SOURCES) {
      const keep = new Set(
        files.filter(f => (f.source ?? 'documents') === source.id).map(f => f.key),
      );
      try {
        const existingKeys = await source.readKeys();
        await Promise.all(
          existingKeys.filter(k => !keep.has(k)).map(k => source.remove(k).catch(() => undefined)),
        );
      } catch {
        /* 파일 정리에 실패해도 복원은 계속합니다. */
      }
    }
  }

  for (const f of files) {
    const source = findFileSource(f.source);
    if (!source) {
      failedFiles += 1;
      continue;
    }
    try {
      await source.put(f.key, base64ToBlob(f.base64, f.type));
      restoredFiles += 1;
      const stat = restoredBySource.find(s => s.id === source.id);
      if (stat) {
        stat.count += 1;
        stat.bytes += base64Bytes(f.base64);
      }
    } catch {
      // 개별 파일 실패는 건너뜁니다.
      failedFiles += 1;
    }
  }

  logAudit({
    action: 'restore',
    area: '백업',
    summary: `백업 복원 (${mode === 'replace' ? '덮어쓰기' : '병합'}) — 데이터 ${appliedKeys}건, 파일 ${restoredFiles}건`,
  });

  return { appliedKeys, removedKeys, restoredFiles, skipped, restoredBySource, failedFiles };
};

/* ------------------------------------------------------------------ */
/* 표시 유틸                                                            */
/* ------------------------------------------------------------------ */

export const formatBytes = (bytes: number): string => {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const value = bytes / Math.pow(1024, i);
  return `${value >= 10 || i === 0 ? Math.round(value) : value.toFixed(1)} ${units[i]}`;
};

export const formatBackupDate = (iso: string): string => {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
