/**
 * 사고사례 경향분석 · 경영자검토 기반 유틸 (1단계 데이터 모델)
 *
 * 화면(목록·필터·집계·보고서)을 나중에 얹더라도 계산 규칙이 흔들리지 않도록
 * 분류 기본값과 재해율 산식을 한 곳에 모읍니다.
 *
 * ⚠️ 중요: 질병 사례는 게시판에 함께 보관되지만 집계 규칙이 다릅니다.
 *    - `location` 에 상병명이, `cause` 에 불인정 사유가 들어갑니다.
 *    - 사업재해조사표 제출 대상이 아니고, 심각도도 '질병' 고정입니다.
 *    따라서 사고 통계(심각도·장소·원인·재해율)를 낼 때는 반드시
 *    filterAccidents() 로 **업무상 사고만** 걸러야 합니다.
 */

import { AccidentCase, CauseCategory, ReviewStatus, VictimEmployerType } from '../types';
import { getCaseKind } from './diseaseOpinion';
import { parseYmd } from './accidentReport';

/* ------------------------------------------------------------------ */
/* 기본값 (기존 자료는 값이 없으므로 안전한 기본값으로 읽습니다)        */
/* ------------------------------------------------------------------ */

export const CAUSE_CATEGORIES: CauseCategory[] = ['인적', '물적', '환경적', '관리적', '미분류'];
export const VICTIM_EMPLOYERS: VictimEmployerType[] = ['직영', '협력사', '기타'];
export const REVIEW_STATUSES: ReviewStatus[] = ['미검토', '검토중', '승인', '조건부 승인', '반려'];

/** 원인 분류 (없으면 '미분류') */
export const getCauseCategory = (item: Pick<AccidentCase, 'causeCategory'>): CauseCategory => {
  const value = item.causeCategory;
  return value && CAUSE_CATEGORIES.includes(value) ? value : '미분류';
};

/** 검토 상태 (없으면 '미검토') */
export const getReviewStatus = (item: Pick<AccidentCase, 'reviewStatus'>): ReviewStatus => {
  const value = item.reviewStatus;
  return value && REVIEW_STATUSES.includes(value) ? value : '미검토';
};

/** 피해자 소속 (없으면 빈 값) */
export const getVictimEmployer = (
  item: Pick<AccidentCase, 'victimEmployer'>,
): VictimEmployerType | '' => {
  const value = item.victimEmployer;
  return value && VICTIM_EMPLOYERS.includes(value) ? value : '';
};

/** 검토가 끝나지 않은 사례 (미검토 · 검토중) */
export const isReviewPending = (item: Pick<AccidentCase, 'reviewStatus'>): boolean => {
  const status = getReviewStatus(item);
  return status === '미검토' || status === '검토중';
};

/** 대책 이행이 끝나지 않은 사례 (완료일 없음) */
export const isActionPending = (item: Pick<AccidentCase, 'actionDoneDate'>): boolean =>
  !item.actionDoneDate;

/* ------------------------------------------------------------------ */
/* 조회 · 필터                                                         */
/* ------------------------------------------------------------------ */

/** 임시저장본 제외 (게시판에 올라온 자료만) */
export const filterPublished = (cases: AccidentCase[]): AccidentCase[] =>
  cases.filter(item => !item.isDraft);

/** 업무상 사고만 (질병 제외) — 사고 통계의 기본 모집단 */
export const filterAccidents = (cases: AccidentCase[]): AccidentCase[] =>
  filterPublished(cases).filter(item => getCaseKind(item) === '사고');

/** 업무상 질병만 */
export const filterDiseases = (cases: AccidentCase[]): AccidentCase[] =>
  filterPublished(cases).filter(item => getCaseKind(item) === '질병');

/** 'yyyy-mm-dd...' → 'YYYY-MM' (연월 키) */
export const getYearMonth = (value?: string): string => {
  const ym = parseYmd(value);
  return ym ? `${ym.y}-${String(ym.m).padStart(2, '0')}` : '';
};

/** 'yyyy-mm-dd...' → 연도 (숫자) */
export const getYear = (value?: string): number | null => {
  const ym = parseYmd(value);
  return ym ? ym.y : null;
};

/** 기간 필터 (yyyy-mm-dd, 양끝 포함) */
export const filterByPeriod = (cases: AccidentCase[], from?: string, to?: string): AccidentCase[] =>
  cases.filter(item => {
    const key = (item.accidentDate || '').slice(0, 10);
    if (!key) return false;
    if (from && key < from) return false;
    if (to && key > to) return false;
    return true;
  });

/* ------------------------------------------------------------------ */
/* 집계                                                                */
/* ------------------------------------------------------------------ */

