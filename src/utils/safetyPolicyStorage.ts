import {
  SiteSafetyPolicy,
  SiteSafetyPolicyPlanRow,
  SiteSafetyPolicyBoardPost,
  SiteSafetyPolicyDocSnapshot,
  PolicyPaper,
  PolicyDocKind,
} from '../types';
import { logAudit } from './auditStorage';

/**
 * 현장별 현장소장 안전보건 경영방침 저장소
 *
 * - LocalStorage 에 `gubo_safety_policies` 키로 현장(siteId) 단위 저장합니다.
 * - 하나의 레코드가 3종 문서를 함께 보관합니다.
 *     1) 경영방침 (방침 · 목표 · 세부추진계획 · 서명)
 *     2) 세부추진계획표 (추진계획별 관리담당 · 점검주기 · 점검방법 · 목표)
 *     3) 성과평가표 (평가항목별 지표 · 배점 · 실적 · 획득점수)
 * - 문서별 인쇄 용지(A4 / A3)를 `paper` 에 함께 저장합니다.
 * - 도장·서명 이미지는 문서 저장소와 동일하게 IndexedDB 를 쓰므로
 *   `sealImageKey` 에 파일 키만 보관합니다.
 */

const POLICY_KEY = 'gubo_safety_policies';

type PolicyMap = Record<string, SiteSafetyPolicy>;

/** 세부추진계획 기본 문구 (회사 서식) */
const DEFAULT_ACTION_PLANS = [
  '개인안전장구 착용 생활화 정착',
  'T.B.M시 작업내용에 따른 위험요소 도출 및 안전대책 수립',
  '현실괴리된 안전교육 탈피로 감성안전 실시',
];

/** 행 식별자 생성 */
export const generatePolicyRowId = (prefix = 'pr'): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;

/** 세부추진계획표 빈 행 */
export const createPlanRow = (plan = ''): SiteSafetyPolicyPlanRow => ({
  id: generatePolicyRowId('pr'),
  plan,
  owner: '',
  cycle: '월 1회',
  weight: 0,
  criteria: '',
  evidence: '',
  months: new Array(12).fill(0),
  scores: new Array(12).fill(0),
  note: '',
});

/** 연중 월 목록 (1월 ~ 12월) */
export const POLICY_MONTHS = [
  '1월',
  '2월',
  '3월',
  '4월',
  '5월',
  '6월',
  '7월',
  '8월',
  '9월',
  '10월',
  '11월',
  '12월',
] as const;

/** 12칸짜리 월별 배점 기본값 (모두 그 달 실시) */
const fullMonths = (points: number): number[] => new Array(12).fill(points);

/** 12칸짜리 빈 월별 배점 */
const noMonths = (): number[] => new Array(12).fill(0);

