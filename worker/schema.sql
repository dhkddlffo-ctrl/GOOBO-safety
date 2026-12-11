-- 구보공영 안전관리 서버 — D1 스키마
--
-- 설계서 docs/server-migration-design.md §2 를 그대로 옮긴 것입니다.
-- 여러 번 실행해도 안전하도록(멱등) IF NOT EXISTS 를 붙였습니다.
-- 관리형 호스팅은 DDL 다중 문장을 원자적으로 처리하지 않으므로
-- 문장 하나가 실패해도 나머지는 그대로 남습니다. 그래서 전부 멱등으로 씁니다.

PRAGMA foreign_keys = ON;

-- ── 1. 계정 ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS accounts (
  id                   TEXT PRIMARY KEY,
  username             TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name                 TEXT NOT NULL,
  role                 TEXT NOT NULL,              -- 'owner' | 'manager'
  salt                 TEXT NOT NULL,
  password_hash        TEXT NOT NULL,              -- SHA-256(salt:password)
  must_change_password INTEGER NOT NULL DEFAULT 0,
  disabled             INTEGER NOT NULL DEFAULT 0,
  last_login_at        TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
);

-- ── 2. 로그인 세션 ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,                    -- 토큰 원본은 저장하지 않음
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,                       -- 기본 12시간
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

