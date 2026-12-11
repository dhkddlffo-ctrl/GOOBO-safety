/**
 * 오프라인 차단 안내 (설계서 §9 위험 1)
 *
 * 전면 서버로 가면 인터넷이 없을 때 앱 전체가 동작하지 않습니다.
 * 그런데 아무 안내 없이 흰 화면만 보이면 현장 직원은 "고장났다"고 판단합니다.
 *
 * 이 컴포넌트는
 *   · 서버 모드 + 오프라인 일 때만 상단에 고정 배너를 띄웁니다.
 *   · 로컬 모드(서버 없음)에서는 아무 것도 띄우지 않습니다 — 지금이 정상 상태입니다.
 */

import React from 'react';
import { useConnectionState } from '../hooks/useConnectionState';
import './OfflineGuard.css';

const OfflineGuard: React.FC = () => {
  const { online, mode, blocked, recheck } = useConnectionState();

  if (!blocked) return null;

  return (
    <div className="offline-banner" role="alert" aria-live="assertive">
      <span className="offline-banner-icon" aria-hidden="true">
        📡
      </span>
      <div className="offline-banner-text">
        <strong>인터넷 연결이 끊겼습니다.</strong>
        <p>
          이 시스템은 서버에 자료를 보관하므로 연결 없이는 저장·조회가 되지 않습니다. 작성 중인
          내용은 화면에 남아 있으니, 연결이 회복된 뒤 다시 저장해 주세요.
        </p>
      </div>
      <button className="offline-banner-retry" onClick={recheck} disabled={!online && mode === 'server'}>
        다시 확인
      </button>
    </div>
  );
};

export default OfflineGuard;
