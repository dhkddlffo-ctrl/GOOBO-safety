import { Suggestion, WorkStopRequest, AccidentCase } from '../types';
import { Site } from '../types';
import {
  getQuarantinedKeys,
  readArray,
  salvageArray,
  writeArray,
  type ArrayReadResult,
} from './safeStorage';
import { logAudit } from './auditStorage';

// 로컬스토리지 키
const SUGGESTIONS_KEY = 'gubo_suggestions';
const WORK_STOPS_KEY = 'gubo_work_stops';
const SITES_KEY = 'gubo_sites';
const ACCIDENT_CASES_KEY = 'gubo_accident_cases';

/*
 * ⚠️ 읽기는 반드시 readArray 로 합니다.
 *    저장값이 깨졌을 때 JSON.parse 예외로 화면이 하얗게 되고,
 *    그 상태에서 저장이 한 번 일어나면 원본이 빈 배열로 덮여 자료가 사라집니다.
 *    readArray 는 예외 없이 빈 배열을 주고, 깨진 원본은 격리 키로 옮겨 보관합니다.
 */

// 건의사항 관련 함수
export const getSuggestions = (): Suggestion[] => readArray<Suggestion>(SUGGESTIONS_KEY).items;

export const saveSuggestion = (suggestion: Suggestion): void => {
  writeArray(SUGGESTIONS_KEY, [suggestion, ...getSuggestions()]);
  logAudit({
    action: 'create',
    area: '건의사항',
    summary: `건의 접수 — ${suggestion.siteName || `현장 ${suggestion.siteId}`} / ${suggestion.title || suggestion.category}`,
    siteId: suggestion.siteId,
    siteName: suggestion.siteName,
  });
};

export const updateSuggestion = (id: string, updates: Partial<Suggestion>): void => {
  const suggestions = getSuggestions();
  const index = suggestions.findIndex(s => s.id === id);
  if (index !== -1) {
    suggestions[index] = { ...suggestions[index], ...updates };
    writeArray(SUGGESTIONS_KEY, suggestions);
    const saved = suggestions[index];
    logAudit({
      action: 'update',
      area: '건의사항',
      summary: `건의 처리 수정 — ${saved.siteName || `현장 ${saved.siteId}`} / ${saved.title || saved.category} (${saved.status})`,
      siteId: saved.siteId,
      siteName: saved.siteName,
    });
  }
};

export const deleteSuggestion = (id: string): void => {
  const target = getSuggestions().find(s => s.id === id);
  writeArray(
    SUGGESTIONS_KEY,
    getSuggestions().filter(s => s.id !== id),
  );
  logAudit({
    action: 'delete',
    area: '건의사항',
    summary: `건의 삭제 — ${target?.siteName || `현장 ${target?.siteId ?? '-'}`} / ${target?.title || id}`,
    siteId: target?.siteId,
    siteName: target?.siteName,
  });
};

// 작업중지권 관련 함수
export const getWorkStops = (): WorkStopRequest[] =>
  readArray<WorkStopRequest>(WORK_STOPS_KEY).items;

export const saveWorkStop = (workStop: WorkStopRequest): void => {
  writeArray(WORK_STOPS_KEY, [workStop, ...getWorkStops()]);
  logAudit({
    action: 'create',
    area: '작업중지',
    summary: `작업중지 요청 — ${workStop.siteName || `현장 ${workStop.siteId}`} / ${workStop.dangerType}${workStop.location ? ` (${workStop.location})` : ''}`,
    siteId: workStop.siteId,
    siteName: workStop.siteName,
  });
};

export const updateWorkStop = (id: string, updates: Partial<WorkStopRequest>): void => {
  const workStops = getWorkStops();
  const index = workStops.findIndex(w => w.id === id);
  if (index !== -1) {
    workStops[index] = { ...workStops[index], ...updates };
    writeArray(WORK_STOPS_KEY, workStops);
    const saved = workStops[index];
    logAudit({
      action: 'update',
      area: '작업중지',
      summary: `작업중지 처리 — ${saved.siteName || `현장 ${saved.siteId}`} / ${saved.status}`,
      siteId: saved.siteId,
      siteName: saved.siteName,
    });
  }
};

