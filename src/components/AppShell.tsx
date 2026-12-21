import React, { createContext, useCallback, useEffect, useMemo, useState } from 'react';
import Icon, { IconName } from './Icon';
import './AppShell.css';

/**
 * 앱 셸 — 왼쪽 사이드바 + 본문 + (좁은 화면) 하단 4버튼 바
 *
 * 배치 아이디어만 참고한 자체 구현입니다. (클래스 접두사 ps- 로 격리)
 * - 색은 이 앱의 토큰(--navy/--canvas/--blue)을 그대로 씁니다.
 * - 인쇄할 때는 사이드바·상단바·하단바를 모두 숨깁니다. (AppShell.css)
 */

export interface ShellNavItem {
  /** 이동할 페이지 키 (App.tsx 의 Page 값) */
  key: string;
  label: string;
  icon: IconName;
  badge?: number;
}

export interface ShellGroup {
  title: string;
  items: ShellNavItem[];
}

/** 좁은 화면 하단 4버튼 */
const BOTTOM_ITEMS: ShellNavItem[] = [
  { key: 'home', label: '홈', icon: 'home' },
  { key: 'hq', label: '게시판', icon: 'megaphone' },
  { key: 'documents', label: '현장문서', icon: 'folder' },
  { key: 'admin', label: '관리자', icon: 'shield' },
];

/**
 * 사이드바 메뉴 슬롯 — 현장 상세처럼 "그 화면 전용 메뉴"가 있는 페이지가
 * 자기 메뉴를 앱 사이드바 안에 넣을 수 있게 합니다. (createPortal 이용)
 */
export interface ShellSlot {
  /** 사이드바 안 슬롯 요소 (아직 마운트 전이면 null) */
  menu: HTMLElement | null;
  /** 좁은 화면 drawer 를 닫습니다 */
  closeDrawer: () => void;
}

export const ShellSlotContext = createContext<ShellSlot>({ menu: null, closeDrawer: () => {} });

interface AppShellProps {
  groups: ShellGroup[];
  currentPage: string;
  onNavigate: (page: string) => void;
  isLoggedIn: boolean;
  userName: string;
  authReady: boolean;
  onLoginClick: () => void;
  onLogout: () => void;
  children: React.ReactNode;
}

const AppShell: React.FC<AppShellProps> = ({
  groups,
  currentPage,
  onNavigate,
  isLoggedIn,
  userName,
  authReady,
  onLoginClick,
  onLogout,
  children,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [slotEl, setSlotEl] = useState<HTMLDivElement | null>(null);
  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const slotValue = useMemo(() => ({ menu: slotEl, closeDrawer }), [slotEl, closeDrawer]);

  /* 사이드바로 이동하면 drawer 를 닫습니다. */
  useEffect(() => {
    setDrawerOpen(false);
  }, [currentPage]);

  /* drawer 가 열려 있으면 ESC 로 닫습니다. */
  useEffect(() => {
    if (!drawerOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  const go = (page: string) => {
    setDrawerOpen(false);
    onNavigate(page);
  };

  const authBlock = isLoggedIn ? (
    <div className="ps-user">
      <span className="admin-badge" title="관리자로 로그인됨">
        <Icon name="shield" size={13} />
        {userName || '관리자'}
      </span>
      <button type="button" className="ps-auth-btn" onClick={onLogout}>
        로그아웃
      </button>
    </div>
  ) : (
    <button
      type="button"
      className="btn-login ps-login-btn"
      onClick={onLoginClick}
      disabled={!authReady}
    >
      관리자 로그인
    </button>
  );

  return (
    <ShellSlotContext.Provider value={slotValue}>
    <div className="ps-app">
      {/* ---------- 사이드바 ---------- */}
      <aside className={`ps-side${drawerOpen ? ' is-open' : ''}`} aria-label="주 메뉴">
        <button type="button" className="ps-brand" onClick={() => go('home')}>
          <span className="ps-brand-mark" aria-hidden="true" />
          <span className="ps-brand-text">
            <strong>구보공영(주)</strong>
            <span>현장 안전관리</span>
          </span>
        </button>

        <nav className="ps-nav">
          {/* 이 화면 전용 메뉴가 들어오는 자리 (없으면 비어 있음) */}
          <div className="ps-slot" ref={setSlotEl} />
          {groups.map(group => (
            <div key={group.title} className="ps-group">
              <span className="ps-group-title">{group.title}</span>
              {group.items.map(item => {
                const active = currentPage === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    className={`ps-item${active ? ' is-active' : ''}`}
                    onClick={() => go(item.key)}
                    aria-current={active ? 'page' : undefined}
                  >
                    <Icon name={item.icon} size={16} />
                    <span className="ps-item-label">{item.label}</span>
                    {!!item.badge && item.badge > 0 && (
                      <span className="ps-item-badge">{item.badge}</span>
                    )}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="ps-side-foot">{authBlock}</div>
      </aside>

      {/* 좁은 화면 drawer 뒤 어두운 막 */}
      {drawerOpen && (
        <button
          type="button"
          className="ps-scrim"
          aria-label="메뉴 닫기"
          onClick={() => setDrawerOpen(false)}
        />
      )}

      {/* ---------- 좁은 화면 상단바 ---------- */}
      <header className="ps-topbar">
        <button
          type="button"
          className="ps-burger"
          onClick={() => setDrawerOpen(true)}
          aria-label="메뉴 열기"
        >
          <Icon name="menu" size={20} />
        </button>
        <span className="ps-topbar-title">구보공영(주)</span>
        {isLoggedIn ? (
          <span className="ps-topbar-user">{userName || '관리자'}</span>
        ) : (
          <button
            type="button"
            className="ps-topbar-login"
            onClick={onLoginClick}
            disabled={!authReady}
          >
            로그인
          </button>
        )}
      </header>

      {/* ---------- 본문 ---------- */}
      <main className="app-main">{children}</main>

      {/* ---------- 좁은 화면 하단 4버튼 ---------- */}
      <nav className="ps-bnav" aria-label="바로 가기">
        {BOTTOM_ITEMS.map(item => {
          const active = currentPage === item.key;
          return (
            <button
              key={item.key}
              type="button"
              className={`ps-bnav-btn${active ? ' is-active' : ''}`}
              onClick={() => go(item.key)}
              aria-current={active ? 'page' : undefined}
            >
              <Icon name={item.icon} size={20} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
    </ShellSlotContext.Provider>
  );
};

export default AppShell;
