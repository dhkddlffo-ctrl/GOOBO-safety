import React, { useEffect, useState } from 'react';
import { AccidentCase, CauseCategory, ReviewStatus, VictimEmployerType } from '../types';
import { updateAccidentCase } from '../utils/storage';
import { getCaseKind } from '../utils/diseaseOpinion';
import { formatDateTimeKo } from '../utils/accidentReport';
import { CAUSE_CATEGORIES, VICTIM_EMPLOYERS } from '../utils/accidentMetrics';
import ReviewActionFields, { ReviewActionValue } from './ReviewActionFields';
import './AccidentReviewDialog.css';

interface AccidentReviewDialogProps {
  /** 검토·분석을 기록할 사고사례 */
  accident: AccidentCase;
  onClose: () => void;
  /** 저장 후 (목록 갱신용) */
  onSaved: () => void;
}

/**
 * 경향분석 · 경영자 검토 · 재발방지 대책 이행 입력
 *
 * 사고사례 **제출 서식에서는 이 항목을 받지 않습니다.**
 * 사례가 접수되어 목록에 쌓인 뒤, 안전관리 담당자가 통합 목록에서 기록합니다.
 *
 * · 업무상 사고 — 원인 분류 · 피해자 소속 · 재해일수 · 검토 판정 · 대책 이행
 * · 업무상 질병 — 검토 판정만 (질병은 원인 분류·재해일수·대책 이행 항목이 없음)
 */
