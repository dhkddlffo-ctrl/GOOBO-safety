/**
 * Worker 공통 타입
 */

export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  /**
   * 정적 자산(앱 화면) 바인딩 — Cloudflare Pages 고급 모드에서 자동 주입됩니다.
   * 같은 Worker 가 화면과 API 를 함께 서빙해야 주소 하나로 앱이 열립니다.
   */
  ASSETS?: Fetcher;
  SESSION_HOURS?: string;
  ALLOWED_ORIGINS?: string;
  MAX_UPLOAD_BYTES?: string;
}

export type Role = 'owner' | 'manager';

/** 로그인한 계정 (세션 검증 결과) */
export interface AuthUser {
  id: string;
  username: string;
  name: string;
  role: Role;
  mustChangePassword: boolean;
}

/** 요청 처리에 필요한 값 묶음 */
export interface Ctx {
  env: Env;
  req: Request;
  url: URL;
  params: Record<string, string>;
  /** 로그인 계정 (공개 경로에서는 null) */
  user: AuthUser | null;
}

export interface AccountRow {
  id: string;
  username: string;
  name: string;
  role: string;
  salt: string;
  password_hash: string;
  must_change_password: number;
  disabled: number;
  last_login_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface SiteRow {
  id: number;
  name: string;
  location: string;
  status: string;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}
