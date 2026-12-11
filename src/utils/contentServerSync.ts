/**
 * 게시글 · 현장정보 · 안전조직도의 서버 연동 (2단계)
 *
 * 왜 필요한가:
 *   현장 목록·계정·감사 로그는 이미 D1 로 옮겼는데, 아래 세 가지는 아직
 *   브라우저 저장소에만 있어서 **한 PC 에서 쓴 내용이 다른 PC 에서 보이지 않았습니다.**
 *     · 본사 게시판 글      (gubo_hq_posts)
 *     · 현장별 기본정보      (gubo_site_info)
 *     · 현장별 안전조직도    (gubo_org_charts)
 *
 *   현장 목록과 같은 방식(거울/미러링)으로 맞춥니다.
 *     읽기 → 서버에서 받아 **LocalStorage 사본에 채운 뒤** 기존 동기 함수로 읽습니다.
 *     쓰기 → 기존처럼 LocalStorage 를 먼저 고치고, **서버에도 같이 반영**합니다.
 *
 *   이러면 화면 코드는 거의 그대로 두고, 서버가 있으면 여러 PC 가 같은 자료를 봅니다.
 *
 * ⚠️ 이 모듈은 저장소 모듈(siteInfoStorage 등)을 **import 하지 않습니다.**
 *    저장소 쪽에서 이 모듈을 부르기 때문에, 반대로 부르면 순환 참조가 됩니다.
 *    그래서 LocalStorage 키를 여기서 직접 다룹니다.
 *
 * ⚠️ 서버 모드가 아니면 아무 것도 하지 않습니다. (기존 로컬 동작 보존)
 * ⚠️ 첨부 '본문'(파일)은 아직 공유되지 않습니다. R2 를 켠 뒤 별도 단계에서 붙입니다.
 */

import type { HqPost, SiteInfo, SiteOrgChart } from '../types';
import { apiRequest, isServerMode, type ServerSite } from './apiClient';

/* 저장소 키 — 각 storage 모듈과 같은 값을 씁니다. */
const SITE_INFO_KEY = 'gubo_site_info';
const ORG_KEY = 'gubo_org_charts';
const POSTS_KEY = 'gubo_hq_posts';

/* hqStorage 의 HQ_CHANGED_EVENT 와 같은 이름 (순환 참조를 피하려고 여기서 정의) */
const HQ_CHANGED_EVENT = 'gubo:hq-changed';

type JsonMap = Record<string, unknown>;

const readMap = (key: string): JsonMap => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as JsonMap) : {};
  } catch {
    return {};
  }
};

const writeMap = (key: string, map: JsonMap): void => {
  try {
    localStorage.setItem(key, JSON.stringify(map));
  } catch {
    /* 용량 초과 등 — 화면은 메모리 사본으로 계속 동작합니다. */
  }
};

const readArray = <T>(key: string): T[] => {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
};

/* ------------------------------------------------------------------ */
/* 쓰기 — 실패해도 화면을 막지 않습니다 (로컬 사본이 이미 저장됨)          */
/* ------------------------------------------------------------------ */

/** 현장 기본정보 저장 */
export const pushSiteInfo = async (info: SiteInfo): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean }>(`/api/sites/${info.siteId}/info`, {
      method: 'PUT',
      body: JSON.stringify({ data: info, siteName: info.siteName }),
    });
    return true;
  } catch {
    return false;
  }
};

/** 안전조직도 저장 */
export const pushOrgChart = async (chart: SiteOrgChart): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean }>(`/api/sites/${chart.siteId}/org`, {
      method: 'PUT',
      body: JSON.stringify({ data: chart, siteName: chart.siteName }),
    });
    return true;
  } catch {
    return false;
  }
};

/** 안전조직도 삭제 (기본 서식으로 되돌림) */
export const pushOrgChartDelete = async (siteId: number): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean }>(`/api/sites/${siteId}/org`, { method: 'DELETE' });
    return true;
  } catch {
    return false;
  }
};

/** 게시글 등록·수정 (같은 id 면 덮어씁니다) */
export const pushHqPost = async (post: HqPost, archiveOthers = false): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean; id: string }>('/api/posts', {
      method: 'POST',
      body: JSON.stringify({ ...post, archiveOthers }),
    });
    return true;
  } catch {
    return false;
  }
};

/** 게시글 부분 수정 */
export const pushHqPostPatch = async (
  id: string,
  patch: Partial<HqPost>,
): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean }>(`/api/posts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ patch }),
    });
    return true;
  } catch {
    return false;
  }
};

/** 조회수 +1 */
export const pushHqPostView = async (id: string): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean }>(`/api/posts/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ views: 1 }),
    });
    return true;
  } catch {
    return false;
  }
};