-- ── 3. 현장 ─────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sites (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  location     TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'active',     -- active | inactive | completed
  completed_at TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- ── 4. 계정 ↔ 현장 배정 (현장 접근통제의 근거) ──────────────────────
CREATE TABLE IF NOT EXISTS account_sites (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  site_id    INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  granted_at TEXT NOT NULL,
  granted_by TEXT,
  PRIMARY KEY (account_id, site_id)
);
CREATE INDEX IF NOT EXISTS idx_account_sites_site ON account_sites(site_id);

-- ── 5. 현장 기본정보 + 안전인력 ─────────────────────────────────────
CREATE TABLE IF NOT EXISTS site_info (
  site_id    INTEGER PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  site_name  TEXT NOT NULL DEFAULT '',
  data_json  TEXT NOT NULL,                        -- SiteInfo 전체 JSON
  updated_at TEXT NOT NULL
);

-- ── 6. 문서 분류 ────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS document_categories (
  key        TEXT PRIMARY KEY,
  icon       TEXT NOT NULL DEFAULT '📄',
  color      TEXT NOT NULL DEFAULT '#2563eb',
  "desc"     TEXT NOT NULL DEFAULT '',
  subs_json  TEXT,                                 -- 소분류 배열
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT
);

-- ── 7. 서류 정보 (파일 본문은 R2) ───────────────────────────────────
CREATE TABLE IF NOT EXISTS documents (
  id             TEXT PRIMARY KEY,
  site_id        INTEGER NOT NULL REFERENCES sites(id),
  site_name      TEXT NOT NULL DEFAULT '',
  title          TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT '',
  subcategory    TEXT,
  period         TEXT,
  file_name      TEXT NOT NULL,
  file_size      INTEGER NOT NULL DEFAULT 0,
  file_type      TEXT NOT NULL DEFAULT '',
  version        TEXT NOT NULL DEFAULT 'v1.0',
  uploaded_by    TEXT NOT NULL DEFAULT '',
  uploaded_by_id TEXT,
  description    TEXT,
  r2_key         TEXT NOT NULL,
  sha256         TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  deleted_at     TEXT                              -- 소프트 삭제 (행·파일 삭제 금지)
);
CREATE INDEX IF NOT EXISTS idx_documents_site     ON documents(site_id);
CREATE INDEX IF NOT EXISTS idx_documents_category ON documents(site_id, category);
CREATE INDEX IF NOT EXISTS idx_documents_created  ON documents(created_at DESC);

-- ── 8. PDF 확정본 ───────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS pdf_snapshots (
  id            TEXT PRIMARY KEY,
  site_id       INTEGER NOT NULL REFERENCES sites(id),
  doc_kind      TEXT NOT NULL,                     -- policy | plan | eval | risk | accident
  doc_ref_id    TEXT,
  version_no    INTEGER NOT NULL DEFAULT 1,
  title         TEXT NOT NULL DEFAULT '',
  r2_key        TEXT NOT NULL,
  sha256        TEXT NOT NULL,
  source_hash   TEXT NOT NULL,
  page_count    INTEGER NOT NULL DEFAULT 1,
  rendered_at   TEXT NOT NULL,
  rendered_by   TEXT NOT NULL,
  rendered_name TEXT NOT NULL,
  locked        INTEGER NOT NULL DEFAULT 1,
  superseded_by TEXT,
  note          TEXT
);
CREATE INDEX IF NOT EXISTS idx_snapshots_doc  ON pdf_snapshots(doc_kind, doc_ref_id, version_no DESC);
CREATE INDEX IF NOT EXISTS idx_snapshots_site ON pdf_snapshots(site_id, rendered_at DESC);

-- ── 9. 감사 로그 (append-only — UPDATE/DELETE 경로 없음) ────────────
CREATE TABLE IF NOT EXISTS audit_logs (
  id         TEXT PRIMARY KEY,
  at         TEXT NOT NULL,
  account_id TEXT,
  username   TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL,
  area       TEXT NOT NULL,
  summary    TEXT NOT NULL DEFAULT '',
  site_id    INTEGER,
  site_name  TEXT,
  doc_id     TEXT,
  sha256     TEXT,
  ip         TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_audit_at      ON audit_logs(at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_account ON audit_logs(account_id, at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_site    ON audit_logs(site_id, at DESC);

-- ── 10. (선택) 휴대폰 인증 — SMS 계약 전에는 쓰지 않음 ──────────────
CREATE TABLE IF NOT EXISTS verification_codes (
  phone      TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

-- ── 11. 안전조직도 (현장 1곳당 1건) ─────────────────────────────────
-- 편집기 구조가 복잡해(단계·부서·보직·좌표) 컬럼으로 풀지 않고 JSON 으로
-- 통째로 보관합니다. 화면 코드가 이미 SiteOrgChart 객체를 그대로 다루기 때문에
-- 이렇게 두면 저장·복원이 단순해지고, 나중에 필드가 늘어도 스키마를 안 고칩니다.
CREATE TABLE IF NOT EXISTS org_charts (
  site_id    INTEGER PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  site_name  TEXT NOT NULL DEFAULT '',
  data_json  TEXT NOT NULL,                        -- SiteOrgChart 전체 JSON
  updated_by TEXT,
  updated_at TEXT NOT NULL
);

-- ── 12. 본사 게시판 글 ──────────────────────────────────────────────
-- 첨부 '본문'은 여기 넣지 않습니다. 이 표에는 글 정보와 첨부 '정보'만 둡니다.
-- (파일 본문은 R2 가 켜진 뒤 별도 단계에서 붙입니다)
CREATE TABLE IF NOT EXISTS hq_posts (
  id               TEXT PRIMARY KEY,
  category         TEXT NOT NULL DEFAULT '',
  subcategory      TEXT,
  title            TEXT NOT NULL DEFAULT '',
  body             TEXT,
  attachments_json TEXT,                           -- HqAttachment[] (파일 본문 제외)
  series_id        TEXT NOT NULL DEFAULT '',
  version          TEXT NOT NULL DEFAULT 'v1.0',
  revision_summary TEXT,
  status           TEXT NOT NULL DEFAULT 'active', -- active | archived
  effective_date   TEXT,
  legal_basis      TEXT,
  pinned           INTEGER NOT NULL DEFAULT 0,
  important        INTEGER NOT NULL DEFAULT 0,
  require_ack      INTEGER NOT NULL DEFAULT 0,
  tags_json        TEXT,
  author           TEXT NOT NULL DEFAULT '',
  author_id        TEXT,
  views            INTEGER NOT NULL DEFAULT 0,
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  deleted_at       TEXT                            -- 소프트 삭제
);
CREATE INDEX IF NOT EXISTS idx_hq_posts_created ON hq_posts(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hq_posts_series  ON hq_posts(series_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_hq_posts_status  ON hq_posts(status);