export const deleteWorkStop = (id: string): void => {
  const target = getWorkStops().find(w => w.id === id);
  writeArray(
    WORK_STOPS_KEY,
    getWorkStops().filter(w => w.id !== id),
  );
  logAudit({
    action: 'delete',
    area: '작업중지',
    summary: `작업중지 요청 삭제 — ${target?.siteName || `현장 ${target?.siteId ?? '-'}`}`,
    siteId: target?.siteId,
    siteName: target?.siteName,
  });
};

// ID 생성 함수
export const generateId = (): string => {
  return `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
};

// 날짜 포맷 함수
export const formatDate = (dateString: string): string => {
  const date = new Date(dateString);
  return date.toLocaleString('ko-KR', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
};

// 전체 데이터 삭제 함수
export const clearAllSuggestions = (): void => {
  localStorage.removeItem(SUGGESTIONS_KEY);
};

export const clearAllWorkStops = (): void => {
  localStorage.removeItem(WORK_STOPS_KEY);
};

export const clearAllData = (): void => {
  clearAllSuggestions();
  clearAllWorkStops();
};

// 현장 관리 함수
/**
 * 기본 현장 데이터 (저장값이 없거나 깨졌을 때 쓰는 안전한 시드)
 *
 * **운영 실제 목록과 일치시킨 값입니다 — 활성 13곳 + 준공 3곳 = 16곳.**
 * ID 는 한 번 정해지면 바뀌지 않습니다. 서버 이전(D1 `sites.id`)도 이 값을 그대로 씁니다.
 *
 * ⚠️ 4·16번, 6·14번은 **같은 현장을 공종별로 나눈 것**이 의도된 구성입니다.
 *    (4=기계설비, 16=소방설비 / 6=기계, 14=소방)
 *    이름이 비슷하다고 합치면 현장별 서류·안전인력이 뒤섞입니다. 합치지 마세요.
 *
 * 이 목록은 `siteMigration.ts` 의 일회성 마이그레이션이 **표준 목록**으로도 씁니다.
 * (기존 PC 에 빠진 현장을 채워 넣을 때 기준)
 */
export const DEFAULT_SITES: Site[] = [
  {
    id: 3,
    name: '장위6구역 주택재개발 정비사업파트 신축공사',
    location: '서울시 성북구',
    status: 'active',
  },
  {
    id: 4,
    name: '용인 은화삼지구 A1BL 공동주택 신축공사(기계설비)',
    location: '용인시',
    status: 'active',
  },
  { id: 5, name: '학익3구역 주택재개발정비사업', location: '인천시', status: 'active' },
  { id: 6, name: '송도 역세권 2블럭 신축공사(기계)', location: '인천시 연수구', status: 'active' },
  { id: 7, name: '양주역세권5 공동주택 신축공사', location: '양주시', status: 'active' },
  { id: 8, name: '성수장미아파트', location: '서울시 성동구', status: 'active' },
  { id: 9, name: '부천대장 A5 6BL공공주택', location: '부천시', status: 'active' },
  { id: 10, name: '수표구역 도시정비형 재개발사업', location: '서울시', status: 'active' },
  { id: 11, name: '청라 국제업무단지', location: '청라', status: 'active' },
  { id: 12, name: '하남교산 A-2BL', location: '하남시', status: 'active' },
  { id: 14, name: '송도 역세권 2블럭 신축공사(소방)', location: '송도', status: 'active' },
  { id: 15, name: '킨텍스 제3전시장 건립공사(3공구)', location: '일산', status: 'active' },
  {
    id: 16,
    name: '용인 은화삼지구 A1BL 공동주택 신축공사(소방설비)',
    location: '용인시',
    status: 'active',
  },
];

/** 기본 준공 현장 (저장값이 없을 때 심는 시드) — 실제 3곳 */
export const DEFAULT_COMPLETED_SITES: Site[] = [
  {
    id: 13,
    name: '포승 지식산업센터 현장',
    location: '포승',
    status: 'completed',
    completedAt: '2026-12-10T08:36:35.378Z',
  },
  {
    id: 2,
    name: '운정3지구A-8BL민간임대주택신축공사',
    location: '파주시',
    status: 'completed',
    completedAt: '2026-10-19T05:03:15.697Z',
  },
  {
    id: 1,
    name: '용인시 에코타운 조성 민자사업 현장',
    location: '용인시',
    status: 'completed',
    completedAt: '2026-10-19T05:03:03.548Z',
  },
];

/**
 * 기본 시드를 심습니다.
 *
 * 준공 현장은 관리자 화면에서만 읽히므로, 그 화면을 열기 전까지 시드가 비어 있습니다.
 * 그러면 새 브라우저에서 "16곳" 이 아니라 "13곳" 으로 보입니다.
 * 그래서 활성 목록을 읽는 이 시점에 준공 목록도 함께 심습니다.
 */
const seedIfEmpty = (): void => {
  if (localStorage.getItem(SITES_KEY) === null) {
    writeArray(SITES_KEY, DEFAULT_SITES);
  }
  if (localStorage.getItem(COMPLETED_SITES_KEY) === null) {
    writeArray(COMPLETED_SITES_KEY, DEFAULT_COMPLETED_SITES);
  }
};

export const getSites = (): Site[] => {
  const result = readArray<Site>(SITES_KEY);
  /* 저장값이 아예 없으면 기본 현장을 심어 둡니다. */
  if (!result.corrupted && localStorage.getItem(SITES_KEY) === null) {
    seedIfEmpty();
    return DEFAULT_SITES;
  }
  /*
   * ⚠️ 저장값이 깨진 경우 빈 목록을 돌려주면 현장 선택 자체가 불가능해집니다.
   *    원본은 readArray 가 격리 보관했으므로, 화면은 기본 현장으로 계속 쓸 수 있게 합니다.
   *    (깨진 원본을 덮어쓰지 않도록 여기서는 저장하지 않습니다)
   */
  if (result.corrupted) return DEFAULT_SITES;
  /* 활성 목록이 이미 있어도 준공 목록이 비어 있으면 심습니다. */
  if (localStorage.getItem(COMPLETED_SITES_KEY) === null) {
    writeArray(COMPLETED_SITES_KEY, DEFAULT_COMPLETED_SITES);
  }
  return result.items;
};

export const saveSites = (sites: Site[]): void => {
  writeArray(SITES_KEY, sites);
};

export const addSite = (site: Site): void => {
  const sites = getSites();
  sites.push(site);
  saveSites(sites);
  logAudit({
    action: 'create',
    area: '현장',
    summary: `현장 등록 — ${site.name}`,
    siteId: site.id,
    siteName: site.name,
  });
};

export const updateSite = (id: number, updates: Partial<Site>): void => {
  const sites = getSites();
  const index = sites.findIndex(s => s.id === id);
  if (index !== -1) {
    sites[index] = { ...sites[index], ...updates };
    saveSites(sites);
    logAudit({
      action: 'update',
      area: '현장',
      summary: `현장 정보 수정 — ${sites[index].name}`,
      siteId: id,
      siteName: sites[index].name,
    });
  }
};

export const deleteSite = (id: number): void => {
  const sites = getSites();
  const target = sites.find(s => s.id === id);
  const filtered = sites.filter(s => s.id !== id);
  saveSites(filtered);
  logAudit({
    action: 'delete',
    area: '현장',
    summary: `현장 삭제 — ${target?.name ?? `현장 ${id}`}`,
    siteId: id,
    siteName: target?.name,
  });
};

export const generateSiteId = (): number => {
  const sites = getSites();
  if (sites.length === 0) return 1;
  return Math.max(...sites.map(s => s.id)) + 1;
};

// 준공 현장 관리
const COMPLETED_SITES_KEY = 'gubo_completed_sites';

export const getCompletedSites = (): Site[] => {
  const result = readArray<Site>(COMPLETED_SITES_KEY);
  /* 저장값이 아예 없으면 기본 준공 현장을 심어 둡니다. (getSites 와 같은 규칙) */
  if (!result.corrupted && localStorage.getItem(COMPLETED_SITES_KEY) === null) {
    writeArray(COMPLETED_SITES_KEY, DEFAULT_COMPLETED_SITES);
    return DEFAULT_COMPLETED_SITES;
  }
  /* 깨진 경우에도 현장 상세 화면이 비지 않도록 기본값을 돌려줍니다(저장은 하지 않음). */
  if (result.corrupted) return DEFAULT_COMPLETED_SITES;
  return result.items;
};

export const saveCompletedSites = (sites: Site[]): void => {
  writeArray(COMPLETED_SITES_KEY, sites);
};

export const moveSiteToCompleted = (id: number): void => {
  const sites = getSites();
  const siteIndex = sites.findIndex(s => s.id === id);

  if (siteIndex !== -1) {
    const site = sites[siteIndex];
    const completedSite: Site = {
      ...site,
      status: 'completed',
      completedAt: new Date().toISOString(),
    };

    // 완료 현장에 추가
    const completedSites = getCompletedSites();
    completedSites.unshift(completedSite);
    saveCompletedSites(completedSites);

    // 현재 현장에서 제거
    sites.splice(siteIndex, 1);
    saveSites(sites);
  }
};

export const restoreSiteFromCompleted = (id: number): void => {
  const completedSites = getCompletedSites();
  const siteIndex = completedSites.findIndex(s => s.id === id);

  if (siteIndex !== -1) {
    const site = completedSites[siteIndex];
    const restoredSite: Site = {
      ...site,
      status: 'active',
      completedAt: undefined,
    };

    // 현재 현장에 추가
    const sites = getSites();
    sites.push(restoredSite);
    saveSites(sites);

    // 완료 현장에서 제거
    completedSites.splice(siteIndex, 1);
    saveCompletedSites(completedSites);
  }
};

export const deleteCompletedSite = (id: number): void => {
  const completedSites = getCompletedSites();
  const filtered = completedSites.filter(s => s.id !== id);
  saveCompletedSites(filtered);
};

// 사고사례 관리 함수
export const getAccidentCases = (): AccidentCase[] =>
  readArray<AccidentCase>(ACCIDENT_CASES_KEY).items;

/**
 * 사고사례 저장값 상태 (깨짐 여부 · 격리 보관된 원본)
 * 화면에서 "자료를 읽지 못했습니다 + 복구" 안내를 띄울 때 씁니다.
 */
export const getAccidentCasesStatus = (): ArrayReadResult<AccidentCase> =>
  readArray<AccidentCase>(ACCIDENT_CASES_KEY);

/** 깨진 원본이 보관되어 있는 키 목록 */
export const getAccidentCasesQuarantineKeys = (): string[] =>
  getQuarantinedKeys(ACCIDENT_CASES_KEY);

/**
 * 깨진 원본에서 살릴 수 있는 사고사례만 건져 냅니다. (저장은 하지 않습니다)
 * 복구 화면에서 몇 건이 살아나는지 미리 보여 주기 위한 함수입니다.
 */
export const salvageAccidentCases = (): AccidentCase[] => {
  const best: AccidentCase[] = [];
  getAccidentCasesQuarantineKeys().forEach(key => {
    const raw = localStorage.getItem(key);
    if (!raw) return;
    const items = salvageArray(raw).filter(
      (item): item is AccidentCase =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as { id?: unknown }).id === 'string' &&
        typeof (item as { accidentDate?: unknown }).accidentDate === 'string',
    );
    if (items.length > best.length) best.splice(0, best.length, ...items);
  });
  return best;
};

/**
 * 깨진 원본을 복구해 사고사례 목록에 다시 넣습니다.
 * 이미 있는 id 는 건너뜁니다. (여러 번 눌러도 중복되지 않음)
 *
 * @returns 새로 되살린 건수
 */
export const restoreAccidentCasesFromQuarantine = (): number => {
  const salvaged = salvageAccidentCases();
  if (salvaged.length === 0) return 0;

  const current = getAccidentCases();
  const seen = new Set(current.map(item => item.id));
  const additions = salvaged.filter(item => !seen.has(item.id));
  if (additions.length === 0) return 0;

  writeArray(ACCIDENT_CASES_KEY, [...additions, ...current]);
  return additions.length;
};

export const saveAccidentCase = (accidentCase: AccidentCase): void => {
  const status = getAccidentCasesStatus();

  /*
   * 저장값이 깨져 있고 원본조차 보관하지 못한 경우(=저장 공간 부족)에는 덮어쓰지 않습니다.
   * 그대로 쓰면 복구할 수 있는 마지막 원본이 사라지기 때문입니다.
   */
  if (status.corrupted && !status.quarantineKey) {
    throw new Error(
      '저장된 사고사례를 읽지 못했고 원본을 보관할 공간도 부족합니다. ' +
        '브라우저 저장 공간을 확보한 뒤 다시 시도해 주세요.',
    );
  }

  writeArray(ACCIDENT_CASES_KEY, [accidentCase, ...status.items]);
};

export const updateAccidentCase = (id: string, updates: Partial<AccidentCase>): void => {
  const cases = getAccidentCases();
  const index = cases.findIndex(c => c.id === id);
  if (index !== -1) {
    cases[index] = { ...cases[index], ...updates };
    writeArray(ACCIDENT_CASES_KEY, cases);
  }
};

export const deleteAccidentCase = (id: string): void => {
  writeArray(
    ACCIDENT_CASES_KEY,
    getAccidentCases().filter(c => c.id !== id),
  );
};

export const clearAllAccidentCases = (): void => {
  localStorage.removeItem(ACCIDENT_CASES_KEY);
};

/* ------------------------------------------------------------------ */
/* 사고사례 임시저장 (게시판에 올리기 전 작성 중인 글)                    */
/* ------------------------------------------------------------------ */

const ACCIDENT_DRAFTS_KEY = 'gubo_accident_drafts';

/** 임시저장본 목록 */
export const getAccidentDrafts = (): AccidentCase[] =>
  readArray<AccidentCase>(ACCIDENT_DRAFTS_KEY).items;

/** 특정 현장의 임시저장본 (siteId 미지정 시 전체) */
export const getAccidentDraftsForSite = (siteId?: number): AccidentCase[] => {
  const drafts = getAccidentDrafts().sort((a, b) =>
    (b.draftUpdatedAt || '').localeCompare(a.draftUpdatedAt || ''),
  );
  if (siteId === undefined) return drafts;
  return drafts.filter(d => d.siteId === siteId);
};

/** 임시저장 — 같은 id 가 있으면 덮어씁니다. */
export const saveAccidentDraft = (draft: AccidentCase): void => {
  const drafts = getAccidentDrafts();
  const index = drafts.findIndex(d => d.id === draft.id);
  const next = { ...draft, isDraft: true, draftUpdatedAt: new Date().toISOString() };
  if (index === -1) drafts.unshift(next);
  else drafts[index] = next;
  writeArray(ACCIDENT_DRAFTS_KEY, drafts);
};

export const getAccidentDraft = (id: string): AccidentCase | undefined =>
  getAccidentDrafts().find(d => d.id === id);

/** 임시저장본 삭제 (게시글로 등록하면 호출) */
export const deleteAccidentDraft = (id: string): void => {
  writeArray(
    ACCIDENT_DRAFTS_KEY,
    getAccidentDrafts().filter(d => d.id !== id),
  );
};

export const clearAllAccidentDrafts = (): void => {
  localStorage.removeItem(ACCIDENT_DRAFTS_KEY);
};
