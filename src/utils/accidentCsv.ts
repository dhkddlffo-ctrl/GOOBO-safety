/**
 * 사고사례 통합 목록 CSV 내보내기
 *
 * 목록 화면에서 **보고 있는 그대로**(필터·검색·정렬 적용 후)를 내보냅니다.
 * 엑셀에서 한글이 깨지지 않도록 UTF-8 BOM 을 붙이고, 줄바꿈은 CRLF 로 맞춥니다.
 *
 * ⚠️ 질병 사례는 저장 구조가 달라 `location` 에 상병명이, `cause` 에 불인정 사유가
 *    들어 있습니다. CSV 에서는 화면과 같은 의미로 보이도록 열을 나눠 채웁니다.
 */

import { AccidentCase } from '../types';
import { getCaseKind } from './diseaseOpinion';
import { getCauseCategory, getReviewStatus, getVictimEmployer } from './accidentMetrics';

/** CSV 열 이름 (화면 표와 같은 순서) */
export const ACCIDENT_CSV_HEADERS = [
  '구분',
  '발생일시',
  '현장',
  '유형/상병명',
  '심각도',
  '발생장소',
  '피해자',
  '피해자 소속',
  '협력사명',
  '원인 분류',
  '휴업일수',
  '입원일수',
  '처리결과',
  '사업재해조사표',
  '검토 상태',
  '검토일',
  '검토자',
  '검토 의견',
  '대책 담당자',
  '완료 기한',
  '완료일',
  '이행 확인자',
  '보고자',
  '보고자 연락처',
  '제출일',
] as const;

/** 'yyyy-mm-ddThh:mm' → 'yyyy-mm-dd hh:mm' (엑셀에서 정렬이 되도록 원문 유지) */
const plainDateTime = (value?: string): string =>
  value ? value.replace('T', ' ').slice(0, 16) : '';

/** 'yyyy-mm-dd...' → 'yyyy-mm-dd' */
const plainDate = (value?: string): string => (value ? value.slice(0, 10) : '');

/** 한 칸 값 — 쉼표 · 큰따옴표 · 줄바꿈을 안전하게 감쌉니다. */
const cell = (value: string | number | undefined | null): string => {
  const text = value == null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
};

/** 사고사례 1건 → CSV 한 줄 (숫자 열은 숫자 그대로 두고 cell() 에서 문자열로 바꿉니다) */
const toRow = (item: AccidentCase): (string | number)[] => {
  const isSick = getCaseKind(item) === '질병';
  return [
    isSick ? '업무상 질병' : '업무상 사고',
    plainDateTime(item.accidentDate),
    item.siteName || '',
    isSick ? item.diseaseOpinion?.diseaseName?.trim() || item.location : item.accidentType,
    item.severity,
    isSick ? '' : item.location,
    item.victimName || '',
    getVictimEmployer(item) || '미입력',
    item.victimEmployer === '협력사' ? item.victimCompanyName || '' : '',
    getCauseCategory(item),
    item.lostDays ?? '',
    item.hospitalDays ?? '',
    item.treatmentResult || '미처리',
    item.disasterReportSubmitted || '미제출',
    getReviewStatus(item),
    plainDate(item.reviewedAt),
    item.reviewedBy?.trim() || '',
    item.reviewComment?.trim() || '',
    item.actionOwner?.trim() || '',
    plainDate(item.actionDueDate),
    plainDate(item.actionDoneDate),
    item.actionConfirmedBy?.trim() || '',
    item.reporterName || '',
    item.reporterPhone || '',
    plainDate(item.createdAt),
  ];
};

/** CSV 문자열 생성 (헤더 1줄 + 자료 줄) */
export const buildAccidentCsv = (cases: AccidentCase[]): string => {
  const lines = [ACCIDENT_CSV_HEADERS.map(header => cell(header)).join(',')];
  cases.forEach(item => {
    lines.push(toRow(item).map(cell).join(','));
  });
  return lines.join('\r\n');
};

/** 내보낼 파일 이름 — '사고사례목록_2026-11-30.csv' */
export const buildAccidentCsvFileName = (now = new Date()): string => {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `사고사례목록_${y}-${m}-${d}.csv`;
};

/**
 * CSV 파일로 내려받습니다.
 *
 * 기존 전체 백업(downloadBackup)과 같은 방식 — Blob + 임시 링크입니다.
 * 링크는 클릭 직후 지우되, URL 은 여유 있게 나중에 회수합니다.
 * (바로 회수하면 브라우저가 파일 이름을 무시하고 'download' 로 저장할 수 있습니다)
 *
 * @returns 내보낸 건수 (0건이면 파일을 만들지 않고 0을 돌려줍니다)
 */
export const downloadAccidentCsv = (cases: AccidentCase[]): number => {
  if (cases.length === 0) return 0;

  /* 엑셀이 UTF-8 로 인식하도록 BOM 을 붙입니다. */
  const text = '\uFEFF' + buildAccidentCsv(cases);
  const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);

  const link = document.createElement('a');
  link.href = url;
  link.download = buildAccidentCsvFileName();
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  /* 다운로드가 시작된 뒤 정리 */
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);

  return cases.length;
};