/** 세부추진계획표 기본값 — 회사 서식(2027년 샘플) 그대로 */
const DEFAULT_PLAN_ROWS = (): SiteSafetyPolicyPlanRow[] => [
  {
    id: generatePolicyRowId('pr'),
    plan: [
      '1. 실천 할 수 있는 위험성평가 작성',
      '· 근로자 위험성평가 등록부 작성 후 위험성평가 회의 참석',
      '· 월 2회 위험성평가 실시',
    ].join('\n'),
    owner: '안전관리자',
    cycle: '월 1회',
    weight: 40,
    criteria: ['· 40점: 월 2회 실시', '· 30점: 월 1회만 실시 또는 서류 형식적 작성'].join('\n'),
    evidence: '· 근로자 위험성평가 등록부',
    months: fullMonths(40),
    scores: noMonths(),
    note: '',
  },
  {
    id: generatePolicyRowId('pr'),
    plan: ['2. TBM 100% 참여로 안전의식 고취', '· 근로자 개개인 발표 참여'].join('\n'),
    owner: '안전관리자',
    cycle: '월 1회',
    weight: 40,
    criteria: ['· 40점: TBM 실시율 100%', '· 35점: TBM 실시율 95%', '· 30점: TBM 실시율 90%'].join(
      '\n',
    ),
    evidence: '· 월별 TBM 근로자 참석 기록지',
    months: fullMonths(40),
    scores: noMonths(),
    note: '',
  },
  {
    id: generatePolicyRowId('pr'),
    plan: [
      '4. 비상대응 역량 강화를 위한 모의훈련',
      '· 현장 시나리오 기반 비상대응 모의훈련 실시(반기 1회)',
      '· 훈련 후 7일 이내 강평 및 비상연락망·대응절차 현행화 100%',
    ].join('\n'),
    owner: '현장소장',
    cycle: '반기 1회',
    weight: 20,
    criteria: [
      '· 20점: 반기 1회 훈련',
      '· 10점: 훈련은 실시했으나 보고서 미작성',
      '· 미실시 0점',
    ].join('\n'),
    evidence: [
      '· 비상사태 모의훈련 계획서 및 훈련 시나리오',
      '· 훈련 결과보고서(훈련 사진, 현행화된 연락망/매뉴얼)',
    ].join('\n'),
    // 반기 1회 → 6월·12월
    months: noMonths().map((_, i) => (i === 5 || i === 11 ? 20 : 0)),
    scores: noMonths(),
    note: '',
  },
];

/** 기본 용지 설정 */
const defaultPaper = (): Record<PolicyDocKind, PolicyPaper> => ({
  policy: 'A4',
  plan: 'A4',
  eval: 'A4',
});

/** 기본 게시판 (문서별 빈 목록) */
export const defaultBoards = (): Record<PolicyDocKind, SiteSafetyPolicyBoardPost[]> => ({
  policy: [],
  plan: [],
  eval: [],
});

/** 기본 서식 (회사양식 그대로 + 현장명만 미리 채움) */
export const createEmptySafetyPolicy = (
  siteId: number,
  siteName: string,
  signerName = '',
): SiteSafetyPolicy => ({
  siteId,
  siteName,
  title: '현장소장 안전보건 경영방침',
  statement: '적극적인 사고방식으로 전 인원이 참여하는 안전 실현',
  goal: '참여하는 안전으로 무재해 현장 달성',
  actionPlans: [...DEFAULT_ACTION_PLANS],
  planRows: DEFAULT_PLAN_ROWS(),
  evalTerm: '',
  evalNote: '',
  writtenAt: todayISO(),
  declaredAt: todayISO(),
  authorName: '',
  signerTitle: '현장소장',
  signerName,
  sealImageKey: undefined,
  paper: defaultPaper(),
  boards: defaultBoards(),
  updatedAt: '',
});