/** 게시글 삭제 (서버는 소프트 삭제) */
export const pushHqPostDelete = async (id: string): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean }>(`/api/posts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    return true;
  } catch {
    return false;
  }
};

/* ------------------------------------------------------------------ */
/* 읽기 — 로그인·앱 시작 때 서버 사본을 LocalStorage 에 채웁니다          */
/*                                                                     */
/* ⚠️ 여기서 '덮어쓰기'를 하면 큰일 납니다.                              */
/*    서버 D1 이 아직 비어 있는데 덮어쓰면, 이 PC 에만 있던 기존 자료    */
/*    (게시글·현장정보·조직도)가 통째로 사라집니다.                       */
/*    그래서 처음 한 번은 **이 PC 의 자료를 서버로 올리고(이전)**,        */
/*    그 다음부터는 서버 자료를 기준으로 맞춥니다.                       */
/* ------------------------------------------------------------------ */

/** 이 PC 의 자료를 서버로 한 번 올렸는지 기억하는 표시 (영역별로 따로) */
const MIGRATED_POSTS_KEY = 'gubo_content_migrated_posts';
const MIGRATED_SITES_KEY = 'gubo_content_migrated_sites';

const needsMigration = (key: string): boolean => {
  try {
    return localStorage.getItem(key) !== '1';
  } catch {
    return false;
  }
};

const markMigrated = (key: string): void => {
  try {
    localStorage.setItem(key, '1');
  } catch {
    /* 저장 실패 — 다음 로그인에 다시 시도합니다. */
  }
};

/** 서버의 게시글 목록을 사본에 채웁니다. (없는 자료는 버리지 않고 합칩니다) */
const syncPosts = async (): Promise<boolean> => {
  let serverPosts: HqPost[];
  try {
    serverPosts = await apiRequest<HqPost[]>('/api/posts');
  } catch {
    return false;
  }
  if (!Array.isArray(serverPosts)) return false;

  const local = readArray<HqPost>(POSTS_KEY).filter(p => p && typeof p.id === 'string');
  const onServer = new Map(serverPosts.map(p => [p.id, p]));

  /* 처음 한 번 — 이 PC 에만 있는 글을 서버로 올립니다.
     (최고관리자가 아니면 거부되지만, 그래도 로컬 사본은 그대로 남습니다) */
  const localOnly = local.filter(p => !onServer.has(p.id));
  if (needsMigration(MIGRATED_POSTS_KEY) && localOnly.length > 0) {
    await Promise.all(
      localOnly.map(p =>
        apiRequest<{ ok: boolean }>('/api/posts', {
          method: 'POST',
          body: JSON.stringify({ ...p, archiveOthers: false }),
        }).catch(() => null),
      ),
    );
    markMigrated(MIGRATED_POSTS_KEY);
  }

  /* 서버 자료 + (아직 못 올린) 이 PC 자료를 합칩니다. */
  const merged = [...serverPosts];
  const mergedIds = new Set(merged.map(p => p.id));
  localOnly.forEach(p => {
    if (!mergedIds.has(p.id)) {
      merged.push(p);
      mergedIds.add(p.id);
    }
  });

  localStorage.setItem(POSTS_KEY, JSON.stringify(merged));
  window.dispatchEvent(new Event(HQ_CHANGED_EVENT));
  return true;
};

/** 서버의 현장별 기본정보·조직도를 사본에 채웁니다. */
const syncSiteDetails = async (): Promise<boolean> => {
  let sites: ServerSite[];
  try {
    sites = await apiRequest<ServerSite[]>('/api/sites');
  } catch {
    return false;
  }
  if (!Array.isArray(sites) || sites.length === 0) return true;

  const infoMap = readMap(SITE_INFO_KEY);
  const orgMap = readMap(ORG_KEY);
  const migrate = needsMigration(MIGRATED_SITES_KEY);

  /* 16곳이라도 한 번에 병렬로 받습니다. (순차로 하면 로그인이 느려집니다) */
  await Promise.all(
    sites.map(async site => {
      const key = String(site.id);
      const [info, org] = await Promise.all([
        apiRequest<{ data?: unknown } | null>(`/api/sites/${site.id}/info`).catch(() => null),
        apiRequest<{ data?: unknown } | null>(`/api/sites/${site.id}/org`).catch(() => null),
      ]);

      if (info && info.data) {
        /* 서버에 있으면 서버가 기준입니다. */
        infoMap[key] = info.data;
      } else if (migrate && infoMap[key]) {
        /* 서버에 없고 이 PC 에만 있으면 → 서버로 올립니다. */
        await apiRequest<{ ok: boolean }>(`/api/sites/${site.id}/info`, {
          method: 'PUT',
          body: JSON.stringify({ data: infoMap[key], siteName: site.name }),
        }).catch(() => null);
      }

      if (org && org.data) {
        orgMap[key] = org.data;
      } else if (migrate && orgMap[key]) {
        await apiRequest<{ ok: boolean }>(`/api/sites/${site.id}/org`, {
          method: 'PUT',
          body: JSON.stringify({ data: orgMap[key], siteName: site.name }),
        }).catch(() => null);
      }
    }),
  );

  writeMap(SITE_INFO_KEY, infoMap);
  writeMap(ORG_KEY, orgMap);
  if (migrate) markMigrated(MIGRATED_SITES_KEY);
  return true;
};

/**
 * 게시글·현장정보·조직도를 서버 기준으로 채웁니다.
 * 로그인 직후와 앱 시작(세션 복원) 때 부릅니다.
 */
export const syncContentFromServer = async (): Promise<boolean> => {
  if (!isServerMode()) return false;
  const [posts, details] = await Promise.all([syncPosts(), syncSiteDetails()]);
  return posts || details;
};
