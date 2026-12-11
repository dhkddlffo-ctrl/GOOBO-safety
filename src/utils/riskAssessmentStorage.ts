/**
 * 위험성평가 (서식 SCM-002-1.01 위험성평가표 / 등록부) 저장소
 *
 * 서버가 없으므로 표 데이터는 LocalStorage 에, 첨부파일 본문은
 * IndexedDB(documentStorage) 에 보관합니다. (문서보관함과 동일한 방식)
 */

import { RiskAssessment, RiskRow, RiskAttachment, RiskGrade, RiskScore } from '../types';
import { putFile, getFile, deleteFile, generateStorageKey } from './documentStorage';
import { logAudit } from './auditStorage';

/* ------------------------------------------------------------------ */
/* 상수                                                                */
/* ------------------------------------------------------------------ */

const ASSESSMENTS_KEY = 'gubo_risk_assessments';
const ATTACHMENTS_KEY = 'gubo_risk_attachments';

/**
 * 1장에 들어가는 기본 행 수.
 * 1장은 5행 + 하단 기입란(추가위험요인·모니터링·서명란·등급안내)으로 **고정**이고,
 * 행이 5개를 넘으면 2장부터 이어서 인쇄됩니다.
 */
export const DEFAULT_RISK_ROWS = 5;

/** 1장에 들어가는 행 수 (1장 = 고정 서식) */
export const ROWS_PER_FIRST_PAGE = 5;

/** 2장부터 한 장에 들어가는 행 수 */
export const ROWS_PER_SECOND_PAGE = 6;

/**
 * 조치/점검 묶음 항목.
 * 이 중 하나를 고치면 '아래 행에 함께 적용' 옵션이 켜져 있을 때
 * 아래 행들의 같은 항목도 함께 바뀝니다.
 */
export const ACTION_FIELDS = ['actionDueDate', 'actionDoneDate', 'inspector'] as const;

/** 재해 형태 선택지 — 사고사례 분류와 맞춰 통계를 함께 볼 수 있게 합니다. */
export const ACCIDENT_TYPES = [
  '추락',
  '낙하·비래',
  '전도',
  '충돌·접촉',
  '협착',
  '끼임',
  '깔림·뒤집힘',
  '절단·베임·찔림',
  '전기감전',
  '화재·폭발',
  '붕괴·무너짐',
  '질식',
  '중량물 취급',
  '질병',
  '기타',
] as const;

/* ------------------------------------------------------------------ */
/* 평가 계산                                                           */
/* ------------------------------------------------------------------ */

/**
 * 평가합계 = 강도 + 빈도  (⚠️ 곱셈이 아닙니다)
 * 강도·빈도가 모두 입력된 경우에만 합계를 냅니다. 아니면 0.
 *
 * 회사 양식 예시: 강도 2 · 빈도 2 → 합계 4 → 등급 상
 */
export const calcTotal = (row: Pick<RiskRow, 'intensity' | 'frequency'>): number => {
  if (!row.intensity || !row.frequency) return 0;
  return row.intensity + row.frequency;
};

/**
 * 평가 등급.
 *  합계 2~3 → 하(일상관리)
 *  합계 4   → 상(중점관리)
 */
export const calcGrade = (total: number): RiskGrade | '' => {
  if (total <= 0) return '';
  return total >= 4 ? '상' : '하';
};

/** 행 하나의 합계·등급을 함께 계산 */
export const evaluateRow = (row: RiskRow): { total: number; grade: RiskGrade | '' } => {
  const total = calcTotal(row);
  return { total, grade: calcGrade(total) };
};

/** 표 전체 요약 (상등급 건수 등) */
export const summarizeAssessment = (assessment: RiskAssessment) => {
  let filled = 0;
  let high = 0;
  let low = 0;
  let done = 0;

  assessment.rows.forEach(row => {
    const hasContent = row.hazard.trim() !== '';
    if (!hasContent) return;
    filled += 1;

    const { grade } = evaluateRow(row);
    if (grade === '상') high += 1;
    if (grade === '하') low += 1;

    /* 조치완료일이 채워져 있으면 조치 완료로 봅니다. */
    if (row.actionDoneDate) done += 1;
  });

  return { filled, high, low, done };
};

/* ------------------------------------------------------------------ */
/* 기본값 생성                                                         */
/* ------------------------------------------------------------------ */

