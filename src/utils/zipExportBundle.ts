/**
 * 전체 내보내기 (ZIP) — 설계서 §14.3 탈출 경로
 *
 * 왜 필요한가:
 *   관리형 호스팅의 `r2_get` 은 **1MiB 초과 객체를 꺼낼 수 없습니다**(§9-13).
 *   지금 자료에는 39MB 짜리 매뉴얼 한 건이 이미 있습니다.
 *   즉 도구로는 나올 수 없는 파일이 실물로 존재합니다.
 *   그래서 앱 안에 ZIP 내보내기를 둡니다 — 이것이 유일한 탈출 경로입니다.
 *
 * 폴더 구조 (설계서 §14.3):
 *   documents/<source>/*   원본 파일 (documents / hq / staff)
 *   documents.json         서류 메타데이터
 *   snapshots.json         확정본 메타데이터 (5단계에서 채워집니다)
 *   data/*.json            LocalStorage 원본 (현장·계정·감사로그 등)
 *   manifest.json          생성 시각 · 건수 · 파일별 sha256 / CRC32
 *
 * ⚠️ ZIP 은 **브라우저에서 만들어 사용자가 직접 보관**합니다. 서버에 남기지 않습니다.
 *    owner 만 실행할 수 있고, 실행 자체를 감사 로그에 기록합니다.
 */

import { BACKUP_DATA_KEYS, FILE_SOURCES } from './backupStorage';
import { logAudit } from './auditStorage';
import { buildZip, safeZipName, type ZipEntry } from './zipExport';