/** 오늘 날짜 (YYYY-MM-DD) */
function todayISO(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 문자열 안전 변환 */
const asText = (value: unknown, fallback = ''): string =>
  typeof value === 'string' ? value : fallback;

/** 숫자 안전 변환 */
const asNumber = (value: unknown): number => {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** 12칸 숫자 배열 보정 */
const normalizeMonths = (value: unknown): number[] => {
  const arr = Array.isArray(value) ? value : [];
  return Array.from({ length: 12 }, (_, i) => asNumber(arr[i]));
};

/** 세부추진계획표 행 보정 */
const normalizePlanRow = (row: unknown): SiteSafetyPolicyPlanRow => {
  const raw = (row ?? {}) as Partial<SiteSafetyPolicyPlanRow> & {
    /* 구버전(점검방법·목표 7열) 필드 — 버리지 않고 새 열로 옮깁니다 */
    method?: unknown;
    target?: unknown;
  };
  const legacyMethod = asText(raw.method);
  const legacyTarget = asText(raw.target);
  const criteria = asText(raw.criteria) || legacyTarget;
  const evidence = asText(raw.evidence) || legacyMethod;
  const months = normalizeMonths(raw.months);
  const weight = asNumber(raw.weight);

  return {
    id: asText(raw.id) || generatePolicyRowId('pr'),
    plan: asText(raw.plan),
    owner: asText(raw.owner),
    cycle: asText(raw.cycle),
    weight,
    criteria,
    evidence,
    // 배점만 있고 월별 배점이 비어 있던 구버전 데이터는 전 월에 배점을 채웁니다.
    months: months.some(v => v > 0) || weight <= 0 ? months : new Array(12).fill(weight),
    // 구버전에는 행별 실적 점수가 없었으므로 0 으로 채웁니다.
    scores: normalizeMonths(raw.scores),
    note: asText(raw.note),
  };
};

/** 용지 설정 보정 (문서별로 누락된 값만 A4 로 채움) */
const normalizePaper = (paper: unknown): Record<PolicyDocKind, PolicyPaper> => {
  const raw = (paper ?? {}) as Partial<Record<PolicyDocKind, PolicyPaper>>;
  const pick = (value: unknown): PolicyPaper => (value === 'A3' ? 'A3' : 'A4');
  return { policy: pick(raw.policy), plan: pick(raw.plan), eval: pick(raw.eval) };
};

/** 작성 문서 내용 보정 */
const normalizeDocSnapshot = (content: unknown): SiteSafetyPolicyDocSnapshot => {
  const raw = (content ?? {}) as Partial<SiteSafetyPolicyDocSnapshot>;
  return {
    title: asText(raw.title),
    statement: asText(raw.statement),
    goal: asText(raw.goal),
    actionPlans: Array.isArray(raw.actionPlans)
      ? raw.actionPlans.filter((p): p is string => typeof p === 'string')
      : [],
    planRows: Array.isArray(raw.planRows) ? raw.planRows.map(normalizePlanRow) : [],
    evalTerm: asText(raw.evalTerm),
    evalNote: asText(raw.evalNote),
    /* 작성일이 없던 구버전 문서는 시행일을 작성일로 같이 씁니다. */
    writtenAt: asText(raw.writtenAt) || asText(raw.declaredAt),
    declaredAt: asText(raw.declaredAt),
    authorName: asText(raw.authorName),
    signerTitle: asText(raw.signerTitle),
    signerName: asText(raw.signerName),
    sealImageKey: asText(raw.sealImageKey) || undefined,
  };
};

/** 게시글 보정 — 직접 작성한 문서(kind: 'doc')와 올린 파일(kind: 'file')을 함께 보관 */
const normalizeBoardPost = (post: unknown): SiteSafetyPolicyBoardPost => {
  const raw = (post ?? {}) as Partial<SiteSafetyPolicyBoardPost>;
  const base: SiteSafetyPolicyBoardPost = {
    id: asText(raw.id) || generatePolicyRowId('bd'),
    kind: raw.kind === 'doc' ? 'doc' : 'file',
    title: asText(raw.title),
    fileName: asText(raw.fileName),
    storageKey: asText(raw.storageKey),
    size: asNumber(raw.size),
    author: asText(raw.author),
    createdAt: asText(raw.createdAt),
  };
  /* 수정한 적이 있는 게시글만 수정일시를 남깁니다. */
  if (asText(raw.updatedAt)) base.updatedAt = asText(raw.updatedAt);
  if (base.kind === 'doc' && raw.content) {
    base.content = normalizeDocSnapshot(raw.content);
  }
  return base;
};

/** 게시판 목록 보정 (문서별로 누락된 목록은 빈 배열) */
const normalizeBoards = (boards: unknown): Record<PolicyDocKind, SiteSafetyPolicyBoardPost[]> => {
  const raw = (boards ?? {}) as Partial<Record<PolicyDocKind, unknown>>;
  const pick = (value: unknown): SiteSafetyPolicyBoardPost[] =>
    Array.isArray(value) ? value.map(normalizeBoardPost) : [];
  return { policy: pick(raw.policy), plan: pick(raw.plan), eval: pick(raw.eval) };
};

/* ------------------------------------------------------------------ */
/* 조회 / 저장                                                          */
/* ------------------------------------------------------------------ */

const readAll = (): PolicyMap => {
  const raw = localStorage.getItem(POLICY_KEY);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as PolicyMap) : {};
  } catch {
    return {};
  }
};

