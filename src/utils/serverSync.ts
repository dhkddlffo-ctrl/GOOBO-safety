/**
 * 서버 모드 동기화
 *
 * 왜 필요한가:
 *   앱의 화면 코드는 지금까지 `getSites()` 처럼 **동기 함수**로 저장소를 읽습니다.
 *   그 호출이 28곳이라 전부 비동기로 바꾸면 화면 로직이 크게 흔들립니다.
 *
 *   그래서 방향을 이렇게 잡았습니다.
 *     읽기  → 서버에서 받아 **LocalStorage 사본에 채운 뒤** 기존 동기 함수로 읽습니다.
 *     쓰기  → 기존처럼 LocalStorage 를 먼저 고치고, **서버에도 같이 반영**합니다.
 *
 *   이러면 화면 코드는 그대로 두고, 서버가 있는 환경에서는
 *   자료가 D1 에 쌓이고 여러 PC 가 같은 목록을 봅니다.
 *
 * ⚠️ 서버 모드가 아니면(로컬 모드) 이 모듈의 함수는 **아무 것도 하지 않습니다.**
 *    지금까지의 동작을 건드리지 않기 위해서입니다.
 */

import type { Site } from '../types';
import { apiRequest, isServerMode, type ServerSite, type ServerUser } from './apiClient';
import { saveCompletedSites, saveSites } from './storage';

/** 서버 현장 → 앱 현장 */
const toSite = (row: ServerSite): Site => ({
  id: row.id,
  name: row.name,
  location: row.location,
  status: row.status,
  ...(row.completedAt ? { completedAt: row.completedAt } : {}),
});

/**
 * 서버의 현장 목록으로 **LocalStorage 사본을 맞춥니다.**
 * @returns 성공하면 true
 */
export const syncSitesFromServer = async (): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    const list = await apiRequest<ServerSite[]>('/api/sites');
    const active: Site[] = [];
    const completed: Site[] = [];
    list.forEach(row => {
      if (row.status === 'completed') completed.push(toSite(row));
      else active.push(toSite(row));
    });
    active.sort((a, b) => a.id - b.id);
    saveSites(active);
    saveCompletedSites(completed);
    return true;
  } catch {
    /* 서버가 잠시 흔들려도 화면은 마지막 사본으로 계속 쓸 수 있게 합니다. */
    return false;
  }
};

/**
 * 현장 추가 — 서버가 정한 번호를 돌려줍니다.
 * 서버 모드가 아니면 null (호출한 쪽이 로컬 번호를 그대로 씁니다).
 */
export const pushSiteCreate = async (site: Site): Promise<number | null> => {
  if (!isServerMode()) return null;
  try {
    const res = await apiRequest<{ id: number }>('/api/sites', {
      method: 'POST',
      body: JSON.stringify({ name: site.name, location: site.location }),
    });
    return typeof res?.id === 'number' ? res.id : null;
  } catch {
    return null;
  }
};

/** 현장 수정 (이름·위치·상태) */
export const pushSiteUpdate = async (
  id: number,
  patch: Partial<Pick<Site, 'name' | 'location' | 'status'>>,
): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean }>(`/api/sites/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    return true;
  } catch {
    return false;
  }
};

/** 현장 삭제 */
export const pushSiteDelete = async (id: number): Promise<boolean> => {
  if (!isServerMode()) return false;
  try {
    await apiRequest<{ ok: boolean }>(`/api/sites/${id}`, { method: 'DELETE' });
    return true;
  } catch {
    return false;
  }
};

/** 준공 처리 / 복원 (상태만 바꿉니다) */
export const pushSiteStatus = async (
  id: number,
  status: 'active' | 'inactive' | 'completed',
): Promise<boolean> => pushSiteUpdate(id, { status });

/** 서버 세션 복원 — HttpOnly 쿠키가 살아 있으면 로그인 상태로 되돌립니다. */
export const fetchServerUser = async (): Promise<ServerUser | null> => {
  try {
    return await apiRequest<ServerUser>('/api/auth/me');
  } catch {
    return null;
  }
};
