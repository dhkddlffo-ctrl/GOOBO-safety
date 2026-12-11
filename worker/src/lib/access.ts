/**
 * 현장 접근 권한
 *
 * 설계서 §7: owner 는 전체, manager 는 account_sites 에 배정된 현장만.
 * 배정이 0건인 manager 는 현장 목록조차 볼 수 없습니다.
 *
 * ⚠️ 이 검사는 **서버에서** 반드시 수행합니다. 화면에서 숨기는 것은 통제가 아닙니다.
 */

import type { AuthUser, Ctx } from './types';
import { HttpError } from './http';

/** 내가 접근할 수 있는 현장 id 목록 (owner 는 null = 전체) */
export const accessibleSiteIds = async (ctx: Ctx, user: AuthUser): Promise<number[] | null> => {
  if (user.role === 'owner') return null;
  const { results } = await ctx.env.DB.prepare(
    'SELECT site_id FROM account_sites WHERE account_id = ? ORDER BY site_id',
  )
    .bind(user.id)
    .all<{ site_id: number }>();
  return results.map(r => r.site_id);
};

/** 이 현장에 접근 가능한가 (6개 강제 지점의 공통 검사) */
export const canAccessSite = async (ctx: Ctx, user: AuthUser, siteId: number): Promise<boolean> => {
  if (user.role === 'owner') return true;
  const row = await ctx.env.DB.prepare(
    'SELECT 1 AS ok FROM account_sites WHERE account_id = ? AND site_id = ?',
  )
    .bind(user.id, siteId)
    .first<{ ok: number }>();
  return row !== null;
};

/** 접근 불가면 403 을 던집니다. */
export const assertSiteAccess = async (
  ctx: Ctx,
  user: AuthUser,
  siteId: number,
): Promise<void> => {
  if (!Number.isInteger(siteId) || siteId <= 0) {
    throw new HttpError(400, 'invalid_site', '현장 번호가 올바르지 않습니다.');
  }
  if (!(await canAccessSite(ctx, user, siteId))) {
    throw new HttpError(403, 'forbidden', '이 현장에 접근할 권한이 없습니다.');
  }
};

/** 현장 이름 조회 (감사 로그에 남기기 위해) */
export const siteNameOf = async (ctx: Ctx, siteId: number): Promise<string> => {
  const row = await ctx.env.DB.prepare('SELECT name FROM sites WHERE id = ?')
    .bind(siteId)
    .first<{ name: string }>();
  return row?.name ?? '';
};