const persist = (map: PolicyMap): void => {
  localStorage.setItem(POLICY_KEY, JSON.stringify(map));
};

/**
 * 저장된 데이터에 누락된 필드가 있어도 안전하도록 보정합니다.
 * (ask#21 까지 저장된 레코드에는 planRows / paper 가 없으므로 기본값으로 채웁니다.
 *  성과평가표의 예전 평면 월별 실적(planScores)은 항목(행) 정보가 없어
 *  그대로 살릴 수 없으므로, 새 구조에서는 행별 scores 로 다시 입력합니다.)
 */
const normalize = (
  policy: SiteSafetyPolicy,
  siteId: number,
  siteName: string,
): SiteSafetyPolicy => {
  const base = createEmptySafetyPolicy(siteId, siteName);
  const legacyPlans = Array.isArray(policy.actionPlans) ? policy.actionPlans : [];

  return {
    ...base,
    ...policy,
    siteId,
    siteName: policy.siteName || siteName,
    actionPlans: legacyPlans,
    planRows: Array.isArray(policy.planRows)
      ? policy.planRows.map(normalizePlanRow)
      : base.planRows,
    evalTerm: asText(policy.evalTerm),
    evalNote: asText(policy.evalNote),
    /* 작성일이 없던 구버전 문서는 시행일을 작성일로 같이 씁니다. */
    writtenAt: asText(policy.writtenAt) || asText(policy.declaredAt),
    paper: normalizePaper(policy.paper),
    boards: normalizeBoards(policy.boards),
  };
};

/** 경영방침 조회 (없으면 회사 서식 기본값 반환) */
export const getSafetyPolicy = (siteId: number, siteName: string): SiteSafetyPolicy => {
  const stored = readAll()[String(siteId)];
  if (!stored) return createEmptySafetyPolicy(siteId, siteName);
  return normalize(stored, siteId, siteName);
};

/** 경영방침 저장 */
export const saveSafetyPolicy = (policy: SiteSafetyPolicy): void => {
  const map = readAll();
  const isNew = !map[String(policy.siteId)];
  map[String(policy.siteId)] = { ...policy, updatedAt: new Date().toISOString() };
  persist(map);
  logAudit({
    action: isNew ? 'create' : 'update',
    area: '경영방침',
    summary: `${policy.siteName || `현장 ${policy.siteId}`} 경영방침 ${isNew ? '작성' : '수정'}`,
    siteId: policy.siteId,
    siteName: policy.siteName,
  });
};

/** 경영방침 삭제 (회사 서식 기본값으로 되돌림) */
export const deleteSafetyPolicy = (siteId: number): void => {
  const map = readAll();
  const target = map[String(siteId)];
  delete map[String(siteId)];
  persist(map);
  logAudit({
    action: 'delete',
    area: '경영방침',
    summary: `${target?.siteName || `현장 ${siteId}`} 경영방침 삭제`,
    siteId,
    siteName: target?.siteName,
  });
};

/* ------------------------------------------------------------------ */
/* 집계 (세부추진계획표)                                                */
/* ------------------------------------------------------------------ */

/** 월별 목표점수 (행별 월 배점 합계, 0 = 그 달 미실시) */
export const planMonthTargets = (rows: SiteSafetyPolicyPlanRow[]): number[] =>
  Array.from({ length: 12 }, (_, month) =>
    rows.reduce((sum, row) => sum + (row.months[month] ?? 0), 0),
  );

/** 연간 배점 합계 (행 배점 합) */
export const sumPlanWeight = (rows: SiteSafetyPolicyPlanRow[]): number =>
  rows.reduce((sum, row) => sum + row.weight, 0);

