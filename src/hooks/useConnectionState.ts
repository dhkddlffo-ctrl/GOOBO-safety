/**
 * 오프라인 감지 (설계서 §9 위험 1 대응)
 *
 * 전면 서버(④-나)를 선택했으므로 인터넷이 없으면 서류 작성·조회·업로드가 모두 불가합니다.
 * 그런데 아무 안내 없이 흰 화면만 뜨면 현장 직원은 "고장났다"고 판단합니다.
 *
 * 그래서 이 모듈은
 *   1) navigator.onLine + online/offline 이벤트로 상태를 알리고
 *   2) 서버 모드일 때만 차단 안내를 띄우며
 *   3) 로컬 모드(서버 없음)에서는 아무 것도 막지 않습니다
 *      — 지금은 서버가 없어도 앱이 완전히 동작하므로 막을 이유가 없습니다.
 */

import { useEffect, useState } from 'react';
import { currentMode, detectMode, type AppMode } from '../utils/apiClient';

export interface ConnectionState {
  /** 브라우저가 온라인이라고 보고하는가 */
  online: boolean;
  /** 서버 확인 결과 (null = 확인 중) */
  mode: AppMode | null;
  /** 서버 모드인데 오프라인 → 차단해야 함 */
  blocked: boolean;
  /** 사용자가 '다시 확인'을 누를 때 호출 */
  recheck: () => void;
}

export const useConnectionState = (): ConnectionState => {
  const [online, setOnline] = useState<boolean>(() =>
    typeof navigator === 'undefined' ? true : navigator.onLine,
  );
  const [mode, setMode] = useState<AppMode | null>(() => currentMode());

  useEffect(() => {
    let alive = true;

    const refreshMode = async (force = false) => {
      const next = await detectMode(force);
      if (alive) setMode(next);
    };

    /* 최초 확인 */
    void refreshMode(false);

    const handleOnline = () => {
      setOnline(true);
      /* 다시 연결되면 서버가 살아났는지 재확인합니다. */
      void refreshMode(true);
    };
    const handleOffline = () => setOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      alive = false;
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const recheck = () => {
    setOnline(typeof navigator === 'undefined' ? true : navigator.onLine);
    void detectMode(true).then(setMode);
  };

  /*
   * 차단 조건: 서버 모드 + 오프라인.
   * 로컬 모드에서는 절대 막지 않습니다 — 서버가 없는 지금이 정상 상태입니다.
   */
  const blocked = mode === 'server' && !online;

  return { online, mode, blocked, recheck };
};