const newId = (): string => `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

export const createEmptyRiskRow = (): RiskRow => ({
  id: newId(),
  workPeriod: '',
  workLocation: '',
  hazardFinder: '',
  hazard: '',
  accidentType: '',
  intensity: 0,
  frequency: 0,
  manageRegistered: '',
  improvementPlan: '',
  actionDueDate: '',
  actionDoneDate: '',
  inspector: '',
});

/** 위험성평가표 1건의 빈 서식 (기본 14행 — 화면에서 행을 더 추가할 수 있음) */
export const createEmptyRiskAssessment = (
  siteId: number,
  siteName: string,
  author = '',
): RiskAssessment => {
  const now = new Date().toISOString();
  return {
    id: newId(),
    siteId,
    siteName,
    constructionName: siteName,
    author,
    writtenAt: now.slice(0, 10),
    rows: Array.from({ length: DEFAULT_RISK_ROWS }, () => createEmptyRiskRow()),
    extraHazards: '',
    monitoringNote: '',
    note: '',
    createdAt: now,
    updatedAt: now,
  };
};

/**
 * 새 **임시저장(작성 중)** 위험성평가표.
 *
 * 게시판의 [✍️ 위험성평가 작성]은 이 서식을 만듭니다.
 * `isDraft: true` 라서 게시판 목록에는 나타나지 않고,
 * [📝 게시글 등록]을 눌러야 게시글로 올라갑니다.
 */
export const createDraftRiskAssessment = (
  siteId: number,
  siteName: string,
  author = '',
): RiskAssessment => ({
  ...createEmptyRiskAssessment(siteId, siteName, author),
  isDraft: true,
});

/* ------------------------------------------------------------------ */
/* 이전 작성글 불러오기                                                 */
/* ------------------------------------------------------------------ */

/** 아무 값도 들어 있지 않은 빈 행인지 */
const isBlankRow = (row: RiskRow): boolean =>
  row.hazard.trim() === '' &&
  row.workPeriod.trim() === '' &&
  row.workLocation.trim() === '' &&
  row.hazardFinder.trim() === '' &&
  row.accidentType === '' &&
  !row.intensity &&
  !row.frequency &&
  row.manageRegistered === '' &&
  row.improvementPlan.trim() === '' &&
  row.actionDueDate === '' &&
  row.actionDoneDate === '' &&
  row.inspector.trim() === '';

/**
 * 다른 위험성평가표의 행을 지금 서식에 붙일 수 있는 형태로 복사합니다.
 *
 *  - 행 id 는 **새로 만듭니다.** (같은 id 가 두 곳에 있으면 수정이 엉뚱한 행에 적용됩니다)
 *  - 조치/점검 '개별 수정' 기록은 그대로 옮겨 원래 성격을 유지합니다.
 *  - 맨 아래의 빈 행은 잘라냅니다. (빈 줄까지 따라오면 서식이 지저분해집니다)
 */
export const cloneRiskRows = (rows: RiskRow[]): RiskRow[] => {
  const copy: RiskRow[] = rows.map(row => ({
    ...row,
    id: newId(),
    actionEdited: row.actionEdited ? [...row.actionEdited] : undefined,
  }));

  while (copy.length > 1 && isBlankRow(copy[copy.length - 1])) copy.pop();

  return copy.length > 0 ? copy : [createEmptyRiskRow()];
};

/* ------------------------------------------------------------------ */
/* 위험성평가표 저장 (LocalStorage)                                     */
/* ------------------------------------------------------------------ */

export const getRiskAssessments = (siteId?: number): RiskAssessment[] => {
  const raw = localStorage.getItem(ASSESSMENTS_KEY);
  if (!raw) return [];
  try {
    const all = JSON.parse(raw) as RiskAssessment[];
    if (!Array.isArray(all)) return [];
    return siteId === undefined ? all : all.filter(a => a.siteId === siteId);
  } catch {
    return [];
  }
};

export const getRiskAssessment = (id: string): RiskAssessment | null =>
  getRiskAssessments().find(a => a.id === id) ?? null;

export const saveRiskAssessment = (assessment: RiskAssessment): void => {
  const all = getRiskAssessments();
  const next = { ...assessment, updatedAt: new Date().toISOString() };
  const index = all.findIndex(a => a.id === assessment.id);
  if (index >= 0) all[index] = next;
  else all.unshift(next);
  localStorage.setItem(ASSESSMENTS_KEY, JSON.stringify(all));
  logAudit({
    action: index >= 0 ? 'update' : 'create',
    area: '위험성평가',
    summary: `${assessment.siteName || `현장 ${assessment.siteId}`} 위험성평가 ${
      assessment.isDraft ? '임시저장' : index >= 0 ? '수정' : '작성'
    }`,
    siteId: assessment.siteId,
    siteName: assessment.siteName,
  });
};

export const deleteRiskAssessment = (id: string): void => {
  const all = getRiskAssessments();
  const target = all.find(a => a.id === id);
  const next = all.filter(a => a.id !== id);
  localStorage.setItem(ASSESSMENTS_KEY, JSON.stringify(next));
  logAudit({
    action: 'delete',
    area: '위험성평가',
    summary: `${target?.siteName || `현장 ${target?.siteId ?? '-'}`} 위험성평가 삭제`,
    siteId: target?.siteId,
    siteName: target?.siteName,
  });
};

/* ------------------------------------------------------------------ */
/* 임시저장 / 게시글 등록                                               */
/* ------------------------------------------------------------------ */

/**
 * 게시판에 **등록된** 평가만 (임시저장본 제외).
 *
 * 등록부 목록 · 이전 작성글 불러오기 · 상등급 불러오기는 모두 이 목록을 씁니다.
 * (임시저장본이 섞이면 아직 올리지 않은 글이 게시판에 보입니다)
 */
export const getPublishedRiskAssessments = (siteId?: number): RiskAssessment[] =>
  getRiskAssessments(siteId).filter(a => !a.isDraft);

/** 아직 게시판에 올리지 않은 **임시저장** 평가만 (최근 저장한 것이 위로) */
export const getDraftRiskAssessments = (siteId?: number): RiskAssessment[] =>
  getRiskAssessments(siteId)
    .filter(a => a.isDraft)
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));

/** 임시저장된 평가를 게시판에 올립니다. (이후 등록부 목록에 나타납니다) */
export const publishRiskAssessment = (assessment: RiskAssessment): RiskAssessment => {
  const published: RiskAssessment = { ...assessment };
  /* 임시저장 표시를 지워 게시판 목록에 포함되게 합니다. */
  delete published.isDraft;
  saveRiskAssessment(published);
  return { ...published, updatedAt: new Date().toISOString() };
};

/* ------------------------------------------------------------------ */
/* 부속 서식 첨부 (양식 10~13페이지 등)                                 */
/* ------------------------------------------------------------------ */

export const getRiskAttachments = (siteId?: number): RiskAttachment[] => {
  const raw = localStorage.getItem(ATTACHMENTS_KEY);
  if (!raw) return [];
  try {
    const all = JSON.parse(raw) as RiskAttachment[];
    if (!Array.isArray(all)) return [];
    return siteId === undefined ? all : all.filter(a => a.siteId === siteId);
  } catch {
    return [];
  }
};

/**
 * 첨부파일 저장 — 파일 본문은 IndexedDB, 정보는 LocalStorage.
 * 본문 저장이 실패하면 정보를 남기지 않습니다(깨진 항목 방지).
 */
export const saveRiskAttachment = async (
  siteId: number,
  siteName: string,
  file: File,
  meta: { title: string; period: string; uploadedBy: string },
): Promise<RiskAttachment> => {
  const storageKey = generateStorageKey(file.name);
  await putFile(storageKey, file);

  const attachment: RiskAttachment = {
    id: newId(),
    siteId,
    siteName,
    title: meta.title.trim() || file.name,
    period: meta.period,
    fileName: file.name,
    fileSize: file.size,
    fileType: file.type || 'application/octet-stream',
    storageKey,
    uploadedBy: meta.uploadedBy,
    createdAt: new Date().toISOString(),
  };

  const all = getRiskAttachments();
  all.unshift(attachment);
  localStorage.setItem(ATTACHMENTS_KEY, JSON.stringify(all));
  return attachment;
};

/** 첨부 삭제 — 파일 본문(IndexedDB)과 정보(LocalStorage)를 함께 지웁니다. */
export const deleteRiskAttachment = async (id: string): Promise<void> => {
  const all = getRiskAttachments();
  const target = all.find(a => a.id === id);
  if (!target) return;

  try {
    await deleteFile(target.storageKey);
  } catch {
    /* 파일이 이미 없어도 정보는 지웁니다. */
  }

  localStorage.setItem(ATTACHMENTS_KEY, JSON.stringify(all.filter(a => a.id !== id)));
};

/** 첨부파일 본문 가져오기 (미리보기·다운로드용) */
export const getRiskAttachmentFile = (attachment: RiskAttachment): Promise<Blob | null> =>
  getFile(attachment.storageKey);

/* ------------------------------------------------------------------ */
/* 강도·빈도 선택 토글                                                 */
/* ------------------------------------------------------------------ */

/**
 * 강도/빈도 값 선택. 이미 선택된 값을 다시 누르면 해제(0)됩니다.
 * (잘못 눌렀을 때 빈 칸으로 되돌릴 수 있게)
 */
export const toggleScore = (current: RiskScore | 0, next: RiskScore): RiskScore | 0 =>
  current === next ? 0 : next;

/** 강도·빈도 표기 (0 → '-') */
export const scoreLabel = (value: RiskScore | 0): string => (value ? String(value) : '-');
