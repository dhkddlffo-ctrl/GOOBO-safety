import React, { useMemo, useState } from 'react';
import { AccidentCase, CauseCategory, ReviewStatus } from '../types';
import { getCaseKind } from '../utils/diseaseOpinion';
import { formatDateTimeKo } from '../utils/accidentReport';
import {
  CAUSE_CATEGORIES,
  REVIEW_STATUSES,
  filterAccidents,
  filterDiseases,
  filterPublished,
  getCauseCategory,
  getReviewStatus,
  getVictimEmployer,
  isActionPending,
  isReviewPending,
} from '../utils/accidentMetrics';
import { downloadAccidentCsv } from '../utils/accidentCsv';
import {
  getAccidentCasesQuarantineKeys,
  restoreAccidentCasesFromQuarantine,
  salvageAccidentCases,
} from '../utils/storage';
import './AccidentRegistry.css';

interface AccidentRegistryProps {
  /** 전체 사고사례 (임시저장본 포함 가능 — 게시판 자료만 걸러서 씁니다) */
  cases: AccidentCase[];
  /** 줄을 눌렀을 때 — 유형에 맞는 A4 서류를 엽니다. */
  onOpenReport: (item: AccidentCase) => void;
  /** 처리 상태 변경 (접수 → 조사중 → 완료) */
  onStatusChange?: (id: string, status: AccidentCase['status']) => void;
  /** 경향분석 · 경영자 검토 · 대책 이행 입력 창 열기 */
  onReview?: (item: AccidentCase) => void;
  /** 삭제 */
  onDelete?: (item: AccidentCase) => void;
  /** 깨진 저장값에서 사고사례를 되살린 뒤 목록 다시 읽기 */
  onRestored?: () => void;
}

/** 구분 필터 값 */
type KindFilter = '전체' | '사고' | '질병';
/** 정렬 값 */
type SortKey = '최신순' | '오래된순' | '심각도 높은순' | '현장명순';

const SORT_OPTIONS: SortKey[] = ['최신순', '오래된순', '심각도 높은순', '현장명순'];

/** 심각도 순위 (정렬용) — 사망 > 중상 > 경상 > 무재해 > 질병 */
const SEVERITY_RANK: Record<AccidentCase['severity'], number> = {
  사망: 0,
  중상: 1,
  경상: 2,
  무재해: 3,
  질병: 4,
};

/** 심각도 배지 색 */
const severityClass = (severity: AccidentCase['severity']): string => {
  if (severity === '사망') return ' is-death';
  if (severity === '중상') return ' is-heavy';
  if (severity === '경상') return ' is-light';
  if (severity === '질병') return ' is-disease';
  return ' is-none';
};

/** 사고 처리결과(공상·산재·산재(원청)·질병성·미처리) 배지 색 */
const treatmentClass = (item: AccidentCase): string => {
  switch (item.treatmentResult) {
    case '산재':
      return ' is-heavy';
    case '산재(원청)':
      return ' is-death';
    case '공상':
      return ' is-light';
    case '질병성':
      return ' is-disease';
    default:
      return ' is-plain';
  }
};

/** 사업(산업)재해조사표 제출 여부 배지 색 */
const reportClass = (item: AccidentCase): string => {
  switch (item.disasterReportSubmitted) {
    case '제출':
      return ' is-none';
    case '제출대상 아님':
      return ' is-plain';
    default:
      return ' is-light';
  }
};

/** 검토 상태 배지 색 */
const reviewClass = (item: AccidentCase): string => {
  const status = getReviewStatus(item);
  if (status === '승인') return ' is-approved';
  if (status === '조건부 승인') return ' is-conditional';
  if (status === '반려') return ' is-rejected';
  if (status === '검토중') return ' is-progress';
  return ' is-idle';
};

