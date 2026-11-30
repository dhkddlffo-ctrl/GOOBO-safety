import React from 'react';
import { ReviewStatus } from '../types';
import { REVIEW_STATUSES } from '../utils/accidentMetrics';
import './ReviewActionFields.css';

/** 화면에서 편집하는 검토·이행 입력값 */
export interface ReviewActionValue {
  reviewStatus: ReviewStatus;
  reviewedAt: string;
  reviewedBy: string;
  reviewComment: string;
  actionOwner: string;
  actionDueDate: string;
  actionDoneDate: string;
  actionConfirmedBy: string;
}

interface ReviewActionFieldsProps {
  value: ReviewActionValue;
  onChange: (patch: Partial<ReviewActionValue>) => void;
  /** 질병 사례는 '재발방지 대책' 항목이 없으므로 이행 추적을 숨깁니다. */
  showActionTracking?: boolean;
}

/**
 * 경영자 검토 · 재발방지 대책 이행 추적 입력 (사고·질병 작성 서식 공용)
 *
 * 경향분석·경영자검토 보고서를 나중에 만들 때 바로 쓸 수 있도록
 * '검토 판정'과 '대책 이행 여부'를 기록합니다.
 */
const ReviewActionFields: React.FC<ReviewActionFieldsProps> = ({
  value,
  onChange,
  showActionTracking = true,
}) => {
  const reviewDone = value.reviewStatus !== '미검토' && value.reviewStatus !== '검토중';
  const actionDone = Boolean(value.actionDoneDate);

  return (
    <div className="raf-section">
      <h3 className="raf-section-title">🔍 경영자 검토</h3>
      <p className="raf-section-desc">
        검토 판정을 기록해 두면 경영자검토 보고서와 이행 점검에 그대로 반영됩니다.
      </p>

      <div className="raf-grid">
        <div className="raf-field">
          <label htmlFor="raf-reviewStatus">검토 상태</label>
          <select
            id="raf-reviewStatus"
            value={value.reviewStatus}
            onChange={e => onChange({ reviewStatus: e.target.value as ReviewStatus })}
          >
            {REVIEW_STATUSES.map(status => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </div>

        <div className="raf-field">
          <label htmlFor="raf-reviewedAt">검토일</label>
          <input
            id="raf-reviewedAt"
            type="date"
            value={value.reviewedAt}
            onChange={e => onChange({ reviewedAt: e.target.value })}
          />
        </div>

        <div className="raf-field">
          <label htmlFor="raf-reviewedBy">검토자</label>
          <input
            id="raf-reviewedBy"
            type="text"
            value={value.reviewedBy}
            onChange={e => onChange({ reviewedBy: e.target.value })}
            placeholder="예: 본사 안전팀장 김안전"
          />
        </div>

        <div className="raf-field raf-wide">
          <label htmlFor="raf-reviewComment">검토 의견</label>
          <textarea
            id="raf-reviewComment"
            value={value.reviewComment}
            onChange={e => onChange({ reviewComment: e.target.value })}
            placeholder="예: 원인 분석 적정. 대책 이행 후 사진 확인 필요."
          />
        </div>
      </div>

      <div className="raf-status">
        <span className={`raf-chip ${reviewDone ? 'is-done' : 'is-pending'}`}>
          {reviewDone ? '검토 완료' : '검토 대기'}
        </span>
        {showActionTracking && (
          <span className={`raf-chip ${actionDone ? 'is-done' : 'is-pending'}`}>
            {actionDone ? '대책 이행 완료' : '대책 이행 전'}
          </span>
        )}
      </div>

      {/* ---------- 재발방지 대책 이행 추적 ---------- */}
      {showActionTracking && (
        <>
          <h4 className="raf-section-title" style={{ marginTop: '1.25rem' }}>
            ✅ 재발방지 대책 이행
          </h4>
          <p className="raf-section-desc">
            대책을 누가 언제까지 마쳤는지 기록합니다. 완료일이 비어 있으면 &lsquo;이행 전&rsquo;으로
            집계됩니다.
          </p>

          <div className="raf-grid">
            <div className="raf-field">
              <label htmlFor="raf-actionOwner">이행 담당자</label>
              <input
                id="raf-actionOwner"
                type="text"
                value={value.actionOwner}
                onChange={e => onChange({ actionOwner: e.target.value })}
                placeholder="예: 현장 안전관리자 박안전"
              />
            </div>

            <div className="raf-field">
              <label htmlFor="raf-actionDueDate">완료 기한</label>
              <input
                id="raf-actionDueDate"
                type="date"
                value={value.actionDueDate}
                onChange={e => onChange({ actionDueDate: e.target.value })}
              />
            </div>

            <div className="raf-field">
              <label htmlFor="raf-actionDoneDate">완료일</label>
              <input
                id="raf-actionDoneDate"
                type="date"
                value={value.actionDoneDate}
                onChange={e => onChange({ actionDoneDate: e.target.value })}
              />
            </div>

            <div className="raf-field">
              <label htmlFor="raf-actionConfirmedBy">이행 확인자</label>
              <input
                id="raf-actionConfirmedBy"
                type="text"
                value={value.actionConfirmedBy}
                onChange={e => onChange({ actionConfirmedBy: e.target.value })}
                placeholder="예: 본사 안전팀"
              />
            </div>
          </div>
        </>
      )}
    </div>
  );
};

export default ReviewActionFields;