/** 월 환산점수 (100점 기준) — 목표가 0 이면 0 */
export const planMonthRate = (target: number, score: number): number => {
  if (target <= 0) return 0;
  return Math.round((score / target) * 1000) / 10;
};

/** 연간 환산점수 — 목표가 있는 달만 평균 */
export const planYearRate = (rows: SiteSafetyPolicyPlanRow[], scores: number[]): number => {
  const targets = planMonthTargets(rows);
  const rated = targets
    .map((target, index) => ({ target, score: scores[index] ?? 0 }))
    .filter(item => item.target > 0);
  if (rated.length === 0) return 0;
  const sum = rated.reduce((acc, item) => acc + (item.score / item.target) * 100, 0);
  return Math.round((sum / rated.length) * 10) / 10;
};

/* ------------------------------------------------------------------ */
/* 집계 (성과평가표)                                                    */
/*                                                                      */
/* 성과평가표는 세부추진계획표와 **같은 행(planRows)** 을 씁니다.        */
/* 항목이 따로 놀면 두 문서의 내용이 어긋나므로, 항목은 하나만 두고     */
/* 성과평가표는 각 행의 월별 취득점수(row.scores)만 더합니다.            */
/* ------------------------------------------------------------------ */

/** 월별 취득점수 합계 (행별 실적 점수의 합, 0 = 그 달 미실시) */
export const planMonthScores = (rows: SiteSafetyPolicyPlanRow[]): number[] =>
  Array.from({ length: 12 }, (_, month) =>
    rows.reduce((sum, row) => sum + (row.scores[month] ?? 0), 0),
  );

/** 한 행의 연간 취득점수 합계 (월별 실적 합) */
export const rowEarnedScore = (row: SiteSafetyPolicyPlanRow): number =>
  row.scores.reduce((sum, score) => sum + (score || 0), 0);

/** 한 행의 연간 목표점수 합계 (월별 배점 합) */
export const rowTargetScore = (row: SiteSafetyPolicyPlanRow): number =>
  row.months.reduce((sum, target) => sum + (target || 0), 0);

/** 목표 대비 실적 환산점수 (100점 기준) — 목표가 0 이면 0 */
export const scoreRate = (target: number, earned: number): number => {
  if (target <= 0) return 0;
  return Math.round((earned / target) * 1000) / 10;
};

/** 반올림 표기 (소수 한 자리, 정수면 정수로) */
export const roundScore = (value: number): number => Math.round(value * 10) / 10;

/* ------------------------------------------------------------------ */
/* 표시 도우미                                                          */
/* ------------------------------------------------------------------ */

const KOREAN_ORDINALS = [
  '첫째',
  '둘째',
  '셋째',
  '넷째',
  '다섯째',
  '여섯째',
  '일곱째',
  '여덟째',
  '아홉째',
  '열째',
];

/** 0 → 첫째, 1 → 둘째 … (10개를 넘으면 숫자로 표기) */
export const koreanOrdinal = (index: number): string =>
  KOREAN_ORDINALS[index] ?? `${index + 1}번째`;

/** 2026-11-21 → 2026년 11월 21일 (서식 하단 표기) */
export const formatPolicyDate = (iso?: string): string => {
  if (!iso) return '';
  const date = new Date(`${iso}T00:00:00`);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.getFullYear()}년 ${date.getMonth() + 1}월 ${date.getDate()}일`;
};

/** 내용이 채워졌는지 (출력 전 확인용) */
export const hasSafetyPolicyContent = (policy: SiteSafetyPolicy): boolean =>
  Boolean(policy.statement.trim() || policy.goal.trim() || policy.actionPlans.some(p => p.trim()));

/** 채워진 세부추진계획 개수 */
export const countActionPlans = (policy: SiteSafetyPolicy): number =>
  policy.actionPlans.filter(p => p.trim()).length;
