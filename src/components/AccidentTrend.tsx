import React, { useMemo, useState } from 'react';
import { AccidentCase } from '../types';
import {
  CAUSE_CATEGORIES,
  countBy,
  countByMonth,
  filterAccidents,
  filterByPeriod,
  filterDiseases,
  filterPublished,
  getCauseCategory,
  getReviewStatus,
  getVictimEmployer,
  getYear,
  isActionPending,
  isReviewPending,
  REVIEW_STATUSES,
  topCauses,
} from '../utils/accidentMetrics';
import './AccidentTrend.css';

interface AccidentTrendProps {
  /** 전체 사고사례 */
  cases: AccidentCase[];
  /** 경영자검토 보고서(A4) 열기 */
  onPrintReport: (filtered: AccidentCase[], periodLabel: string) => void;
}

/** 가로 막대 한 줄 */
const BarRow: React.FC<{
  label: string;
  count: number;
  max: number;
  tone?: string;
  suffix?: string;
}> = ({ label, count, max, tone = 'blue', suffix = '건' }) => {
  const width = max > 0 ? Math.max((count / max) * 100, count > 0 ? 6 : 0) : 0;
  return (
    <div className="atr-bar-row">
      <span className="atr-bar-label">{label}</span>
      <span className="atr-bar-track">
        <span className={`atr-bar-fill is-${tone}`} style={{ width: `${width}%` }} />
      </span>
      <span className="atr-bar-value">
        {count}
        {suffix}
      </span>
    </div>
  );
};

/** 값이 비어 있을 때 보여 줄 안내 */
const EmptyNote: React.FC<{ text: string }> = ({ text }) => (
  <p className="atr-empty-note">{text}</p>
);

/**
 * 사고 경향분석
 *
 * 통합 목록이 '한 건씩' 보는 화면이라면, 이 화면은 **기간 전체의 흐름**을 봅니다.
 * 월별 추이 · 심각도 · 원인(4M1E) · 유형 · 현장 · 소속을 집계합니다.
 *
 * ⚠️ 모든 사고 통계는 filterAccidents() 를 거칩니다.
 *    질병 사례는 상병명이 location 에, 불인정 사유가 cause 에 들어 있어
 *    그대로 집계하면 사고 통계가 왜곡됩니다.
 */
