/**
 * 첫 최고관리자 준비 (부트스트랩)
 *
 * 왜 필요한가:
 *   서버 모드에서는 로그인을 D1 의 accounts 로 확인합니다.
 *   그런데 새로 배포한 서버는 계정이 하나도 없어서 **아무도 로그인할 수 없습니다.**
 *   (로컬 모드는 첫 실행 때 기본 계정을 자동으로 만들지만, 서버에는 그 장치가 없었습니다)
 *
 * 그래서 요청이 올 때 계정이 하나도 없으면 기존 앱과 같은 기본 계정을 만듭니다.
 *   아이디: goobo90 / 비밀번호: goobo90
 *   must_change_password = 1 → 화면에서 "기본 비밀번호" 경고가 뜨고 바꾸도록 안내합니다.
 *
 * ⚠️ 배포 직후 **누구나** 이 기본 계정으로 들어올 수 있습니다.
 *    그래서 첫 로그인 직후 비밀번호를 바꾸는 것을 강하게 안내합니다.
 *    (계정이 하나라도 생기면 이 함수는 아무 것도 하지 않습니다)
 */

import type { Env } from './types';
import { hashPassword, newId, randomHex } from './crypto';

export const BOOTSTRAP_USERNAME = 'goobo90';
export const BOOTSTRAP_PASSWORD = 'goobo90';

/** 동시 요청이 몰려도 한 번만 만들도록 최소한의 잠금을 둡니다(인스턴스 단위). */
let bootstrapInFlight: Promise<void> | null = null;

const doBootstrap = async (env: Env): Promise<void> => {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM accounts').first<{ n: number }>();
  if ((row?.n ?? 0) > 0) return;

  const salt = randomHex();
  const passwordHash = await hashPassword(BOOTSTRAP_PASSWORD, salt);
  const now = new Date().toISOString();

  await env.DB.prepare(
    `INSERT INTO accounts
       (id, username, name, role, salt, password_hash,
        must_change_password, disabled, created_at, updated_at)
     VALUES (?, ?, ?, 'owner', ?, ?, 1, 0, ?, ?)
     ON CONFLICT (username) DO NOTHING`,
  )
    .bind(newId('acc'), BOOTSTRAP_USERNAME, '최고관리자', salt, passwordHash, now, now)
    .run();
};

/** 계정이 없을 때만 기본 최고관리자를 만듭니다. 실패해도 요청은 계속 진행합니다. */
export const ensureBootstrapOwner = async (env: Env): Promise<void> => {
  if (!bootstrapInFlight) {
    bootstrapInFlight = doBootstrap(env).finally(() => {
      bootstrapInFlight = null;
    });
  }
  await bootstrapInFlight.catch(() => undefined);
};
