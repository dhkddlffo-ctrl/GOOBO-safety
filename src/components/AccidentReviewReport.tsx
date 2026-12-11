import React, { useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { AccidentCase } from '../types';
import {
  CAUSE_CATEGORIES,
  calcRates,
  countBy,
  filterAccidents,
  filterDiseases,
  formatRate,
  getCauseCategory,
  getReviewStatus,
  getVictimEmployer,
  isActionPending,
  isReviewPending,
  REVIEW_STATUSES,
} from '../utils/accidentMetrics';
import { getWorkHours, getWorkHoursMap } from '../utils/accidentRateBase';
import { formatDateKo, formatDateTimeKo, formatPrintedAt } from '../utils/accidentReport';
import { getCaseKind } from '../utils/diseaseOpinion';
import './AccidentReviewReport.css';

interface AccidentReviewReportProps {
  /** 보고서에 담을 사례 (기간으로 걸러진 목록) */
  cases: AccidentCase[];
  /** 기간 표기 — 예: '2026년' / '전체 기간' */
  periodLabel: string;
  /** 닫기 */
  onClose: () => void;
  /** 열리자마자 인쇄 대화상자를 띄울지 */
  autoPrint?: boolean;
}

/** 서명란 기본 직책 */
const SIGNER_ROLES = ['안전관리자', '안전보건관리책임자', '본사 안전팀장', '본사 안전임원'];

/** 표 안에서 값이 비었을 때 */
const Dash: React.FC<{ text?: string | number | null }> = ({ text }) => {
  const value = text === 0 ? '0' : (text ?? '').toString().trim();
  return <span className={value ? undefined : 'rv-empty'}>{value || '-'}</span>;
};

/** 사례 한 건의 유형 표기 (질병은 상병명) */
const typeLabelOf = (item: AccidentCase): string => {
  if (getCaseKind(item) === '질병') return item.diseaseOpinion?.diseaseName?.trim() || '질병';
  return item.accidentType || '-';
};

/**
 * 경영자검토 보고서 (A4 세로)
 *
 * 경향분석 화면에서 고른 **기간**의 사고를 모아 경영자가 검토·승인한 결과를
 * 한 장(필요하면 두 장 이상)으로 정리합니다.
 *
 *  1장 — 개요 · 재해율(도수율/강도율) · 집계표 · 주요 검토 의견 · 서명란
 *  2장~ — 사례별 검토 목록 (건수가 많으면 자동으로 다음 장으로 이어집니다)
 *
 * ⚠️ 인쇄에서는 **명명 페이지(accident-review-page)** 만 사용합니다.
 *    전역 @page 를 추가하면 사고보고서·보험가입자의견서의 여백 설정과 충돌합니다.
 */
const AccidentReviewReport: React.FC<AccidentReviewReportProps> = ({
  cases,
  periodLabel,
  onClose,
  autoPrint = false,
}) => {
  const host = useMemo(() => {
    const el = document.createElement('div');
    el.className = 'accident-review-portal';
    return el;
  }, []);

  useEffect(() => {
    document.body.appendChild(host);
    return () => {
      if (host.parentNode) host.parentNode.removeChild(host);
    };
  }, [host]);

  /* ESC 로 닫기 */
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  /* 자동 인쇄 */
  useEffect(() => {
    if (!autoPrint) return;
    const raf = requestAnimationFrame(() => {
      try {
        window.print();
      } catch {
        /* 인쇄 대화상자를 열 수 없는 환경에서는 미리보기만 유지 */
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [autoPrint]);

  const handlePrint = () => {
    try {
      window.print();
    } catch {
      /* noop */
    }
  };

  /* ---------------- 집계 ---------------- */
  const accidents = useMemo(() => filterAccidents(cases), [cases]);
  const diseases = useMemo(() => filterDiseases(cases), [cases]);

  const yearKey = useMemo(() => /(\d{4})/.exec(periodLabel)?.[1] ?? '', [periodLabel]);

  /** 재해율 분모 — 연도가 정해졌으면 그 해, 아니면 가장 최근 입력 연도 */
  const workHours = useMemo(() => {
    if (yearKey) return getWorkHours(yearKey);
    const keys = Object.keys(getWorkHoursMap()).sort();
    return keys.length > 0 ? getWorkHours(keys[keys.length - 1]) : 0;
  }, [yearKey]);

  const rates = useMemo(() => calcRates(cases, { totalWorkHours: workHours }), [cases, workHours]);

  const bySeverity = useMemo(
    () =>
      countBy(accidents, item => item.severity).filter(row =>
        ['사망', '중상', '경상', '무재해'].includes(row.key),
      ),
    [accidents],
  );
  const byCause = useMemo(() => {
    const rows = countBy(accidents, item => getCauseCategory(item));
    return CAUSE_CATEGORIES.map(category => ({
      key: category,
      count: rows.find(row => row.key === category)?.count ?? 0,
    }));
  }, [accidents]);
  const byEmployer = useMemo(
    () => countBy(accidents, item => getVictimEmployer(item) || '미입력'),
    [accidents],
  );
  const byReview = useMemo(() => {
    const rows = countBy(cases, item => getReviewStatus(item));
    return REVIEW_STATUSES.map(status => ({
      key: status,
      count: rows.find(row => row.key === status)?.count ?? 0,
    }));
  }, [cases]);

  const lostDays = useMemo(
    () => accidents.reduce((sum, item) => sum + (item.lostDays ?? 0), 0),
    [accidents],
  );
  const reviewPending = useMemo(() => cases.filter(isReviewPending).length, [cases]);
  const actionDone = useMemo(
    () => accidents.filter(item => !isActionPending(item)).length,
    [accidents],
  );
  const approved = byReview.find(row => row.key === '승인')?.count ?? 0;
  const conditional = byReview.find(row => row.key === '조건부 승인')?.count ?? 0;
  const rejected = byReview.find(row => row.key === '반려')?.count ?? 0;
  const inProgress = byReview.find(row => row.key === '검토중')?.count ?? 0;

  /** 주요 검토 의견 (의견이 있는 사례만, 최신순 8건) */
  const opinions = useMemo(
    () =>
      cases
        .filter(item => (item.reviewComment ?? '').trim())
        .slice()
        .sort((a, b) => (b.accidentDate || '').localeCompare(a.accidentDate || ''))
        .slice(0, 8),
    [cases],
  );

  /** 사례별 검토 목록 (최신순) */
  const rows = useMemo(
    () => cases.slice().sort((a, b) => (b.accidentDate || '').localeCompare(a.accidentDate || '')),
    [cases],
  );

  const printedAt = formatPrintedAt();
  /* 서명일 — 로컬 날짜 기준 (toISOString 은 UTC 라 하루 밀릴 수 있습니다) */
  const today = new Date();
  const todayYmd = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(
    today.getDate(),
  ).padStart(2, '0')}`;

  const report = (
    <div className="rv-overlay">
      <div className="rv-toolbar">
        <div className="rv-toolbar-label">
          🖨️ 경영자검토 보고서 미리보기 · A4 세로
          <span className="rv-toolbar-pages">
            {periodLabel} · 총 {cases.length}건 (사고 {accidents.length} · 질병 {diseases.length})
          </span>
        </div>
        <div className="rv-toolbar-actions">
          <button type="button" className="rv-btn rv-btn-primary" onClick={handlePrint}>
            인쇄 / PDF 저장
          </button>
          <button type="button" className="rv-btn rv-btn-ghost" onClick={onClose}>
            닫기
          </button>
        </div>
      </div>

      <div className="rv-scroll">
        {/* ============================================================ */}
        {/* 1장 — 개요 · 재해율 · 집계 · 서명                           */}
        {/* ============================================================ */}
        <div className="rv-sheet">
          <span className="rv-doc-tag">1장 · 개요 및 집계</span>

          <div className="rv-titlebar">
            <div className="rv-title">경영자검토 보고서</div>
            <div className="rv-title-sub">
              기간 : <b>{periodLabel}</b>
            </div>
          </div>

          <div className="rv-meta">
            <span>출력일 {printedAt}</span>
            <span>구보공영(주) 안전보건팀</span>
          </div>

          {/* ---------- 1. 개요 ---------- */}
          <section className="rv-section">
            <h4 className="rv-section-title">1. 개요</h4>
            <table className="rv-table rv-table-summary">
              <colgroup>
                <col style={{ width: '20%' }} />
                <col style={{ width: '30%' }} />
                <col style={{ width: '20%' }} />
                <col style={{ width: '30%' }} />
              </colgroup>
              <tbody>
                <tr>
                  <th>검토 기간</th>
                  <td>{periodLabel}</td>
                  <th>총 접수 건수</th>
                  <td>
                    {cases.length}건 (사고 {accidents.length} · 질병 {diseases.length})
                  </td>
                </tr>
                <tr>
                  <th>업무상 사고</th>
                  <td>
                    <b>{accidents.length}</b>건
                  </td>
                  <th>업무상 질병</th>
                  <td>
                    <b>{diseases.length}</b>건
                  </td>
                </tr>
                <tr>
                  <th>근로손실일수</th>
                  <td>
                    <b>{lostDays.toLocaleString()}</b>일
                  </td>
                  <th>대책 이행 완료</th>
                  <td>
                    <b>{actionDone}</b> / {accidents.length}건
                  </td>
                </tr>
                <tr>
                  <th>검토 완료</th>
                  <td>
                    승인 {approved} · 조건부 {conditional} · 반려 {rejected}
                  </td>
                  <th>검토 대기</th>
                  <td>
                    <b>{reviewPending}</b>건 (검토중 {inProgress} 포함)
                  </td>
                </tr>
              </tbody>
            </table>
          </section>

          {/* ---------- 2. 재해율 ---------- */}
          <section className="rv-section">
            <h4 className="rv-section-title">2. 재해율 (도수율 · 강도율)</h4>
            <table className="rv-table rv-table-rate">
              <colgroup>
                <col style={{ width: '16%' }} />
                <col style={{ width: '18%' }} />
                <col style={{ width: '66%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>구분</th>
                  <th>산출값</th>
                  <th>산식 및 근거</th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <th>도수율</th>
                  <td className="rv-center rv-strong">{formatRate(rates.frequencyRate)}</td>
                  <td>
                    (재해건수 {rates.caseCount}건 × 1,000,000) ÷ 연간 총 근로시간{' '}
                    {workHours > 0 ? `${workHours.toLocaleString()}시간` : '미입력'}
                  </td>
                </tr>
                <tr>
                  <th>강도율</th>
                  <td className="rv-center rv-strong">{formatRate(rates.severityRate)}</td>
                  <td>
                    (근로손실일수 {rates.lostDays}일 × 1,000) ÷ 연간 총 근로시간{' '}
                    {workHours > 0 ? `${workHours.toLocaleString()}시간` : '미입력'}
                  </td>
                </tr>
              </tbody>
            </table>
            {rates.message ? (
              <p className="rv-note">※ {rates.message}</p>
            ) : (
              <p className="rv-note">
                ※ 도수율은 근로시간 100만 시간당 재해 건수, 강도율은 근로시간 1,000시간당
                근로손실일수입니다.
              </p>
            )}
          </section>

          {/* ---------- 3. 집계 ---------- */}
          <section className="rv-section">
            <h4 className="rv-section-title">3. 심각도 · 원인 분류 · 피해자 소속</h4>
            <table className="rv-table rv-table-dist">
              <colgroup>
                <col style={{ width: '19%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '19%' }} />
                <col style={{ width: '14%' }} />
                <col style={{ width: '20%' }} />
                <col style={{ width: '14%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>심각도</th>
                  <th>건수</th>
                  <th>원인 분류</th>
                  <th>건수</th>
                  <th>피해자 소속</th>
                  <th>건수</th>
                </tr>
              </thead>
              <tbody>
                {[0, 1, 2, 3, 4].map(idx => (
                  <tr key={idx}>
                    <td>{bySeverity[idx]?.key ?? ''}</td>
                    <td className="rv-center">
                      {bySeverity[idx] ? `${bySeverity[idx].count}건` : ''}
                    </td>
                    <td>{byCause[idx]?.key ?? ''}</td>
                    <td className="rv-center">{byCause[idx] ? `${byCause[idx].count}건` : ''}</td>
                    <td>{byEmployer[idx]?.key ?? ''}</td>
                    <td className="rv-center">
                      {byEmployer[idx] ? `${byEmployer[idx].count}건` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {accidents.length === 0 && (
              <p className="rv-note">※ 이 기간에 등록된 업무상 사고가 없습니다.</p>
            )}
          </section>

          {/* ---------- 3-2. 검토 현황 ---------- */}
          <section className="rv-section">
            <h4 className="rv-section-title">4. 경영자 검토 현황</h4>
            <table className="rv-table rv-table-review">
              <thead>
                <tr>
                  {byReview.map(row => (
                    <th key={row.key}>{row.key}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  {byReview.map(row => (
                    <td key={row.key} className="rv-center rv-strong">
                      {row.count}건
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </section>

          {/* ---------- 5. 주요 검토 의견 ---------- */}
          <section className="rv-section">
            <h4 className="rv-section-title">5. 주요 검토 의견</h4>
            {opinions.length === 0 ? (
              <p className="rv-note">※ 등록된 검토 의견이 없습니다.</p>
            ) : (
              <table className="rv-table rv-table-opinion">
                <colgroup>
                  <col style={{ width: '14%' }} />
                  <col style={{ width: '22%' }} />
                  <col style={{ width: '64%' }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>발생일</th>
                    <th>현장</th>
                    <th>검토 의견</th>
                  </tr>
                </thead>
                <tbody>
                  {opinions.map(item => (
                    <tr key={item.id}>
                      <td>{formatDateKo(item.accidentDate)}</td>
                      <td>{item.siteName || '-'}</td>
                      <td className="rv-left">{item.reviewComment?.trim()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          {/* ---------- 서명란 ---------- */}
          <div className="rv-sign">
            <p className="rv-sign-text">
              위 내용은 {periodLabel} 업무상 재해에 대한 경향분석 및 경영자 검토 결과를 확인한
              것입니다.
            </p>
            <p className="rv-sign-date">{formatDateKo(todayYmd)}</p>
            <table className="rv-sign-table">
              <tbody>
                <tr>
                  {SIGNER_ROLES.map(role => (
                    <th key={role}>{role}</th>
                  ))}
                </tr>
                <tr>
                  {SIGNER_ROLES.map(role => (
                    <td key={role}>
                      <span className="rv-sign-line">(서명 또는 인)</span>
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>

          <div className="rv-form-footer">
            <span>경영자검토 보고서</span>
            <span className="rv-form-company">구 보 공 영 (주)</span>
            <span>A4(210x297)</span>
          </div>
        </div>

        {/* ============================================================ */}
        {/* 2장~ — 사례별 검토 목록                                      */}
        {/* ============================================================ */}
        <div className="rv-sheet rv-sheet-list">
          <span className="rv-doc-tag">2장 · 사례별 검토 목록</span>

          <div className="rv-list-head">
            <h3 className="rv-list-title">사례별 검토 목록</h3>
            <span className="rv-list-sub">
              {periodLabel} · 총 {rows.length}건
            </span>
          </div>

          {rows.length === 0 ? (
            <p className="rv-note">※ 이 기간에 등록된 사례가 없습니다.</p>
          ) : (
            <table className="rv-table rv-table-cases">
              <colgroup>
                <col style={{ width: '5%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '15%' }} />
                <col style={{ width: '16%' }} />
                <col style={{ width: '10%' }} />
                <col style={{ width: '8%' }} />
                <col style={{ width: '8%' }} />
                <col style={{ width: '11%' }} />
                <col style={{ width: '16%' }} />
              </colgroup>
              <thead>
                <tr>
                  <th>No</th>
                  <th>발생일</th>
                  <th>현장</th>
                  <th>유형 / 상병명</th>
                  <th>구분</th>
                  <th>심각도</th>
                  <th>원인</th>
                  <th>검토 상태</th>
                  <th>대책 담당 · 완료</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((item, idx) => {
                  const sick = getCaseKind(item) === '질병';
                  return (
                    <tr key={item.id}>
                      <td className="rv-center">{idx + 1}</td>
                      <td>{formatDateKo(item.accidentDate)}</td>
                      <td>{item.siteName || '-'}</td>
                      <td>{typeLabelOf(item)}</td>
                      <td className="rv-center">{sick ? '질병' : '사고'}</td>
                      <td className="rv-center">
                        <Dash text={sick ? '-' : item.severity} />
                      </td>
                      <td className="rv-center">
                        <Dash text={sick ? '-' : getCauseCategory(item)} />
                      </td>
                      <td className="rv-center">{getReviewStatus(item)}</td>
                      <td>
                        {sick ? (
                          <span className="rv-empty">-</span>
                        ) : (
                          <>
                            <Dash text={item.actionOwner} />
                            {item.actionDoneDate ? (
                              <span className="rv-done">
                                {' '}
                                · {formatDateKo(item.actionDoneDate)}
                              </span>
                            ) : null}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {rows.some(item => item.reviewedAt) && (
            <p className="rv-list-foot">
              ※ 최종 검토일 :{' '}
              {formatDateTimeKo(
                rows
                  .map(item => item.reviewedAt || '')
                  .sort()
                  .filter(Boolean)
                  .pop(),
              )}
            </p>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(report, host);
};

export default AccidentReviewReport;