const AccidentTrend: React.FC<AccidentTrendProps> = ({ cases, onPrintReport }) => {
  /** 기간 — 연도 선택 ('' 이면 전체) */
  const [year, setYear] = useState('');

  const published = useMemo(() => filterPublished(cases), [cases]);

  /** 자료에 실제로 있는 연도 (최신순) */
  const years = useMemo(() => {
    const set = new Set<number>();
    published.forEach(item => {
      const y = getYear(item.accidentDate);
      if (y) set.add(y);
    });
    return [...set].sort((a, b) => b - a);
  }, [published]);

  /** 선택한 연도의 범위 */
  const range = useMemo(() => {
    if (!year) return { from: undefined, to: undefined, label: '전체 기간' };
    return { from: `${year}-01-01`, to: `${year}-12-31`, label: `${year}년` };
  }, [year]);

  const inPeriod = useMemo(
    () => filterByPeriod(published, range.from, range.to),
    [published, range.from, range.to],
  );
  const accidents = useMemo(() => filterAccidents(inPeriod), [inPeriod]);
  const diseases = useMemo(() => filterDiseases(inPeriod), [inPeriod]);

  /* ---------------- 집계 ---------------- */
  const byMonth = useMemo(() => countByMonth(accidents), [accidents]);
  const bySeverity = useMemo(
    () =>
      countBy(accidents, item => item.severity).filter(row =>
        ['사망', '중상', '경상', '무재해'].includes(row.key),
      ),
    [accidents],
  );
  const byCause = useMemo(() => {
    const rows = countBy(accidents, item => getCauseCategory(item));
    /* 4M1E 순서 고정 — 값이 0 이어도 자리를 지켜 비교가 쉽도록 */
    return CAUSE_CATEGORIES.map(category => ({
      key: category,
      count: rows.find(row => row.key === category)?.count ?? 0,
    }));
  }, [accidents]);
  const byType = useMemo(() => countBy(accidents, item => item.accidentType), [accidents]);
  const bySite = useMemo(
    () => countBy(accidents, item => item.siteName || '현장 미지정'),
    [accidents],
  );
  const byEmployer = useMemo(
    () => countBy(accidents, item => getVictimEmployer(item) || '미입력'),
    [accidents],
  );
  const causes = useMemo(() => topCauses(inPeriod, 5), [inPeriod]);
  const byReview = useMemo(() => {
    const rows = countBy(inPeriod, item => getReviewStatus(item));
    return REVIEW_STATUSES.map(status => ({
      key: status,
      count: rows.find(row => row.key === status)?.count ?? 0,
    }));
  }, [inPeriod]);

  const reviewPending = inPeriod.filter(isReviewPending).length;
  const actionPending = accidents.filter(isActionPending).length;

  const maxMonth = Math.max(...byMonth.map(row => row.count), 0);
  const maxSeverity = Math.max(...bySeverity.map(row => row.count), 0);
  const maxCause = Math.max(...byCause.map(row => row.count), 0);
  const maxType = Math.max(...byType.map(row => row.count), 0);
  const maxSite = Math.max(...bySite.map(row => row.count), 0);
  const maxEmployer = Math.max(...byEmployer.map(row => row.count), 0);

  return (
    <div className="atr">
      {/* ---------- 기간 · 보고서 ---------- */}
      <div className="atr-head">
        <div className="atr-head-left">
          <label htmlFor="atr-year">기간</label>
          <select id="atr-year" value={year} onChange={e => setYear(e.target.value)}>
            <option value="">전체 기간</option>
            {years.map(y => (
              <option key={y} value={String(y)}>
                {y}년
              </option>
            ))}
          </select>
          <span className="atr-period">{range.label}</span>
        </div>
        <button
          type="button"
          className="btn btn-sm btn-primary atr-btn-report"
          onClick={() => onPrintReport(inPeriod, range.label)}
          title="이 기간의 경영자검토 보고서(A4)를 열어 인쇄합니다."
        >
          🖨️ 경영자검토 보고서
        </button>
      </div>

      {/* ---------- 핵심 지표 ---------- */}
      <div className="atr-kpi">
        <div className="atr-kpi-item">
          <span className="atr-kpi-label">업무상 사고</span>
          <span className="atr-kpi-value">{accidents.length}</span>
          <span className="atr-kpi-sub">건</span>
        </div>
        <div className="atr-kpi-item is-disease">
          <span className="atr-kpi-label">업무상 질병</span>
          <span className="atr-kpi-value">{diseases.length}</span>
          <span className="atr-kpi-sub">건</span>
        </div>
        <div className="atr-kpi-item is-alert">
          <span className="atr-kpi-label">검토 대기</span>
          <span className="atr-kpi-value">{reviewPending}</span>
          <span className="atr-kpi-sub">건</span>
        </div>
        <div className="atr-kpi-item is-warn">
          <span className="atr-kpi-label">대책 이행 전</span>
          <span className="atr-kpi-value">{actionPending}</span>
          <span className="atr-kpi-sub">건</span>
        </div>
      </div>

      {/* ---------- 월별 추이 ---------- */}
      <section className="atr-card">
        <div className="atr-card-head">
          <h3 className="atr-card-title">📈 월별 발생 추이</h3>
          <span className="atr-card-sub">업무상 사고만 집계 · 오래된 순</span>
        </div>
        {byMonth.length === 0 ? (
          <EmptyNote text="이 기간에 등록된 업무상 사고가 없습니다." />
        ) : (
          <div className="atr-months">
            {byMonth.map(row => {
              const height = maxMonth > 0 ? Math.max((row.count / maxMonth) * 100, 4) : 0;
              return (
                <div key={row.month} className="atr-month">
                  <span className="atr-month-count">{row.count}</span>
                  <span className="atr-month-bar" style={{ height: `${height}%` }} />
                  <span className="atr-month-label">{row.month.slice(5)}월</span>
                  <span className="atr-month-year">{row.month.slice(0, 4)}</span>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ---------- 심각도 · 원인 ---------- */}
      <div className="atr-grid-2">
        <section className="atr-card">
          <div className="atr-card-head">
            <h3 className="atr-card-title">🚨 심각도 분포</h3>
          </div>
          {bySeverity.length === 0 ? (
            <EmptyNote text="집계할 사고가 없습니다." />
          ) : (
            <div className="atr-bars">
              {bySeverity.map(row => (
                <BarRow
                  key={row.key}
                  label={row.key}
                  count={row.count}
                  max={maxSeverity}
                  tone={
                    row.key === '사망'
                      ? 'death'
                      : row.key === '중상'
                        ? 'heavy'
                        : row.key === '경상'
                          ? 'light'
                          : 'none'
                  }
                />
              ))}
            </div>
          )}
        </section>

        <section className="atr-card">
          <div className="atr-card-head">
            <h3 className="atr-card-title">🧩 원인 분류 (4M1E)</h3>
            <span className="atr-card-sub">인적 · 물적 · 환경적 · 관리적</span>
          </div>
          <div className="atr-bars">
            {byCause.map(row => (
              <BarRow
                key={row.key}
                label={row.key}
                count={row.count}
                max={maxCause}
                tone={
                  row.key === '인적'
                    ? 'death'
                    : row.key === '물적'
                      ? 'heavy'
                      : row.key === '환경적'
                        ? 'blue'
                        : row.key === '관리적'
                          ? 'violet'
                          : 'none'
                }
              />
            ))}
          </div>
        </section>
      </div>

      {/* ---------- 반복 원인 ---------- */}
      <section className="atr-card">
        <div className="atr-card-head">
          <h3 className="atr-card-title">🔁 반복 원인 Top 5</h3>
          <span className="atr-card-sub">경영자검토에서 우선 개선할 항목</span>
        </div>
        {causes.length === 0 ? (
          <EmptyNote text="원인 분류가 입력된 사고가 아직 없습니다. 통합 목록의 [검토]에서 원인을 분류해 주세요." />
        ) : (
          <ol className="atr-cause-list">
            {causes.map((row, idx) => (
              <li key={row.key}>
                <span className={`atr-cause-rank is-${idx < 3 ? 'top' : 'normal'}`}>{idx + 1}</span>
                <span className="atr-cause-name">{row.key}</span>
                <span className="atr-cause-count">{row.count}건</span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* ---------- 유형 · 소속 ---------- */}
      <div className="atr-grid-2">
        <section className="atr-card">
          <div className="atr-card-head">
            <h3 className="atr-card-title">🏷️ 사고 유형별</h3>
          </div>
          {byType.length === 0 ? (
            <EmptyNote text="집계할 사고가 없습니다." />
          ) : (
            <div className="atr-bars">
              {byType.map(row => (
                <BarRow key={row.key} label={row.key} count={row.count} max={maxType} tone="blue" />
              ))}
            </div>
          )}
        </section>

        <section className="atr-card">
          <div className="atr-card-head">
            <h3 className="atr-card-title">👷 피해자 소속별</h3>
          </div>
          {byEmployer.length === 0 ? (
            <EmptyNote text="집계할 사고가 없습니다." />
          ) : (
            <div className="atr-bars">
              {byEmployer.map(row => (
                <BarRow
                  key={row.key}
                  label={row.key}
                  count={row.count}
                  max={maxEmployer}
                  tone={row.key === '협력사' ? 'heavy' : row.key === '직영' ? 'blue' : 'none'}
                />
              ))}
            </div>
          )}
        </section>
      </div>

      {/* ---------- 현장별 ---------- */}
      <section className="atr-card">
        <div className="atr-card-head">
          <h3 className="atr-card-title">🏗️ 현장별 발생</h3>
        </div>
        {bySite.length === 0 ? (
          <EmptyNote text="집계할 사고가 없습니다." />
        ) : (
          <div className="atr-bars">
            {bySite.map(row => (
              <BarRow key={row.key} label={row.key} count={row.count} max={maxSite} tone="blue" />
            ))}
          </div>
        )}
      </section>

      {/* ---------- 검토 현황 ---------- */}
      <section className="atr-card">
        <div className="atr-card-head">
          <h3 className="atr-card-title">🔍 경영자 검토 현황</h3>
          <span className="atr-card-sub">사고 + 질병</span>
        </div>
        <div className="atr-review-chips">
          {byReview.map(row => (
            <span
              key={row.key}
              className={`atr-review-chip is-${row.key === '승인' ? 'approved' : row.key === '조건부 승인' ? 'conditional' : row.key === '반려' ? 'rejected' : row.key === '검토중' ? 'progress' : 'idle'}`}
            >
              {row.key} <b>{row.count}</b>
            </span>
          ))}
        </div>
        <p className="atr-note">
          ※ 검토·원인분류·대책 이행은 <b>통합 목록</b>의 [검토] 버튼에서 기록합니다.
        </p>
      </section>

      <p className="atr-foot">
        ※ 이 화면의 사고 통계는 <b>업무상 사고</b>만 집계합니다. 질병 사례는 상병명이 발생장소
        항목에, 불인정 사유가 원인 항목에 들어 있어 사고 통계와 함께 세면 왜곡되므로 분리했습니다.
      </p>
    </div>
  );
};

export default AccidentTrend;
