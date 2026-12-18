import React, { useMemo, useState, useEffect } from 'react';
import { getSites } from '../utils/storage';
import { Site } from '../types';
import {
  countNewHqPosts,
  formatHqDate,
  getActiveHqPosts,
  getPendingAckPosts,
  getRecentHqPosts,
  HQ_CHANGED_EVENT,
  resolveHqCategoryMeta,
  summarizeAcks,
} from '../utils/hqStorage';
import { getDocuments } from '../utils/documentStorage';
import Icon, { IconName } from '../components/Icon';
import './HomePage.css';

interface HomePageProps {
  onNavigate: (page: string, siteId?: number) => void;
}

/** 빠른 이동 칩 (히어로 아래 칩 줄) */
interface QuickAction {
  page: string;
  title: string;
  desc: string;
  icon: IconName;
  tone: 'red' | 'blue' | 'amber' | 'gold' | 'slate' | 'ink';
}

const QUICK_ACTIONS: QuickAction[] = [
  {
    page: 'work-stop',
    title: '작업중지권 행사',
    desc: '급박한 위험 발견 시 즉시 신고',
    icon: 'shield',
    tone: 'red',
  },
  {
    page: 'suggestion',
    title: '건의사항 제출',
    desc: '현장 개선사항을 제안',
    icon: 'bulb',
    tone: 'blue',
  },
  {
    page: 'accident-case',
    title: '사고사례 제출',
    desc: '안전 사고 사례 공유',
    icon: 'alert',
    tone: 'amber',
  },
  {
    page: 'hq',
    title: '본사 게시판',
    desc: '공지 · 매뉴얼 · 양식 배포',
    icon: 'megaphone',
    tone: 'gold',
  },
  {
    page: 'documents',
    title: '현장문서',
    desc: '도면 · 계약서 · 점검표 조회',
    icon: 'folder',
    tone: 'slate',
  },
  {
    page: 'admin',
    title: '관리자 대시보드',
    desc: '전체 현황 조회 (로그인 필요)',
    icon: 'chart',
    tone: 'ink',
  },
];