/**
 * 전사 사고사례 통합 목록
 *
 * 현장별 게시판과 달리 **모든 현장의 사고·질병 사례를 한 표**로 모읍니다.
 * 경향분석·경영자검토의 출발점이 되는 화면입니다.
 *
 * - 필터: 구분(사고/질병) · 현장 · 심각도 · 원인 분류 · 검토 상태 · 기간 · 검색어
 * - 정렬: 최신순 / 오래된순 / 심각도 높은순 / 현장명순
 * - 내보내기: 지금 보고 있는 목록 그대로 CSV (엑셀에서 바로 열림)
 *
 * ⚠️ 질병 사례는 `location` 에 상병명, `cause` 에 불인정 사유가 들어 있어
 *    사고와 열 의미가 다릅니다. 표에서 '유형' 열은 질병일 때 상병명을 보여 줍니다.
 */
const AccidentRegistry: React.FC<AccidentRegistryProps> = ({
  cases,
  onOpenReport,
  onStatusChange,
  onReview,
  onDelete,
  onRestored,
}) => {
  const [kind, setKind] = useState<KindFilter>('전체');
  const [siteName, setSiteName] = useState('전체');
  const [severity, setSeverity] = useState<AccidentCase['severity'] | '전체'>('전체');
  const [cause, setCause] = useState<CauseCategory | '전체'>('전체');
  const [review, setReview] = useState<ReviewStatus | '전체'>('전체');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [keyword, setKeyword] = useState('');
  const [sort, setSort] = useState<SortKey>('최신순');
  const [exportNotice, setExportNotice] = useState('');

  /*
   * 저장값이 깨져 격리 보관된 원본이 있으면 목록 위에 복구 안내를 띄웁니다.
   * (깨진 원본은 safeStorage 가 gubo_corrupted_* 키로 옮겨 둡니다)
   */
  const [recoveryNotice, setRecoveryNotice] = useState('');
  const [recoveryDismissed, setRecoveryDismissed] = useState(false);
  const [recoveryVersion, setRecoveryVersion] = useState(0);
  const recovery = useMemo(() => {
    const keys = getAccidentCasesQuarantineKeys();
    return { keys, count: keys.length > 0 ? salvageAccidentCases().length : 0 };
  }, [recoveryVersion]);

  const handleRestore = () => {
    const restored = restoreAccidentCasesFromQuarantine();
    setRecoveryNotice(
      restored > 0
        ? `깨진 저장값에서 ${restored}건을 되살렸습니다. 내용을 확인해 주세요.`
        : '되살릴 수 있는 항목을 찾지 못했습니다.',
    );
    // 되살린 뒤에는 목록이 정상이므로 복구 안내를 내립니다. (원본 격리본은 그대로 보관)
    if (restored > 0) setRecoveryDismissed(true);
    setRecoveryVersion(v => v + 1);
    onRestored?.();
  };

  /** 게시판에 올라온 자료만 (임시저장본 제외) */
  const published = useMemo(() => filterPublished(cases), [cases]);
  const accidents = useMemo(() => filterAccidents(cases), [cases]);
  const diseases = useMemo(() => filterDiseases(cases), [cases]);

  /** 현장 선택지 (자료에 실제로 있는 현장) */
  const siteOptions = useMemo(
    () => [...new Set(published.map(item => item.siteName || '현장 미지정'))].sort(),
    [published],
  );

  /** 필터 적용 결과 */
  const filtered = useMemo(() => {
    const text = keyword.trim().toLowerCase();
    const rows = published.filter(item => {
      const isSick = getCaseKind(item) === '질병';
      if (kind === '사고' && isSick) return false;
      if (kind === '질병' && !isSick) return false;
      if (siteName !== '전체' && (item.siteName || '현장 미지정') !== siteName) return false;
      if (severity !== '전체' && item.severity !== severity) return false;
      if (cause !== '전체' && getCauseCategory(item) !== cause) return false;
      if (review !== '전체' && getReviewStatus(item) !== review) return false;

      const day = (item.accidentDate || '').slice(0, 10);
      if (from && (!day || day < from)) return false;
      if (to && (!day || day > to)) return false;

      if (!text) return true;
      const haystack = [
        item.siteName,
        item.victimName,
        item.accidentType,
        item.location,
        item.diseaseOpinion?.diseaseName,
        item.cause,
        item.preventiveMeasures,
        item.reviewedBy,
        item.reviewComment,
        item.reporterName,
        getVictimEmployer(item),
        item.victimCompanyName,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(text);
    });

    const sorted = [...rows];
    sorted.sort((a, b) => {
      if (sort === '오래된순') return (a.accidentDate || '').localeCompare(b.accidentDate || '');
      if (sort === '심각도 높은순') {
        const diff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
        if (diff !== 0) return diff;
        return (b.accidentDate || '').localeCompare(a.accidentDate || '');
      }
      if (sort === '현장명순') {
        const diff = (a.siteName || '').localeCompare(b.siteName || '');
        if (diff !== 0) return diff;
        return (b.accidentDate || '').localeCompare(a.accidentDate || '');
      }
      return (b.accidentDate || '').localeCompare(a.accidentDate || '');
    });
    return sorted;
  }, [published, kind, siteName, severity, cause, review, from, to, keyword, sort]);

  const pendingReviews = filtered.filter(isReviewPending).length;
  const pendingActions = filtered.filter(
    item => getCaseKind(item) === '사고' && isActionPending(item),
  ).length;

  const hasFilter =
    kind !== '전체' ||
    siteName !== '전체' ||
    severity !== '전체' ||
    cause !== '전체' ||
    review !== '전체' ||
    Boolean(from) ||
    Boolean(to) ||
    Boolean(keyword.trim());

  const resetFilters = () => {
    setKind('전체');
    setSiteName('전체');
    setSeverity('전체');
    setCause('전체');
    setReview('전체');
    setFrom('');
    setTo('');
    setKeyword('');
    setSort('최신순');
    setExportNotice('');
  };

  const handleExport = () => {
    const count = downloadAccidentCsv(filtered);
    setExportNotice(
      count === 0
        ? '내보낼 자료가 없습니다.'
        : `${count}건을 CSV 로 내려받았습니다. (엑셀에서 바로 열 수 있습니다)`,
    );
  };

  return (
    <div className="arx">
      {/* ---------- 깨진 저장값 복구 안내 ---------- */}
      {recovery.keys.length > 0 && !recoveryDismissed && (
        <div className="arx-recovery" role="alert">
          <div className="arx-recovery-text">
            <strong>저장된 사고사례를 읽지 못했습니다.</strong>
            <span>
              브라우저 저장값이 손상되어 있어 목록이 비어 보입니다. 원본은 보관해 두었습니다
              {recovery.count > 0 ? ` (되살릴 수 있는 항목 ${recovery.count}건)` : ''}.
            </span>
          </div>
          <div className="arx-recovery-actions">
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={handleRestore}
              disabled={recovery.count === 0}
            >
              ♻️ 되살리기
            </button>
            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => setRecoveryDismissed(true)}
            >
              닫기
            </button>
          </div>
        </div>
      )}

      {recoveryNotice && (
        <p className="arx-notice" role="status">
          {recoveryNotice}
        </p>
      )}

      {/* ---------- 요약 ---------- */}
      <div className="arx-summary">
        <span className="arx-chip is-total">
          전체 <b>{published.length}</b>
        </span>
        <span className="arx-chip is-accident">
          업무상 사고 <b>{accidents.length}</b>
        </span>
        <span className="arx-chip is-disease">
          업무상 질병 <b>{diseases.length}</b>
        </span>
        <span className="arx-chip is-review">
          검토 대기 <b>{pendingReviews}</b>
        </span>
        <span className="arx-chip is-action">
          대책 이행 전 <b>{pendingActions}</b>
        </span>
      </div>

      {/* ---------- 필터 ---------- */}
      <div className="arx-filter">
        <div className="arx-filter-row">
          <div className="arx-field">
            <label htmlFor="arx-kind">구분</label>
            <select
              id="arx-kind"
              value={kind}
              onChange={e => setKind(e.target.value as KindFilter)}
            >
              <option value="전체">전체</option>
              <option value="사고">업무상 사고</option>
              <option value="질병">업무상 질병</option>
            </select>
          </div>

          <div className="arx-field">
            <label htmlFor="arx-site">현장</label>
            <select id="arx-site" value={siteName} onChange={e => setSiteName(e.target.value)}>
              <option value="전체">전체 현장</option>
              {siteOptions.map(name => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="arx-field">
            <label htmlFor="arx-severity">심각도</label>
            <select
              id="arx-severity"
              value={severity}
              onChange={e => setSeverity(e.target.value as AccidentCase['severity'] | '전체')}
            >
              <option value="전체">전체</option>
              <option value="사망">사망</option>
              <option value="중상">중상</option>
              <option value="경상">경상</option>
              <option value="무재해">무재해</option>
              <option value="질병">질병</option>
            </select>
          </div>

          <div className="arx-field">
            <label htmlFor="arx-cause">원인 분류</label>
            <select
              id="arx-cause"
              value={cause}
              onChange={e => setCause(e.target.value as CauseCategory | '전체')}
            >
              <option value="전체">전체</option>
              {CAUSE_CATEGORIES.map(value => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </div>

          <div className="arx-field">
            <label htmlFor="arx-review">검토 상태</label>
            <select
              id="arx-review"
              value={review}
              onChange={e => setReview(e.target.value as ReviewStatus | '전체')}
            >
              <option value="전체">전체</option>
              {REVIEW_STATUSES.map(status => (
                <option key={status} value={status}>
                  {status}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="arx-filter-row">
          <div className="arx-field is-period">
            <label htmlFor="arx-from">발생일 (시작)</label>
            <input
              id="arx-from"
              type="date"
              value={from}
              max={to || undefined}
              onChange={e => setFrom(e.target.value)}
            />
          </div>
          <div className="arx-field is-period">
            <label htmlFor="arx-to">발생일 (끝)</label>
            <input
              id="arx-to"
              type="date"
              value={to}
              min={from || undefined}
              onChange={e => setTo(e.target.value)}
            />
          </div>

          <div className="arx-field is-grow">
            <label htmlFor="arx-keyword">검색</label>
            <input
              id="arx-keyword"
              type="search"
              value={keyword}
              onChange={e => setKeyword(e.target.value)}
              placeholder="현장 · 피해자 · 상병명 · 원인 · 검토자 · 보고자"
            />
          </div>

          <div className="arx-field">
            <label htmlFor="arx-sort">정렬</label>
            <select id="arx-sort" value={sort} onChange={e => setSort(e.target.value as SortKey)}>
              {SORT_OPTIONS.map(option => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
          </div>

          <div className="arx-filter-btns">
            <button
              type="button"
              className="btn btn-sm arx-btn-reset"
              onClick={resetFilters}
              disabled={!hasFilter}
            >
              ↺ 초기화
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary arx-btn-csv"
              onClick={handleExport}
              disabled={filtered.length === 0}
              title="지금 화면에 보이는 목록을 CSV 로 저장합니다."
            >
              ⬇️ CSV 내보내기
            </button>
          </div>
        </div>

        <p className="arx-count">
          전체 <b>{published.length}</b>건 중 <b>{filtered.length}</b>건 표시
          {hasFilter ? ' (필터 적용됨)' : ''}
        </p>
        {exportNotice && (
          <p className="arx-notice" role="status">
            {exportNotice}
          </p>
        )}
      </div>

      {/* ---------- 목록 ---------- */}
      {filtered.length === 0 ? (
        <div className="arx-empty">
          <p className="arx-empty-title">
            {published.length === 0
              ? '등록된 사고사례가 없습니다.'
              : '조건에 맞는 사고사례가 없습니다.'}
          </p>
          <p className="arx-empty-sub">
            {published.length === 0
              ? '현장 게시판에서 사고·질병 사례를 작성하면 이곳에 모입니다.'
              : '필터를 초기화하거나 검색어를 줄여 보세요.'}
          </p>
          {published.length > 0 && hasFilter && (
            <button type="button" className="btn btn-sm btn-secondary" onClick={resetFilters}>
              ↺ 필터 초기화
            </button>
          )}
        </div>
      ) : (
        <div className="arx-table-wrap">
          <table className="arx-table">
            <colgroup>
              <col style={{ width: '5%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '11%' }} />
              <col style={{ width: '10%' }} />
              <col style={{ width: '6%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '7%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '8%' }} />
              <col style={{ width: '9%' }} />
              <col style={{ width: '11%' }} />
            </colgroup>
            <thead>
              <tr>
                <th>구분</th>
                <th>발생일시</th>
                <th>현장</th>
                <th>유형 / 상병명</th>
                <th>심각도</th>
                <th>피해자</th>
                <th>소속</th>
                <th>원인 분류</th>
                <th>처리결과</th>
                <th>산업재해조사표</th>
                <th>검토 상태</th>
                <th>관리</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map(item => {
                const isSick = getCaseKind(item) === '질병';
                const employer = getVictimEmployer(item);
                const employerText = employer
                  ? employer === '협력사'
                    ? `협력사${item.victimCompanyName ? ` · ${item.victimCompanyName}` : ''}`
                    : employer
                  : '미입력';
                return (
                  <tr
                    key={item.id}
                    className="arx-row"
                    onClick={() => onOpenReport(item)}
                    title={
                      isSick
                        ? '누르면 보험가입자 의견서(A4)가 열립니다.'
                        : '누르면 사고보고서(A4)가 열립니다.'
                    }
                  >
                    <td>
                      <span className={`arx-kind-badge${isSick ? ' is-disease' : ' is-accident'}`}>
                        {isSick ? '질병' : '사고'}
                      </span>
                    </td>
                    <td className="arx-c-date">{formatDateTimeKo(item.accidentDate)}</td>
                    <td className="arx-c-site">{item.siteName || '-'}</td>
                    <td className="arx-c-type">
                      {isSick
                        ? item.diseaseOpinion?.diseaseName?.trim() || '상병명 미입력'
                        : item.accidentType}
                    </td>
                    <td>
                      <span className={`arx-badge${severityClass(item.severity)}`}>
                        {item.severity}
                      </span>
                    </td>
                    <td className="arx-c-victim">{item.victimName || '-'}</td>
                    <td className="arx-c-employer">{employerText}</td>
                    <td>
                      <span className={`arx-cause is-${getCauseCategory(item)}`}>
                        {getCauseCategory(item)}
                      </span>
                    </td>
                    <td>
                      <span className={`arx-badge${treatmentClass(item)}`}>
                        {item.treatmentResult || '미처리'}
                      </span>
                    </td>
                    <td>
                      <span className={`arx-badge${reportClass(item)}`}>
                        {item.disasterReportSubmitted || '미제출'}
                      </span>
                    </td>
                    <td>
                      <span className={`arx-review${reviewClass(item)}`}>
                        {getReviewStatus(item)}
                      </span>
                      {!isSick && !isActionPending(item) && (
                        <span className="arx-action-done">대책 완료</span>
                      )}
                      {!isSick && isActionPending(item) && (
                        <span className="arx-action-pending">대책 전</span>
                      )}
                    </td>
                    <td className="arx-c-actions">
                      <button
                        type="button"
                        className="btn btn-xs"
                        onClick={e => {
                          e.stopPropagation();
                          onOpenReport(item);
                        }}
                      >
                        열기
                      </button>
                      {onReview && (
                        <button
                          type="button"
                          className="btn btn-xs arx-btn-review"
                          onClick={e => {
                            e.stopPropagation();
                            onReview(item);
                          }}
                          title="경향분석 · 경영자 검토 · 대책 이행을 기록합니다."
                        >
                          검토
                        </button>
                      )}
                      {onStatusChange && item.status !== '완료' && (
                        <button
                          type="button"
                          className="btn btn-xs btn-primary"
                          onClick={e => {
                            e.stopPropagation();
                            onStatusChange(item.id, item.status === '접수' ? '조사중' : '완료');
                          }}
                        >
                          {item.status === '접수' ? '조사 시작' : '조사 완료'}
                        </button>
                      )}
                      {onDelete && (
                        <button
                          type="button"
                          className="btn btn-xs arx-btn-del"
                          onClick={e => {
                            e.stopPropagation();
                            onDelete(item);
                          }}
                        >
                          삭제
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <p className="arx-note">
        ※ 원인 분류는 <b>업무상 사고</b>에만 적용됩니다. 질병 사례는 상병명과 검토 결과만
        집계합니다.
        <br />※ 줄을 누르면 유형에 맞는 A4 서류가 열리고, 그 자리에서 <b>🖨️ 인쇄 / PDF 저장</b>이
        가능합니다.
      </p>
    </div>
  );
};

export default AccidentRegistry;