const AccidentReviewDialog: React.FC<AccidentReviewDialogProps> = ({
  accident,
  onClose,
  onSaved,
}) => {
  const isSick = getCaseKind(accident) === '질병';

  /* ---- 경향분석 입력값 (업무상 사고만) ---- */
  const [causeCategory, setCauseCategory] = useState<'' | CauseCategory>(
    accident.causeCategory ?? '',
  );
  const [victimEmployer, setVictimEmployer] = useState<'' | VictimEmployerType>(
    accident.victimEmployer ?? '',
  );
  const [victimCompanyName, setVictimCompanyName] = useState(accident.victimCompanyName ?? '');
  const [lostDays, setLostDays] = useState(
    accident.lostDays != null ? String(accident.lostDays) : '',
  );
  const [hospitalDays, setHospitalDays] = useState(
    accident.hospitalDays != null ? String(accident.hospitalDays) : '',
  );

  /* ---- 경영자 검토 · 대책 이행 ---- */
  const [reviewAction, setReviewAction] = useState<ReviewActionValue>(() => ({
    reviewStatus: (accident.reviewStatus ?? '미검토') as ReviewStatus,
    reviewedAt: accident.reviewedAt ?? '',
    reviewedBy: accident.reviewedBy ?? '',
    reviewComment: accident.reviewComment ?? '',
    actionOwner: accident.actionOwner ?? '',
    actionDueDate: accident.actionDueDate ?? '',
    actionDoneDate: accident.actionDoneDate ?? '',
    actionConfirmedBy: accident.actionConfirmedBy ?? '',
  }));
  const patchReviewAction = (patch: Partial<ReviewActionValue>) =>
    setReviewAction(prev => ({ ...prev, ...patch }));

  const [notice, setNotice] = useState('');

  /* ESC 로 닫기 */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const title = isSick
    ? accident.diseaseOpinion?.diseaseName?.trim() || accident.location
    : accident.accidentType;

  const handleSave = () => {
    const patch: Partial<AccidentCase> = {
      reviewStatus: reviewAction.reviewStatus,
      reviewedAt: reviewAction.reviewedAt || undefined,
      reviewedBy: reviewAction.reviewedBy.trim() || undefined,
      reviewComment: reviewAction.reviewComment.trim() || undefined,
    };

    if (isSick) {
      /* 질병은 재발방지 대책 이행 추적 항목이 없습니다. */
      patch.actionOwner = undefined;
      patch.actionDueDate = undefined;
      patch.actionDoneDate = undefined;
      patch.actionConfirmedBy = undefined;
    } else {
      patch.causeCategory = (causeCategory || undefined) as CauseCategory | undefined;
      patch.victimEmployer = (victimEmployer || undefined) as VictimEmployerType | undefined;
      patch.victimCompanyName =
        victimEmployer === '협력사' ? victimCompanyName.trim() || undefined : undefined;
      patch.lostDays = lostDays.trim() ? Number(lostDays) : undefined;
      patch.hospitalDays = hospitalDays.trim() ? Number(hospitalDays) : undefined;
      patch.actionOwner = reviewAction.actionOwner.trim() || undefined;
      patch.actionDueDate = reviewAction.actionDueDate || undefined;
      patch.actionDoneDate = reviewAction.actionDoneDate || undefined;
      patch.actionConfirmedBy = reviewAction.actionConfirmedBy.trim() || undefined;
    }

    updateAccidentCase(accident.id, patch);
    setNotice('저장했습니다.');
    onSaved();
    onClose();
  };

  return (
    <div
      className="ard-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="경향분석 · 경영자 검토"
    >
      <div className="ard-modal">
        {/* ---------- 머리글 ---------- */}
        <div className="ard-head">
          <div>
            <h3 className="ard-title">{isSick ? '🔍 경영자 검토' : '📊 경향분석 · 경영자 검토'}</h3>
            <p className="ard-sub">
              <span className={`ard-kind-badge${isSick ? ' is-disease' : ' is-accident'}`}>
                {isSick ? '질병' : '사고'}
              </span>
              <b>{accident.siteName}</b>
              {' · '}
              {formatDateTimeKo(accident.accidentDate)}
              {' · '}
              {title}
              {accident.victimName ? ` · ${accident.victimName}` : ''}
            </p>
          </div>
          <button type="button" className="ard-close" onClick={onClose} aria-label="닫기">
            ✕
          </button>
        </div>

        {/* ---------- 본문 ---------- */}
        <div className="ard-body">
          {isSick ? (
            <p className="ard-note">
              업무상 질병 사례는 <b>원인 분류 · 재해일수 · 대책 이행</b> 항목이 없습니다. 검토
              판정만 기록합니다.
            </p>
          ) : (
            <div className="ard-section">
              <h4 className="ard-section-title">📊 경향분석 항목</h4>
              <p className="ard-section-desc">
                비워 두면 &lsquo;미분류&rsquo;로 집계됩니다. 휴업일수는 강도율 산출에 쓰입니다.
              </p>

              <div className="ard-grid">
                <div className="ard-field">
                  <label htmlFor="ard-causeCategory">원인 분류</label>
                  <select
                    id="ard-causeCategory"
                    value={causeCategory}
                    onChange={e => setCauseCategory(e.target.value as '' | CauseCategory)}
                  >
                    <option value="">선택 안 함 (미분류)</option>
                    {CAUSE_CATEGORIES.filter(value => value !== '미분류').map(value => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                  <p className="ard-hint">인적 · 물적 · 환경적 · 관리적 (4M1E)</p>
                </div>

                <div className="ard-field">
                  <label htmlFor="ard-victimEmployer">피해자 소속</label>
                  <select
                    id="ard-victimEmployer"
                    value={victimEmployer}
                    onChange={e => setVictimEmployer(e.target.value as '' | VictimEmployerType)}
                  >
                    <option value="">선택 안 함</option>
                    {VICTIM_EMPLOYERS.map(value => (
                      <option key={value} value={value}>
                        {value}
                      </option>
                    ))}
                  </select>
                </div>

                {victimEmployer === '협력사' && (
                  <div className="ard-field ard-reveal">
                    <label htmlFor="ard-victimCompanyName">협력사명</label>
                    <input
                      id="ard-victimCompanyName"
                      type="text"
                      value={victimCompanyName}
                      onChange={e => setVictimCompanyName(e.target.value)}
                      placeholder="예: 대한설비(주)"
                    />
                  </div>
                )}

                <div className="ard-field">
                  <label htmlFor="ard-lostDays">휴업일수</label>
                  <input
                    id="ard-lostDays"
                    type="number"
                    min={0}
                    value={lostDays}
                    onChange={e => setLostDays(e.target.value)}
                    placeholder="예: 14"
                  />
                </div>

                <div className="ard-field">
                  <label htmlFor="ard-hospitalDays">입원일수</label>
                  <input
                    id="ard-hospitalDays"
                    type="number"
                    min={0}
                    value={hospitalDays}
                    onChange={e => setHospitalDays(e.target.value)}
                    placeholder="예: 7"
                  />
                </div>
              </div>
            </div>
          )}

          <ReviewActionFields
            value={reviewAction}
            onChange={patchReviewAction}
            showActionTracking={!isSick}
          />
        </div>

        {/* ---------- 버튼 ---------- */}
        <div className="ard-actions">
          {notice && <span className="ard-saved">{notice}</span>}
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            취소
          </button>
          <button type="button" className="btn btn-primary" onClick={handleSave}>
            💾 저장
          </button>
        </div>
      </div>
    </div>
  );
};

export default AccidentReviewDialog;