/** 파일명에 쓸 시각 — 20261211_1430 */
const stampText = (d: Date = new Date()): string => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}` +
    `_${pad(d.getHours())}${pad(d.getMinutes())}`
  );
};

/** 파일명에 못 쓰는 문자를 제거하고 확장자를 붙입니다. */
const displayNameForFile = (sourceId: string, key: string, blob: Blob): string => {
  const safeKey = safeZipName(key.replace(/\//g, '_'), 'file');
  if (/\.[a-z0-9]{1,6}$/i.test(safeKey)) return `${sourceId}__${safeKey}`.slice(-180);
  const byType: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  const ext = byType[blob.type] ?? 'bin';
  return `${sourceId}__${safeKey}.${ext}`.slice(-180);
};

export interface ExportProgress {
  phase: 'collect' | 'files' | 'zip' | 'done';
  done: number;
  total: number;
  message: string;
}

export interface ExportResult {
  fileName: string;
  bytes: number;
  fileCount: number;
  /** 읽지 못한 저장소 이름 (있으면 화면에 경고) */
  failedSources: string[];
  /** data/*.json 에 담긴 LocalStorage 키 수 */
  dataKeys: number;
}

/**
 * 전체 자료를 ZIP 으로 만들어 내려받습니다.
 * @param onProgress 진행률
 */
export const exportEverythingAsZip = async (
  onProgress?: (p: ExportProgress) => void,
): Promise<ExportResult> => {
  const entries: ZipEntry[] = [];
  const failedSources: string[] = [];
  const createdAt = new Date().toISOString();

  /* ---------- 1. LocalStorage 원본 → data/*.json ---------- */
  onProgress?.({ phase: 'collect', done: 0, total: 1, message: '데이터를 모으는 중…' });

  const dataSummary: { key: string; label: string; group: string; raw: string | null }[] = [];
  BACKUP_DATA_KEYS.forEach(({ key, label, group }) => {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key);
    } catch {
      raw = null;
    }
    dataSummary.push({ key, label, group, raw });
    if (raw !== null) {
      entries.push({ path: `data/${safeZipName(key, 'key')}.json`, data: raw });
    }
  });

  /* ---------- 2. 첨부 파일 본문 ---------- */
  let total = 0;
  for (const source of FILE_SOURCES) {
    try {
      const files = await source.readAll();
      total += files.length;
    } catch {
      failedSources.push(source.label);
    }
  }

  let done = 0;
  const fileRecords: { source: string; key: string; path: string; size: number; type: string }[] = [];

  for (const source of FILE_SOURCES) {
    let files: { key: string; blob: Blob }[] = [];
    try {
      files = await source.readAll();
    } catch {
      continue;
    }
    for (const f of files) {
      const name = displayNameForFile(source.id, f.key, f.blob);
      const path = `documents/${source.id}/${name}`;
      entries.push({ path, data: f.blob });
      fileRecords.push({ source: source.id, key: f.key, path, size: f.blob.size, type: f.blob.type });
      done += 1;
      onProgress?.({
        phase: 'files',
        done,
        total,
        message: `첨부 파일 담는 중… (${done}/${total})`,
      });
    }
  }

  /* ---------- 3. 서류 메타데이터 ---------- */
  const docsRaw = dataSummary.find(d => d.key === 'gubo_site_documents')?.raw ?? null;
  let documents: unknown = [];
  try {
    documents = docsRaw ? JSON.parse(docsRaw) : [];
  } catch {
    documents = [];
  }
  const documentCount = Array.isArray(documents) ? documents.length : 0;

  entries.push({
    path: 'documents.json',
    data: JSON.stringify(
      {
        generatedAt: createdAt,
        note: '서류 메타데이터와 첨부 파일 대응표',
        count: documentCount,
        documents,
        files: fileRecords,
      },
      null,
      2,
    ),
  });

  /* ---------- 4. 확정본 (5단계에서 연결) ---------- */
  entries.push({
    path: 'snapshots.json',
    data: JSON.stringify(
      {
        generatedAt: createdAt,
        note: 'PDF 확정본은 5단계에서 연결됩니다. 현재는 빈 목록입니다.',
        snapshots: [],
      },
      null,
      2,
    ),
  });

  /* ---------- 5. ZIP + manifest ---------- */
  onProgress?.({ phase: 'zip', done: 0, total: entries.length, message: 'ZIP 만드는 중…' });

  const built = await buildZip(
    entries,
    (d, t) => {
      onProgress?.({ phase: 'zip', done: d, total: t, message: `ZIP 만드는 중… (${d}/${t})` });
    },
    {
      manifestPath: 'manifest.json',
      manifestMeta: {
        kind: 'full-export-zip',
        generatedAt: createdAt,
        counts: {
          localStorageKeys: dataSummary.filter(d => d.raw !== null).length,
          documents: documentCount,
          attachmentFiles: fileRecords.length,
          snapshots: 0,
        },
        failedSources,
        localStorage: dataSummary.map(d => ({
          key: d.key,
          label: d.label,
          group: d.group,
          present: d.raw !== null,
        })),
        fileMap: fileRecords,
      },
    },
  );

  /* ---------- 6. 다운로드 ---------- */
  const fileName = `구보공영_전체내보내기_${stampText()}.zip`;
  const url = URL.createObjectURL(built.blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 10_000);

  onProgress?.({ phase: 'done', done: 1, total: 1, message: '완료' });

  const dataKeys = dataSummary.filter(d => d.raw !== null).length;
  logAudit({
    action: 'export',
    area: '백업',
    summary:
      `전체 내보내기(ZIP) — 첨부 ${fileRecords.length}건 · 데이터 ${dataKeys}종` +
      (failedSources.length ? ` (실패: ${failedSources.join(', ')})` : ''),
  });

  return {
    fileName,
    bytes: built.blob.size,
    fileCount: fileRecords.length,
    failedSources,
    dataKeys,
  };
};

/** 이 내보내기를 쓸 수 있는 환경인지 (IndexedDB 접근 가능 여부) */
export const zipExportSupported = (): boolean => {
  try {
    return typeof indexedDB !== 'undefined' && typeof Blob !== 'undefined';
  } catch {
    return false;
  }
};