/** 항목별 건수 (많은 순) */
export const countBy = <T extends string>(
  cases: AccidentCase[],
  keyOf: (item: AccidentCase) => T,
): { key: T; count: number }[] => {
  const map = new Map<T, number>();
  cases.forEach(item => {
    const key = keyOf(item);
    map.set(key, (map.get(key) ?? 0) + 1);
  });
  return [...map.entries()]
    .map(([key, count]) => ({ key, count }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
};

/** 연월별 건수 (오래된 순) */
export const countByMonth = (cases: AccidentCase[]): { month: string; count: number }[] => {
  const rows = countBy(cases, item => getYearMonth(item.accidentDate));
  return rows
    .filter(row => row.key)
    .map(row => ({ month: row.key, count: row.count }))
    .sort((a, b) => a.month.localeCompare(b.month));
};

/** 연도별 건수 (오래된 순) */
export const countByYear = (cases: AccidentCase[]): { year: number; count: number }[] => {
  const map = new Map<number, number>();
  cases.forEach(item => {
    const year = getYear(item.accidentDate);
    if (year) map.set(year, (map.get(year) ?? 0) + 1);
  });
  return [...map.entries()]
    .map(([year, count]) => ({ year, count }))
    .sort((a, b) => a.year - b.year);
};

export interface AccidentSummary {
  /** 전체 건수 (사고 + 질병) */
  total: number;
  /** 업무상 사고 건수 */
  accidents: number;
  /** 업무상 질병 건수 */
  diseases: number;
  /** 심각도별 (사고만) */
  bySeverity: { key: string; count: number }[];
  /** 사고 유형별 (사고만) */
  byType: { key: string; count: number }[];
  /** 원인 분류별 (사고만) */
  byCause: { key: string; count: number }[];
  /** 소속별 (사고만) */
  byEmployer: { key: string; count: number }[];
  /** 현장별 */
  bySite: { key: string; count: number }[];
  /** 검토 상태별 (사고 + 질병) */
  byReview: { key: string; count: number }[];
  /** 검토 대기 건수 */
  reviewPending: number;
  /** 대책 이행 미완료 건수 (사고만) */
  actionPending: number;
  /** 총 근로손실일수 (사고만) */
  totalLostDays: number;
}

/**
 * 사고사례 요약.
 * 사고 통계와 질병 통계를 섞지 않도록 내부에서 모집단을 나눠 계산합니다.
 */
export const summarizeAccidents = (cases: AccidentCase[]): AccidentSummary => {
  const published = filterPublished(cases);
  const accidents = filterAccidents(cases);
  const diseases = filterDiseases(cases);

  return {
    total: published.length,
    accidents: accidents.length,
    diseases: diseases.length,
    bySeverity: countBy(accidents, item => item.severity),
    byType: countBy(accidents, item => item.accidentType),
    byCause: countBy(accidents, item => getCauseCategory(item)),
    byEmployer: countBy(accidents, item => getVictimEmployer(item) || '미입력'),
    bySite: countBy(published, item => item.siteName || '현장 미지정'),
    byReview: countBy(published, item => getReviewStatus(item)),
    reviewPending: published.filter(isReviewPending).length,
    actionPending: accidents.filter(isActionPending).length,
    totalLostDays: accidents.reduce((sum, item) => sum + (item.lostDays ?? 0), 0),
  };
};

/**
 * 반복 원인 Top N — 경향분석의 핵심 지표.
 * '미분류' 는 신규 입력 전 자료이므로 기본적으로 제외합니다.
 */
export const topCauses = (cases: AccidentCase[], limit = 5): { key: string; count: number }[] =>
  countBy(filterAccidents(cases), item => getCauseCategory(item))
    .filter(row => row.key !== '미분류')
    .slice(0, limit);

/* ------------------------------------------------------------------ */
/* 재해율 지표 (도수율 · 강도율)                                       */
/* ------------------------------------------------------------------ */

/** 재해율 계산에 필요한 모집단 정보 */
export interface RateBase {
  /** 연간 총 근로시간 (인원 × 근로일수 × 1일 근로시간) */
  totalWorkHours: number;
}

export interface RateResult {
  /** 도수율 = (재해건수 × 1,000,000) / 연 총 근로시간 */
  frequencyRate: number | null;
  /** 강도율 = (근로손실일수 × 1,000) / 연 총 근로시간 */
  severityRate: number | null;
  /** 계산에 사용한 건수 */
  caseCount: number;
  /** 계산에 사용한 손실일수 합 */
  lostDays: number;
  /** 근로시간이 없어 계산할 수 없는 경우 안내 */
  message: string;
}

/**
 * 도수율 · 강도율.
 *
 * 산업안전보건법 시행규칙의 정의를 따릅니다.
 *   도수율  = (재해 건수 × 1,000,000) ÷ 연간 총 근로시간
 *   강도율  = (근로손실일수 × 1,000) ÷ 연간 총 근로시간
 *
 * 연간 총 근로시간이 입력되지 않으면 계산하지 않고 안내 문구를 돌려줍니다.
 * (사고 건수만으로는 재해율을 낼 수 없으므로 0 으로 표시하지 않습니다)
 */
export const calcRates = (cases: AccidentCase[], base: RateBase): RateResult => {
  const accidents = filterAccidents(cases);
  const lostDays = accidents.reduce((sum, item) => sum + (item.lostDays ?? 0), 0);
  const hours = base.totalWorkHours;

  if (!hours || hours <= 0) {
    return {
      frequencyRate: null,
      severityRate: null,
      caseCount: accidents.length,
      lostDays,
      message: '연간 총 근로시간을 입력하면 도수율·강도율을 계산합니다.',
    };
  }

  return {
    frequencyRate: (accidents.length * 1_000_000) / hours,
    severityRate: (lostDays * 1_000) / hours,
    caseCount: accidents.length,
    lostDays,
    message: '',
  };
};

/** 재해율 표기 (소수 둘째 자리) */
export const formatRate = (value: number | null): string =>
  value == null ? '-' : value.toFixed(2);
