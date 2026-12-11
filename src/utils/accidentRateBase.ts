/**
 * 재해율 산출 기준 — 연도별 연간 총 근로시간
 *
 * 도수율·강도율은 분모(연간 총 근로시간)가 있어야 계산됩니다.
 * 현장별 인원 × 근로일수 × 1일 근로시간으로 구한 값을 **연도별로** 저장해 두고
 * 경향분석 화면에서 다시 쓰도록 합니다.
 *
 * ⚠️ 값이 없으면 재해율을 0 으로 표시하지 않고 '미입력'으로 안내합니다.
 *    (0 은 '재해 없음'이 아니라 '계산 불가'와 구분되어야 합니다)
 */

const WORK_HOURS_KEY = 'gubo_accident_work_hours';

/** { '2026': 480000, '2025': 390000 } */
export type WorkHoursMap = Record<string, number>;

/** 저장된 연도별 근로시간 (형식이 깨진 값은 버립니다) */
export const getWorkHoursMap = (): WorkHoursMap => {
  try {
    const raw = localStorage.getItem(WORK_HOURS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};

    const result: WorkHoursMap = {};
    Object.entries(parsed as Record<string, unknown>).forEach(([year, value]) => {
      const hours = typeof value === 'number' ? value : Number(value);
      if (/^\d{4}$/.test(year) && Number.isFinite(hours) && hours > 0) {
        result[year] = hours;
      }
    });
    return result;
  } catch {
    return {};
  }
};

/** 한 해의 근로시간 (없으면 0) */
export const getWorkHours = (year: string | number): number => getWorkHoursMap()[String(year)] ?? 0;

/**
 * 한 해의 근로시간을 저장합니다.
 * 0 이하(빈 값)를 넣으면 그 해의 값을 지웁니다.
 */
export const setWorkHours = (year: string | number, hours: number): void => {
  const key = String(year);
  if (!/^\d{4}$/.test(key)) return;

  const map = getWorkHoursMap();
  if (!Number.isFinite(hours) || hours <= 0) {
    delete map[key];
  } else {
    map[key] = Math.round(hours);
  }
  localStorage.setItem(WORK_HOURS_KEY, JSON.stringify(map));
};

/**
 * '인원 × 근로일수 × 1일 근로시간' 로 연간 총 근로시간을 계산합니다.
 * 비어 있는 값은 0 으로 보고 계산합니다.
 */
export const calcWorkHours = (workers: number, days: number, hoursPerDay: number): number => {
  const w = Number.isFinite(workers) && workers > 0 ? workers : 0;
  const d = Number.isFinite(days) && days > 0 ? days : 0;
  const h = Number.isFinite(hoursPerDay) && hoursPerDay > 0 ? hoursPerDay : 0;
  return Math.round(w * d * h);
};

/** 로컬스토리지 키 (백업 대상 등록용으로 노출) */
export const ACCIDENT_WORK_HOURS_KEY = WORK_HOURS_KEY;
