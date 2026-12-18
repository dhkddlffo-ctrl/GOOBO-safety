import React, { useCallback, useEffect, useRef, useState } from 'react';
import './SplitEditor.css';

/**
 * 에디터 2분할 — 왼쪽 입력 폼 / 오른쪽 A4 실시간 미리보기
 *
 * - 미리보기는 **출력과 같은 서식 컴포넌트**를 그대로 그립니다.
 *   그래서 입력하는 즉시 인쇄물과 같은 모습을 확인할 수 있습니다.
 * - 화면에서는 패널 폭에 맞춰 `zoom` 으로 축소만 합니다(확대는 하지 않음).
 *   인쇄할 때는 zoom 을 1 로 되돌리고 폼 패널을 숨깁니다. (SplitEditor.css)
 * - 1180px 이하에서는 2분할 대신 [입력] / [미리보기] 탭으로 전환합니다.
 */

interface SplitEditorProps {
  /** 왼쪽 입력 폼 */
  form: React.ReactNode;
  /** 오른쪽 미리보기 (서식 원본) */
  preview: React.ReactNode;
  /** 미리보기 기준 폭(px). A4 = 794, A3 = 1123 */
  paperWidth?: number;
  /** 미리보기 머리글 (기본: 미리보기) */
  previewLabel?: string;
  /** 미리보기 머리글 오른쪽에 붙는 안내 */
  previewHint?: string;
}

type Pane = 'form' | 'pv';

const SplitEditor: React.FC<SplitEditorProps> = ({
  form,
  preview,
  paperWidth = 794,
  previewLabel = '미리보기',
  previewHint,
}) => {
  const pvRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pane, setPane] = useState<Pane>('form');

  /* 패널 폭에 맞춰 축소 배율을 계산합니다. (확대는 하지 않음) */
  const fit = useCallback(() => {
    const el = pvRef.current;
    if (!el) return;
    const avail = el.clientWidth - 24;
    if (avail <= 0) return;
    const next = Math.min(1, avail / paperWidth);
    setZoom(Number(next.toFixed(4)));
  }, [paperWidth]);

  useEffect(() => {
    fit();
    const el = pvRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => fit());
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit]);

  return (
    <div className={`edv is-${pane}`}>
      {/* 좁은 화면 전용 탭 */}
      <div className="edv-tabs" role="tablist" aria-label="편집 화면 선택">
        <button
          type="button"
          role="tab"
          aria-selected={pane === 'form'}
          className={`edv-tab${pane === 'form' ? ' is-active' : ''}`}
          onClick={() => setPane('form')}
        >
          입력
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={pane === 'pv'}
          className={`edv-tab${pane === 'pv' ? ' is-active' : ''}`}
          onClick={() => {
            setPane('pv');
            /* 탭이 보이는 상태에서 폭이 확정된 뒤 다시 맞춥니다. */
            window.setTimeout(fit, 40);
          }}
        >
          미리보기
        </button>
      </div>

      {/* ---------------- 좌: 입력 ---------------- */}
      <section className="edv-form" aria-label="입력">
        {form}
      </section>

      {/* ---------------- 우: 미리보기 ---------------- */}
      <section className="edv-pv" aria-label="미리보기">
        <div className="edv-pv-head">
          <span className="edv-pv-title">{previewLabel}</span>
          {previewHint && <span className="edv-pv-hint">{previewHint}</span>}
          <span className="edv-pv-zoom">{Math.round(zoom * 100)}%</span>
        </div>
        <div className="edv-pv-body" ref={pvRef}>
          <div className="edv-paper" style={{ zoom }}>
            <div className="edv-paper-inner" style={{ width: `${paperWidth}px` }}>
              {preview}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
};

export default SplitEditor;
