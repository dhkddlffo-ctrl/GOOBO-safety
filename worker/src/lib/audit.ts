/**
 * 감사 로그 — append-only
 *
 * 설계서 §2.5: UPDATE / DELETE 경로를 만들지 않습니다.
 * 로그를 남기지 못해도 원래 작업은 실패시키지 않습니다(증빙보다 업무 연속성 우선).
 */

import type { AuthUser, Ctx } from './types';
import { newId } from './crypto';

export type AuditAction =
  | 'login'
  | 'logout'
  | 'login-fail'
  | 'create'
  | 'update'
  | 'delete'
  | 'export'
  | 'restore'
  | 'account'
  | 'lock';

export interface AuditInput {
  action: AuditAction;
  area: string;
  summary: string;
  siteId?: number;
  siteName?: string;
  docId?: string;
  sha256?: string;
  /** 로그인 전(예: 로그인 실패)에 기록할 때 아이디를 남기기 위한 값 */
  actor?: { id: string; username: string; name: string } | null;
}

export const logAudit = async (ctx: Ctx, input: AuditInput): Promise<void> => {
  const user: AuthUser | null = ctx.user;
  const actor = input.actor ?? user;
  try {
    await ctx.env.DB.prepare(
      `INSERT INTO audit_logs
         (id, at, account_id, username, name, action, area, summary,
          site_id, site_name, doc_id, sha256, ip, user_agent)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
      .bind(
        newId('au'),
        new Date().toISOString(),
        actor?.id ?? '',
        actor?.username ?? '',
        actor?.name ?? '',
        input.action,
        input.area,
        input.summary,
        input.siteId ?? null,
        input.siteName ?? null,
        input.docId ?? null,
        input.sha256 ?? null,
        ctx.req.headers.get('cf-connecting-ip') ?? '',
        (ctx.req.headers.get('user-agent') ?? '').slice(0, 400),
      )
      .run();
  } catch (error) {
    console.warn('감사 로그 저장 실패:', error);
  }
};