const HomePage: React.FC<HomePageProps> = ({ onNavigate }) => {
  const [sites, setSites] = useState<Site[]>([]);
  const [newHqCount, setNewHqCount] = useState(0);
  const [pendingAcks, setPendingAcks] = useState(0);
  const [hqTotal, setHqTotal] = useState(0);
  const [ackRate, setAckRate] = useState(0);
  const [recentPosts, setRecentPosts] = useState<ReturnType<typeof getRecentHqPosts>>([]);
  const [docCounts, setDocCounts] = useState<Record<number, number>>({});

  useEffect(() => {
    const savedSites = getSites();
    const active = savedSites.filter(s => s.status === 'active');
    setSites(active);

    /** 문서보관함 건수 (현장별) */
    const countDocs = () => {
      const map: Record<number, number> = {};
      getDocuments().forEach(d => {
        map[d.siteId] = (map[d.siteId] ?? 0) + 1;
      });
      setDocCounts(map);
    };
    countDocs();

    /* 본사 게시판 요약
       - 새 소식 : 마지막 열람 이후 등록된 글
       - 필독 미확인 : 현장 한 곳이라도 확인하지 않은 필독 글 (글 단위로 중복 제거)
       - 평균 확인률 : 필독 글들의 현장 확인률 평균 */
    const sync = () => {
      setNewHqCount(countNewHqPosts());
      const activePosts = getActiveHqPosts();
      setHqTotal(activePosts.length);
      setRecentPosts(getRecentHqPosts(5));

      const pending = new Set<string>();
      active.forEach(site => getPendingAckPosts(site.id).forEach(p => pending.add(p.id)));
      setPendingAcks(pending.size);

      const ackPosts = activePosts.filter(p => p.requireAck);
      if (ackPosts.length === 0) {
        setAckRate(0);
      } else {
        const sum = ackPosts.reduce((acc, p) => acc + summarizeAcks(p, active).rate, 0);
        setAckRate(Math.round(sum / ackPosts.length));
      }
    };
    sync();

    window.addEventListener(HQ_CHANGED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(HQ_CHANGED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  const today = useMemo(() => {
    const d = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}. ${pad(d.getMonth() + 1)}. ${pad(d.getDate())}`;
  }, []);

  const hasAlarm = pendingAcks > 0 || newHqCount > 0;

  return (
    <div className="hs-page">
      <div className="hs-wrap">
        {/* ---------- 히어로 (현황 헤더 + KPI 띠) ---------- */}
        <section className="hs-hero">
          <div className="hs-hero-main">
            <span className="hs-hero-eyebrow">구보공영(주) 안전보건</span>
            <h1 className="hs-hero-title">현장 안전 관리 시스템</h1>
            <p className="hs-hero-sub">
              근로자 여러분의 목소리를 듣습니다. 안전한 작업환경을 위해 함께 노력하겠습니다.
            </p>
          </div>
          <span className="hs-hero-date">{today}</span>

          <div className="hs-hero-stats">
            <div className="hs-stat">
              <span className="hs-stat-label">진행 현장</span>
              <span className="hs-stat-value">
                {sites.length}
                <em>개</em>
              </span>
            </div>
            <div className="hs-stat">
              <span className="hs-stat-label">본사 자료</span>
              <span className="hs-stat-value">
                {hqTotal}
                <em>건</em>
              </span>
            </div>
            <div className="hs-stat">
              <span className="hs-stat-label">필독 미확인</span>
              <span className={`hs-stat-value${pendingAcks > 0 ? ' is-alert' : ''}`}>
                {pendingAcks}
                <em>건</em>
              </span>
            </div>
            <div className="hs-stat">
              <span className="hs-stat-label">필독 평균 확인률</span>
              <span className={`hs-stat-value${ackRate < 100 ? ' is-warn' : ' is-ok'}`}>
                {ackRate}
                <em>%</em>
              </span>
            </div>
          </div>
        </section>

        {/* ---------- 빠른 이동 칩 ---------- */}
        <div className="hs-hchips" role="group" aria-label="빠른 이동">
          {QUICK_ACTIONS.map(action => (
            <button
              key={action.page}
              type="button"
              className={`hs-chip tone-${action.tone}`}
              onClick={() => onNavigate(action.page)}
              title={action.desc}
            >
              <span className="hs-chip-icon">
                <Icon name={action.icon} size={15} />
              </span>
              <span className="hs-chip-label">{action.title}</span>
              {action.page === 'hq' && newHqCount > 0 && (
                <span className="hs-chip-badge">{newHqCount}</span>
              )}
            </button>
          ))}
        </div>

        {/* ---------- 필독 알림 ---------- */}
        {hasAlarm && (
          <button type="button" className="hs-notice" onClick={() => onNavigate('hq')}>
            <span className="hs-notice-icon">
              <Icon name="bell" size={18} />
            </span>
            <span className="hs-notice-text">
              <strong>본사 게시판 확인이 필요합니다</strong>
              <span>
                {pendingAcks > 0 && `확인하지 않은 필독 자료 ${pendingAcks}건`}
                {pendingAcks > 0 && newHqCount > 0 && ' · '}
                {newHqCount > 0 && `새 소식 ${newHqCount}건`}
              </span>
            </span>
            <span className="hs-notice-go">
              바로가기
              <Icon name="chevron-right" size={15} />
            </span>
          </button>
        )}

        {/* ---------- 진행 중인 현장 (카드) ---------- */}
        <div className="hs-shd">
          <div className="hs-shd-text">
            <h2 className="hs-shd-title">진행 중인 현장</h2>
            <p className="hs-shd-sub">카드를 선택하면 현장정보와 문서보관함으로 이동합니다.</p>
          </div>
          <span className="hs-count-chip">{sites.length}개 현장</span>
        </div>

        {sites.length === 0 ? (
          <div className="hs-empty">등록된 현장이 없습니다.</div>
        ) : (
          <div className="hs-cards">
            {sites.map(site => (
              <button
                key={site.id}
                type="button"
                className="hs-card"
                onClick={() => {
                  sessionStorage.setItem('selectedSiteId', site.id.toString());
                  onNavigate('site-detail', site.id);
                }}
              >
                <span className="hs-card-top">
                  <span className="hs-card-icon">
                    <Icon name="building" size={17} />
                  </span>
                  <span className="hs-card-status">운영중</span>
                </span>
                <strong className="hs-card-name">{site.name}</strong>
                <span className="hs-card-loc">{site.location || '소재지 미등록'}</span>
                <span className="hs-card-foot">
                  <span className="hs-card-doc">
                    보관문서 <strong>{docCounts[site.id] ?? 0}</strong>건
                  </span>
                  <span className="hs-card-go">
                    <Icon name="chevron-right" size={16} />
                  </span>
                </span>
              </button>
            ))}
          </div>
        )}

        {/* ---------- 본사 소식 (리스트) ---------- */}
        <div className="hs-shd">
          <div className="hs-shd-text">
            <h2 className="hs-shd-title">본사 소식</h2>
            <p className="hs-shd-sub">본사에서 최근 배포한 자료입니다.</p>
          </div>
          <button type="button" className="hs-text-btn" onClick={() => onNavigate('hq')}>
            전체 보기
            <Icon name="chevron-right" size={14} />
          </button>
        </div>

        <div className="hs-list">
          {recentPosts.length === 0 ? (
            <div className="hs-list-empty">
              <span className="hs-list-empty-icon">
                <Icon name="megaphone" size={20} />
              </span>
              <span>아직 배포된 본사 자료가 없습니다.</span>
            </div>
          ) : (
            recentPosts.map(post => {
              const meta = resolveHqCategoryMeta(post.category);
              return (
                <button
                  key={post.id}
                  type="button"
                  className="hs-row"
                  onClick={() => onNavigate('hq')}
                >
                  <span className="hs-row-cat" style={{ color: meta.color }}>
                    {post.category}
                  </span>
                  <span className="hs-row-title">
                    {post.pinned && (
                      <span className="hs-row-pin">
                        <Icon name="pin" size={13} />
                      </span>
                    )}
                    {post.title}
                  </span>
                  <span className="hs-row-ver">{post.version}</span>
                  <span className="hs-row-date">{formatHqDate(post.createdAt)}</span>
                </button>
              );
            })
          )}
        </div>

        {/* ---------- 하단 정보 ---------- */}
        <section className="hs-info">
          <div className="hs-info-card">
            <h3 className="hs-info-title">
              <Icon name="phone" size={16} />
              긴급 연락처
            </h3>
            <div className="hs-contact">
              <span>안전팀</span>
              <strong>070-8233-3214</strong>
            </div>
            <div className="hs-contact">
              <span>본사</span>
              <strong>02-3444-0411</strong>
            </div>
            <a
              className="hs-kakao"
              href="https://open.kakao.com/o/s8fVw05h"
              target="_blank"
              rel="noopener noreferrer"
            >
              <span className="hs-kakao-icon">
                <Icon name="message" size={17} />
              </span>
              <span className="hs-kakao-body">
                <strong>안전팀장과 1:1 소통방</strong>
                <span>카카오톡으로 바로 상담</span>
              </span>
              <Icon name="chevron-right" size={15} />
            </a>
          </div>

          <div className="hs-info-card">
            <h3 className="hs-info-title">
              <Icon name="lock" size={16} />
              개인정보 처리방침
            </h3>
            <p className="hs-info-text">
              제출하신 정보는 안전관리 목적으로만 사용되며, 관련 법령에 따라 안전하게 보호됩니다.
            </p>
          </div>
        </section>
      </div>
    </div>
  );
};

export default HomePage;
