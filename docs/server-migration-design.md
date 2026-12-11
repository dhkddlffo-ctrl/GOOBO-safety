# 서버 연동 마이그레이션 — 설계서 (옵션 C)

작성일: 2026-12-10
대상: 구보공영(주) 안전관리 앱 (React 19 + Vite, 현재 백엔드 없음)
목적: **현장별 서류를 서버에 올려 보관**하고, 앱이 생성한 문서는 **PDF 확정본**으로 잠금 보관

**이 문서는 설계서이며 아직 코드는 변경하지 않았습니다.**

---

## 0. 확정된 결정 사항

| # | 항목 | 결정 | 영향 |
|---|---|---|---|
| ① | 확정본 대상 | **핵심 5종** (경영방침 · 세부추진계획표 · 성과평가표 · 위험성평가표 · 사고보고서) | 재검증 범위 축소 |
| ② | 확정 후 수정 | **잠금** — 수정하려면 개정판을 새로 생성, 구버전 보존 | +3일 |
| ③ | 한글 폰트 | **Noto Sans KR 내장** (OFL, 상업적 사용 가능) | 인쇄 12종 재검증 필수 |
| ④ | 오프라인 | **전면 서버** (로컬 우선 없음) | ⚠️ **§9 위험 1** 참조 |
| ⑤ | 민감정보 | **주민등록번호 마스킹 전용** (뒷자리 입력 불가) | 국외이전 부담 회피 |
| ⑥ | 호스팅 | **Genspark 관리형 Cloudflare** (Workers + D1 1개 + R2 1개) | Browser Run · cron 사용 불가 |
| ⑦ | 도메인 | **보유 도메인 없음** → Genspark 제공 주소 사용 | 이전 시 주소 변경 (§14) |
| ⑧ | PDF 생성 | **브라우저에서 생성(C-1)** — 서버 렌더 아님 | 위조 방지는 해시 대조로 |

### ⑥⑧ 확정에 따른 정정 — PDF 서버 렌더는 불가

Genspark 관리형 계정이 자동 프로비저닝하는 자원은 **D1 1개 · R2 1개 · assets · vars**로 고정입니다.
Browser Run(헤드리스 PDF 렌더)은 지원되지 않아 **배포 단계에서 실패**합니다.

따라서 §5의 PDF 확정본은 아래처럼 바뀝니다.

| 안 | PDF 생성 위치 | 위조 방지 | 채택 |
|---|---|---|---|
| ~~C-2~~ | 서버 (Browser Run) | 상 (사용자 개입 불가) | ❌ 호스팅 불가 |
| **C-1** | **브라우저** → 서버 업로드 + 해시·감사 기록 | 중상 (해시 대조로 변조 탐지) | ✅ **확정** |

**C-1의 증명 범위 (명확히 해 둡니다):**
- ✅ 서버가 "이 PDF를 이 계정이 이 시각에 올렸다"를 기록·보증
- ✅ 업로드 이후 조작은 해시 대조로 탐지
- ❌ "서버가 직접 그렸다"는 증명은 불가 (사용자가 만든 파일이므로)
- → 사용자가 "서버 렌더 증명은 불필요"로 결정했으므로 목적에 부합

### ④ 전면 서버 선택에 대한 고지

권장안은 "로컬 작성 + 서버 보관" 하이브리드였습니다. 전면 서버는 다음을 의미합니다:

- 인터넷이 없으면 **서류 작성·조회·업로드 전부 불가**
- 지하 굴착 · 터널 · 산간 · 지하주차장 현장에서 사용 불가
- 통신 단절 시 저장 실패 → 입력 내용 유실

이 결정은 **공수를 줄이지만(동기화 로직 불필요) 현장 사용성을 크게 낮춥니다.**
설계는 결정대로 전면 서버로 진행하되, **§9 위험 1의 완화책을 최소한으로 포함**합니다
(오프라인 감지 + 명확한 차단 안내 + 재시도). 읽기 전용 캐시는 선택 모듈로 분리합니다.

---

## 1. 목표 아키텍처

```
┌─────────────────────────────────────────────┐
│  브라우저 (React 앱)                          │
│   - 화면 렌더링                               │
│   - 모든 데이터는 API 호출로 획득               │
│   - 세션 토큰은 HttpOnly 쿠키 보관             │
│   - [C-1] 인쇄 화면 → PDF 생성 → 업로드        │
└───────────────┬─────────────────────────────┘
                │ HTTPS
┌───────────────▼─────────────────────────────┐
│  Cloudflare Worker (API + 인증)              │
│   - 세션 검증 (모든 요청)                      │
│   - 현장 접근 권한 검사                        │
│   - 감사 로그 append                          │
│   - PDF 확정본 수신 + 해시 기록                │
└───┬──────────────────────┬──────────────────┘
    │                      │
┌───▼────┐          ┌──────▼───────┐
│  D1    │          │     R2       │
│(관계형) │          │ (파일 본문)   │
└────────┘          └──────────────┘
```

> **Browser Run 없음** — Genspark 관리형 호스팅은 D1 1개 · R2 1개만 프로비저닝합니다.
> PDF는 브라우저에서 만들어 업로드하고, **서버는 해시와 작성자·시각만 기록**합니다(§5).

### 역할 분담

| 구성요소 | 담당 | 내용 |
|---|---|---|
| **D1** | 구조화 데이터 | 계정 · 세션 · 현장 · 서류정보 · 확정본 이력 · 감사 로그 |
| **R2** | 파일 본문 | 업로드 파일 원본, PDF 확정본 |
| **Worker** | 통제 | 인증 · 권한 · 감사 · 파일 스트리밍 · 해시 기록 |
| ~~Browser Run~~ | ~~PDF 산출~~ | ❌ 관리형 호스팅 미지원 → 브라우저 생성으로 대체 |

### 핵심 설계 원칙

1. **파일 본문은 절대 D1에 넣지 않습니다** (5GB 한도, 행 크기 제한). R2만 사용.
2. **다운로드는 Worker를 경유**합니다. R2 공개 URL을 쓰면 URL만 알면 누구나 받습니다.
3. **서류정보는 "핵심 컬럼 + data_json" 혼합**으로 저장합니다.
   조회·정렬에 쓰이는 필드만 컬럼으로 빼고, 나머지는 JSON으로 보관해 이전 공수를 줄입니다.
4. **감사 로그는 append-only** — 수정·삭제 API를 만들지 않습니다.
5. **확정본은 불변** — R2 객체를 덮어쓰지 않고 새 키로만 추가합니다.

---

## 2. D1 스키마

> 실제 타입(`src/types/index.ts`)을 기준으로 정의했습니다.
> `data_json`은 원본 타입을 그대로 직렬화해 보관합니다(마이그레이션 손실 방지).

### 2.1 계정 · 인증

```sql
-- 관리자 계정 (기존 gubo_accounts 대체)
CREATE TABLE accounts (
  id             TEXT PRIMARY KEY,
  username       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name           TEXT NOT NULL,              -- 문서 작성자로 기록
  role           TEXT NOT NULL,              -- 'owner' | 'manager'
  salt           TEXT NOT NULL,
  password_hash  TEXT NOT NULL,              -- SHA-256(salt:password)
  must_change_password INTEGER NOT NULL DEFAULT 0,
  disabled       INTEGER NOT NULL DEFAULT 0,
  last_login_at  TEXT,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
);

-- 로그인 세션 (기존 gubo_admin_auth 대체, 위조 불가)
CREATE TABLE sessions (
  token_hash  TEXT PRIMARY KEY,   -- 토큰 원본은 저장하지 않음
  account_id  TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,      -- 기본 12시간
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX idx_sessions_account ON sessions(account_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
```

### 2.2 현장 · 접근 권한

```sql
CREATE TABLE sites (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  location     TEXT NOT NULL DEFAULT '',
  status       TEXT NOT NULL DEFAULT 'active',  -- active | inactive | completed
  completed_at TEXT,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

-- 계정 ↔ 현장 배정 (현장 접근통제의 근거)
CREATE TABLE account_sites (
  account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  site_id    INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
  granted_at TEXT NOT NULL,
  granted_by TEXT,
  PRIMARY KEY (account_id, site_id)
);
CREATE INDEX idx_account_sites_site ON account_sites(site_id);

-- 현장 기본정보 + 안전인력 (기존 gubo_site_info, map형)
CREATE TABLE site_info (
  site_id    INTEGER PRIMARY KEY REFERENCES sites(id) ON DELETE CASCADE,
  site_name  TEXT NOT NULL DEFAULT '',
  data_json  TEXT NOT NULL,   -- SiteInfo 전체 JSON
  updated_at TEXT NOT NULL
);
```

**접근 규칙:** `role='owner'` → 전체 현장. `role='manager'` → `account_sites`에 있는 현장만.
배정이 0건인 manager는 현장 목록조차 볼 수 없습니다(명시적 배정 필수).

### 2.3 서류

```sql
CREATE TABLE document_categories (
  key        TEXT PRIMARY KEY,
  icon       TEXT NOT NULL DEFAULT '📄',
  color      TEXT NOT NULL DEFAULT '#2563eb',
  desc       TEXT NOT NULL DEFAULT '',
  subs_json  TEXT,             -- 소분류 배열
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT
);

CREATE TABLE documents (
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
  uploaded_by_id TEXT,                 -- 계정 id (작성자 증명)
  description    TEXT,
  r2_key         TEXT NOT NULL,
  sha256         TEXT NOT NULL,        -- 업로드 시점 원본 해시
  created_at     TEXT NOT NULL,
  deleted_at     TEXT                  -- 소프트 삭제 (실제 파일·행 삭제 금지)
);
CREATE INDEX idx_documents_site     ON documents(site_id);
CREATE INDEX idx_documents_category ON documents(site_id, category);
CREATE INDEX idx_documents_created  ON documents(created_at DESC);
```

**소프트 삭제 원칙:** `deleted_at`만 기록합니다. 실제 R2 객체와 행은 지우지 않습니다.
증빙 목적이므로 "실수로 지웠을 때 복구 불가"를 막습니다. 화면에서만 숨깁니다.

### 2.4 PDF 확정본

```sql
CREATE TABLE pdf_snapshots (
  id            TEXT PRIMARY KEY,
  site_id       INTEGER NOT NULL REFERENCES sites(id),
  doc_kind      TEXT NOT NULL,     -- 'policy' | 'plan' | 'eval' | 'risk' | 'accident'
  doc_ref_id    TEXT,              -- 원본 문서 식별자 (예: siteId, assessmentId)
  version_no    INTEGER NOT NULL DEFAULT 1,
  title         TEXT NOT NULL DEFAULT '',
  r2_key        TEXT NOT NULL,
  sha256        TEXT NOT NULL,     -- PDF 파일 해시 (변조 대조용)
  source_hash   TEXT NOT NULL,     -- 렌더에 사용한 입력 데이터 해시
  page_count    INTEGER NOT NULL DEFAULT 1,
  rendered_at   TEXT NOT NULL,
  rendered_by   TEXT NOT NULL,     -- account_id
  rendered_name TEXT NOT NULL,     -- 성명 (로그에서 계정이 지워져도 남김)
  locked        INTEGER NOT NULL DEFAULT 1,   -- 1 = 잠금
  superseded_by TEXT,              -- 개정 시 새 snapshot id
  note          TEXT
);
CREATE INDEX idx_snapshots_doc  ON pdf_snapshots(doc_kind, doc_ref_id, version_no DESC);
CREATE INDEX idx_snapshots_site ON pdf_snapshots(site_id, rendered_at DESC);
```

**잠금(②-가) 구현:**
- `locked=1`인 확정본은 수정·삭제 API가 거부합니다.
- 수정 요청이 오면 **개정판 생성**으로 안내: `version_no+1`, `superseded_by` 연결.
- 원본 문서(`doc_ref_id`)를 나중에 고쳐도 확정본 PDF는 변하지 않습니다.

### 2.5 감사 로그 (append-only)

```sql
CREATE TABLE audit_logs (
  id         TEXT PRIMARY KEY,
  at         TEXT NOT NULL,
  account_id TEXT,
  username   TEXT NOT NULL DEFAULT '',
  name       TEXT NOT NULL DEFAULT '',
  action     TEXT NOT NULL,   -- login|logout|login-fail|create|update|delete|export|restore|account|lock
  area       TEXT NOT NULL,
  summary    TEXT NOT NULL DEFAULT '',
  site_id    INTEGER,
  site_name  TEXT,
  doc_id     TEXT,
  sha256     TEXT,            -- 대상 파일·PDF 해시 (무결성 증명)
  ip         TEXT,
  user_agent TEXT
);
CREATE INDEX idx_audit_at     ON audit_logs(at DESC);
CREATE INDEX idx_audit_account ON audit_logs(account_id, at DESC);
CREATE INDEX idx_audit_site    ON audit_logs(site_id, at DESC);
```

`audit_logs`에는 **UPDATE / DELETE API를 만들지 않습니다.** 삭제가 필요하면
최고관리자가 전체 백업 후 D1 콘솔에서만 가능하도록 운영 문서에 명시합니다.

### 2.6 (선택) 휴대폰 인증

> 원래 요청(B안)에 포함됐으나 5가지 질문에 없었으므로 **선택 모듈**로 분리합니다.
> 사용하려면 SMS 대행사 계약(알리고 등, 단문 8.4원/건)이 선행되어야 합니다. **+2일**

```sql
CREATE TABLE verification_codes (
  phone      TEXT PRIMARY KEY,
  code_hash  TEXT NOT NULL,
  expires_at TEXT NOT NULL,   -- 3분
  attempts   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
```

### 2.7 테이블 요약

| # | 테이블 | 용도 | 이전 원본 |
|---|---|---|---|
| 1 | accounts | 계정 | `gubo_accounts` |
| 2 | sessions | 세션 | `gubo_admin_auth` |
| 3 | sites | 현장 목록 | `gubo_sites`, `gubo_completed_sites` |
| 4 | account_sites | 현장 배정 | (신규) |
| 5 | site_info | 현장 기본정보·안전인력 | `gubo_site_info` |
| 6 | document_categories | 문서 분류 | `gubo_doc_categories` |
| 7 | documents | 서류 정보 | `gubo_site_documents` |
| 8 | pdf_snapshots | PDF 확정본 | (신규) |
| 9 | audit_logs | 감사 로그 | `gubo_audit_logs` |
| 10 | verification_codes | 휴대폰 인증(선택) | (신규) |

---

## 3. R2 키 규칙

> **객체 키에 한글을 넣지 않습니다.** 한글 키는 URL 인코딩·로그·백업에서 사고가 납니다.
> 원본 파일명은 `documents.file_name`에 보관합니다.

```
서류 원본
  site/{siteId}/doc/{documentId}/{sanitizedFileName}
  예: site/3/doc/doc-1733-a1b2c3/2026-11_%EA%B5%90%EC%9C%A1%EC%9D%BC%EC%A7%80.pdf

PDF 확정본
  site/{siteId}/snapshot/{docKind}/{snapshotId}/v{versionNo}.pdf
  예: site/3/snapshot/policy/sp-1733-9f2e/pp-v1.pdf

안전인력 첨부 (지정서·교육이수증)
  site/{siteId}/staff/{attachmentId}/{sanitizedFileName}

계약서 사본
  site/{siteId}/contract/{attachmentId}/{sanitizedFileName}

본사 게시판 첨부
  hq/{postId}/{sanitizedFileName}
```

`sanitizedFileName` 변환: 한글·공백·특수문자 → 안전한 형태. 원본명은 D1에 보관하므로
다운로드 시 `Content-Disposition` 헤더로 원본명을 되돌려줍니다.

---

## 4. API 명세

모든 응답은 `{ ok: true, data }` 또는 `{ ok: false, error: { code, message } }`.
모든 요청은 세션 쿠키 필요(로그인·인증 제외). **모든 쓰기 요청은 감사 로그를 남깁니다.**

### 4.1 인증

| Method | Path | 설명 |
|---|---|---|
| POST | `/api/auth/login` | `{username, password}` → 세션 쿠키 발급. 실패 시 `login-fail` 기록 |
| POST | `/api/auth/logout` | 세션 폐기 + `logout` 기록 |
| GET | `/api/auth/me` | 현재 계정 `{id, name, username, role, sites[]}` |
| POST | `/api/auth/password` | 본인 비밀번호 변경 |

**세션 쿠키:** `HttpOnly; Secure; SameSite=Lax; Path=/`, 유효 12시간.
토큰 원본은 클라이언트에 노출되지 않고, 서버는 해시만 저장합니다.
→ **localStorage 조작으로 관리자가 되는 현재 구멍이 닫힙니다.**

### 4.2 계정 관리 (owner 전용)

| Method | Path | 설명 |
|---|---|---|
| GET | `/api/accounts` | 목록 |
| POST | `/api/accounts` | 추가 `{username, name, role, password}` |
| PATCH | `/api/accounts/:id` | `{name?, role?, disabled?}` |
| POST | `/api/accounts/:id/password` | 비밀번호 재설정 |
| DELETE | `/api/accounts/:id` | 삭제 (마지막 owner 거부) |
| PUT | `/api/accounts/:id/sites` | 현장 배정 `{siteIds: number[]}` |

### 4.3 현장

| Method | Path | 설명 |
|---|---|---|
| GET | `/api/sites` | 내가 볼 수 있는 현장만 반환 |
| POST | `/api/sites` | 현장 추가 (owner) |
| PATCH | `/api/sites/:id` | 수정 |
| DELETE | `/api/sites/:id` | 삭제 |
| GET | `/api/sites/:id/info` | 기본정보 + 안전인력 |
| PUT | `/api/sites/:id/info` | 저장 |

### 4.4 서류

| Method | Path | 설명 |
|---|---|---|
| GET | `/api/sites/:siteId/documents` | 목록 (`?category=&sub=&q=`) |
| POST | `/api/sites/:siteId/documents` | 등록 (multipart: 메타 + 파일) |
| GET | `/api/documents/:id` | 단건 |
| PATCH | `/api/documents/:id` | 메타 수정 |
| DELETE | `/api/documents/:id` | **소프트 삭제** (`deleted_at`) |
| GET | `/api/documents/:id/file` | 다운로드 (권한 검사 → R2 스트리밍) |
| POST | `/api/documents/:id/restore` | 삭제 취소 (owner) |

**다운로드 권한 검사 (필수):**
```
1. 세션 유효?
2. 요청 계정이 이 문서의 site_id 에 접근 가능?
3. owner 이거나 account_sites 에 포함?
→ 모두 통과해야 R2 스트림 반환
```
URL을 아는 것만으로는 받을 수 없게 합니다.

### 4.5 PDF 확정본

| Method | Path | 설명 |
|---|---|---|
| POST | `/api/snapshots/render` | `{siteId, docKind, docRefId, data}` → PDF 생성·저장 |
| GET | `/api/snapshots` | 목록 (`?siteId=&docKind=&docRefId=`) |
| GET | `/api/snapshots/:id/file` | 확정본 PDF 다운로드 |
| GET | `/api/snapshots/:id/verify` | 현재 원본 데이터 해시 vs `source_hash` 대조 |
| POST | `/api/snapshots/:id/supersede` | 개정판 생성 |

**잠금 규칙:** `locked=1`이면 PATCH/DELETE 불가. 개정은 `supersede`만 허용.

### 4.6 감사 로그

| Method | Path | 설명 |
|---|---|---|
| GET | `/api/audit` | `?action=&area=&siteId=&q=&from=&to=&limit=` (최대 1000건) |
| GET | `/api/audit/export` | CSV 스트리밍 |

**삭제 API 없음.** (append-only)

---

## 5. PDF 확정본 흐름 (C-1 — 브라우저 생성)

### 5.1 전체 순서

```
[1] 사용자가 문서 화면에서 "확정" 클릭
        │
[2] 브라우저가 인쇄 전용 화면을 새 창/iframe 으로 열기
    (기존 @page 규칙 + Noto Sans KR 그대로 사용)
        │
[3] 사용자가 인쇄 대화상자에서 "PDF로 저장"
    → PDF 파일이 사용자 PC에 저장됨
        │
[4] 앱이 "확정본 올리기" 화면을 띄움
    - 안내: "방금 저장한 PDF 파일을 선택하세요"
    - 파일 선택 (또는 드래그)
        │
[5] 브라우저가 PDF 바이너리에서 sha256 계산 (Web Crypto)
    pdfHash = SHA-256(pdfBytes)     ← 업로드 전에 계산해 함께 전송
        │
[6] 브라우저가 원본 데이터 해시도 계산
    sourceHash = SHA-256(canonicalJSON(data))
        │
[7] POST /api/snapshots  (multipart: 메타 + PDF + 두 해시)
        │
[8] Worker: 권한 검사 → R2 저장
    site/{siteId}/snapshot/{docKind}/{id}/pp-v{n}.pdf
        │
[9] Worker: R2에서 다시 읽어 해시 재계산 → 전송된 pdfHash와 대조
    불일치하면 거부 (전송 중 손상·변조 차단)
        │
[10] D1 pdf_snapshots 기록 (locked=1, sha256, source_hash)
        │
[11] audit_logs 기록 (action='lock', sha256 포함)
        │
[12] 화면에 확정본 카드 표시
     (해시 앞 16자리 + 다운로드 + 검증 + 개정판 만들기)
```

### 5.2 C-1의 증명 범위 — 무엇을 보증하고 무엇을 못 하는가

**서버가 보증하는 것:**

| 항목 | 보증 내용 |
|---|---|
| 작성자 | 이 PDF를 **어느 계정이** 올렸는지 (세션 기반, 위조 불가) |
| 시각 | **언제** 올렸는지 (서버 시각) |
| 무결성 | 올린 **그 순간의 해시** — 이후 1바이트라도 바뀌면 탐지 |
| 원본 대응 | 그 시점 **화면 데이터의 해시** (`source_hash`) |
| 보존 | 수정·삭제 불가 (잠금 + append-only 감사) |

**서버가 보증하지 못하는 것:**

| 항목 | 이유 |
|---|---|
| "서버가 직접 그렸다" | 사용자가 만든 파일을 올리는 방식이므로 |
| 올리기 前 조작 여부 | PDF를 만든 뒤 고쳐서 올릴 수 있음 |

**이 한계를 줄이는 장치 (설계에 포함):**

1. **업로드 즉시 서버가 해시를 재계산해 대조** — 전송 중 변조·손상 차단
2. **`source_hash` 대조** — 나중에 원본 데이터가 바뀌면 `verify`가 `sourceMatched: false` 반환
3. **감사 로그에 해시 전문 기록** — "이 시각 이 계정이 이 해시의 파일을 올렸다"가 남음
4. **잠금** — 확정 후 교체 불가, 변경은 개정판(`version_no+1`)만

> **실무 판단:** 중대재해 조사에서 문제되는 것은 대개 "문서를 나중에 만들어 붙였는가"입니다.
> C-1은 **작성 시점과 작성자를 서버 시각으로 고정**하므로 그 지점은 방어됩니다.
> "서버가 렌더했다"는 증명이 필요해지면 회사 Cloudflare 계정으로 이전해 C-2로 승격합니다(§14).

### 5.3 한글 폰트 (③-가)

현재 앱은 웹폰트가 **전혀 없습니다** (`@font-face` 0건, `public/`에 `regions.json`뿐).
`'Malgun Gothic'`은 윈도우 전용입니다.

**C-1에서는 서버 렌더가 아니므로 "서버에 폰트가 없다" 문제는 발생하지 않습니다.**
하지만 **사용자 PC마다 폰트가 달라 PDF 모양이 달라지는 문제**가 남습니다
(윈도우=맑은 고딕, 맥=Apple SD Gothic Neo, 리눅스=없음).

증빙 문서는 **누가 뽑아도 같은 모양**이어야 하므로 폰트를 고정합니다.

**조치:**
```
1. Noto Sans KR woff2 (Regular 400 / Bold 700) 를 public/fonts/ 에 추가
2. @font-face 정의 (font-display: block — 인쇄 시 폰트 로딩 대기)
3. 기존 font-family 스택에서 'Malgun Gothic' 앞에 'Noto Sans KR' 배치
4. 인쇄 12종 레이아웃 재검증 (§6)
```

폰트 교체는 **글자 폭을 바꿉니다.** 19열 가로 표(세부추진계획표)처럼
폭이 빡빡한 서식은 넘침·줄바꿈이 발생할 수 있어 반드시 재검증합니다.


### 5.4 검증(verify) 기능

```json
GET /api/snapshots/:id/verify
{
  "snapshotOk": true,        // R2 PDF 해시 = 저장된 sha256
  "sourceMatched": false,    // 현재 원본 데이터 해시 ≠ source_hash
  "supersededBy": null,
  "message": "확정 후 원본 문서가 수정되었습니다. 현재 화면은 확정본과 다릅니다."
}
```

이 기능이 **중대재해 증빙의 핵심**입니다. "확정본과 현재 화면이 다르다"를
시스템이 스스로 알려줍니다.

---

## 6. 인쇄 서식 재검증 대상 (12종)

| # | @page 이름 | 문서 | 확정본 대상 |
|---|---|---|---|
| 1 | `safety-policy-page` | 경영방침 A4 세로 | ✅ ①-가 |
| 2 | `safety-policy-a3-page` | 경영방침 A3 세로 | ✅ ①-가 |
| 3 | `safety-policy-plan-page` | 세부추진계획표 A4 가로 | ✅ ①-가 |
| 4 | `safety-policy-plan-a3-page` | 세부추진계획표 A3 가로 | ✅ ①-가 |
| 5 | `risk-assessment-page` | 위험성평가표 | ✅ ①-가 |
| 6 | `accident-report-page` | 사고보고서 | ✅ ①-가 |
| 7 | `accident-review-page` | 경영자검토 보고서 | 재검증만 |
| 8 | `disease-opinion-page` | 보험가입자 의견서 | 재검증만 |
| 9 | `high-grade-page` | 상등급 관리 시트 | 재검증만 |
| 10 | `so-chart-page` | 안전조직도 | 재검증만 |
| 11 | `report-portrait-page` | 보고서 마법사(세로) | 재검증만 |
| 12 | `report-landscape-page` | 보고서 마법사(가로) | 재검증만 |

**재검증은 12종 전부** 합니다(폰트가 바뀌므로). **확정본 생성은 1~6번만** 연결합니다.

### 재검증 방법
- 폰트 교체 전/후 PDF를 **이미지로 변환해 픽셀 비교**
- 확인 항목: 페이지 수, 넘침, 줄바꿈, 표 열 폭, 도장 위치
- 기준: **페이지 수가 늘어나면 실패**로 간주 (A4 1장 → 2장은 서식 위반)

---

## 7. 현장 접근통제 규칙표

| 역할 | 현장 목록 | 서류 열람 | 서류 업로드 | 서류 삭제 | 확정본 생성 | 계정 관리 | 감사 로그 |
|---|---|---|---|---|---|---|---|
| **비로그인** | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| **manager** (배정 현장) | 배정된 현장만 | ○ | ○ | 본인 등록분만(소프트) | ○ | ✗ | ✗ |
| **manager** (배정 0건) | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ | ✗ |
| **owner** | 전체 | ○ | ○ | ○ | ○ | ○ | ○ |

### 강제 지점 (서버에서 반드시 검사)

| 지점 | 검사 |
|---|---|
| `GET /api/sites` | 목록 자체를 필터링 |
| `GET /api/sites/:id/documents` | `site_id` 접근 권한 |
| `GET /api/documents/:id/file` | 문서의 `site_id` 접근 권한 ← **직접 URL 차단** |
| `POST /api/documents` | 등록 대상 `site_id` 권한 |
| `GET /api/snapshots/:id/file` | 스냅샷 `site_id` 권한 |
| `PUT /api/accounts/:id/sites` | owner 여부 |

**클라이언트 숨김은 통제가 아닙니다.** 위 6곳을 서버에서 전부 검사합니다.

---

## 8. 화면 변경점 목록

> 파일 · 함수 단위로 정리했습니다. 3단계 작업의 체크리스트로 사용합니다.

### 8.1 데이터 계층 (동기 → 비동기)

| 파일 | 변경 | 규모 |
|---|---|---|
| `utils/documentStorage.ts` | `getDocuments` 등 11곳 async화, `putFile/getFile/deleteFile/getAllFiles` → R2 API | 큼 |
| `utils/storage.ts` | 건의·작업중지·현장 → API | 중 |
| `utils/siteInfoStorage.ts` | 현장 기본정보 → API | 중 |
| `utils/categoryStorage.ts` | 문서 분류 → API | 중 |
| `utils/riskAssessmentStorage.ts` | 위험성평가 + 첨부 → API | 큼 |
| `utils/contractDocsStorage.ts` | 계약서 첨부 → R2 | 소 |
| `utils/staffDocsStorage.ts` | 안전인력 첨부 → R2 | 중 |
| `utils/hqStorage.ts` | 본사 게시판 + 첨부 → API/R2 | 큼 |
| `utils/accountsStorage.ts` | 계정 → API | 중 |
| `utils/auth.ts` | 세션 → 서버 세션(쿠키) | 중 |
| `utils/auditStorage.ts` | 감사 → 서버 append | 소 |
| `utils/backupStorage.ts` | 백업 → 서버 내보내기/복원 | 큼 |

### 8.2 화면

| 파일 | 변경 |
|---|---|
| `pages/SiteDocumentPage.tsx` | async 로딩·에러·재시도 상태 |
| `pages/SiteDetailPage.tsx` | 서류 목록 async |
| `pages/HomePage.tsx` | 서류 통계 async |
| `pages/AdminPage.tsx` | **현장 배정 탭 추가**, 계정 탭 API 연동 |
| `components/DocumentArchive.tsx` | 업로드 진행률·실패 재시도 |
| `components/SiteSafetyPolicy.tsx` | **확정 버튼**, 확정본 목록, 잠금 표시 |
| `components/RiskAssessment.tsx` | **확정 버튼** |
| `components/AccidentReport.tsx` | **확정 버튼** |
| `components/HqPostViewer.tsx` | 첨부 async |
| `components/WitnessEditor.tsx` | **주민번호 마스킹 입력** (⑤-가) |
| `components/DiseaseOpinionForm.tsx` | **주민번호 마스킹 입력** (⑤-가) |
| `App.tsx` | 오프라인 감지 배너 |
| 신규 `components/SnapshotConfirmDialog.tsx` | **확정본 올리기** — PDF 저장 안내 → 파일 선택 → 해시 계산 → 업로드 |
| 신규 `components/SnapshotList.tsx` | 확정본 목록·다운로드·검증(verify)·개정판 |
| 신규 `components/OfflineGuard.tsx` | 오프라인 차단 안내 (§9 대응) |

### 8.3 ⑤-가 주민번호 마스킹 상세

| 현재 | 변경 후 |
|---|---|
| `<input>` 자유 입력 (13자리 그대로) | `______-______` 마스크, **뒷자리 최대 `1******` 형태만 허용** |
| 저장: `710930-1234567` | 저장: `710930-1******` |
| 기존 데이터 | 마이그레이션 시 자동 마스킹 (뒷자리 폐기) |

**주의:** 기존 데이터의 뒷자리는 **서버로 보내지 않습니다.** 이전 스크립트가
클라이언트에서 마스킹한 값만 전송합니다. 원본은 이전 완료 후 로컬에서도 삭제 안내.

---

## 9. 위험 목록과 대응

| # | 위험 | 심각도 | 대응 |
|---|---|---|---|
| **1** | **④-나로 오프라인에서 앱 사용 불가** — 지하·터널 현장에서 서류 작성 자체가 안 됨 | **높음** | ① `navigator.onLine` + `online/offline` 이벤트로 감지해 명확한 차단 배너 ② 저장 실패 시 입력 내용 유지 + 재시도 버튼 ③ **읽기 전용 캐시(선택 모듈 +3일)** 로 최근 열람 서류는 오프라인 표시 |
| **2** | 폰트 교체로 인쇄 레이아웃 틀어짐 (19열 표 넘침, 페이지 증가) | 높음 | 12종 전부 이미지 픽셀 비교, 페이지 수 증가는 실패로 간주. 확인 전 배포 금지 |
| **3** | async 개편 회귀 — 화면 51곳 중 일부가 빈 목록으로 보임 | 높음 | 모듈별 단위 검증 + 화면별 체크리스트, 단계마다 배포 가능 상태 유지 |
| **4** | 기존 로컬 자료 이전 누락·손실 | 높음 | 이전 전 **전체 백업 강제**, 드라이런 후 건수 대조(키별 before/after 표), 실패 시 롤백 |
| **5** | 주민번호 기존 데이터가 서버로 유출 | 높음 | 이전 스크립트에서 클라이언트측 마스킹 후 전송, 원본 뒷자리 전송 금지. 이전 후 검사 쿼리로 13자리 패턴 0건 확인 |
| **6** | 권한 누락으로 타 현장 서류 노출 | 높음 | §7의 6개 강제 지점 전부 서버 검사, 비로그인·타현장 접근 자동 테스트 |
| **7** | 다운로드 URL 직접 접근 | 중 | R2 공개 URL 미사용, Worker 경유 스트리밍만 허용 |
| **8** | R2 용량 증가 (50MB 상한 × 도면) | 중 | 용량 대시보드, 50MB 초과 시 압축 안내, 월 사용량 알림 |
| **9** | D1 행 크기 초과 (data_json이 큰 경우) | 중 | 파일 본문은 D1에 넣지 않음. `data_json` 1MB 초과 시 경고 |
| **10** | 개인정보 국외이전 (Cloudflare = 미국 법인) | 중 | ⑤-가로 주민번호 회피. 성명·연락처는 남으므로 **개인정보 처리방침에 국외이전 고지 필요** |
| **11** | **C-1 방식은 "사용자가 올린 파일"** — 서버가 그린 것이 아니므로 PDF 자체를 조작할 여지가 남음 | 중 | ① 업로드 즉시 Worker가 R2에서 재읽기 후 **해시 재계산·대조** ② `source_hash`를 함께 저장해 원본 대응 증명 ③ 확정 시각·작성자·해시를 **감사 로그에 영구 기록** ④ 잠금 후 수정 불가(개정판만 허용) ⑤ 증명 범위를 문서로 명시(§5.2) |
| **12** | **Genspark 관리형 계정 종속** — 프로젝트·D1·R2가 회사 소유가 아님 | 중 | ① 코드는 Git으로 언제든 이전 가능 ② 데이터는 `d1_export` + **앱 내 전체 내보내기(ZIP)** 로 탈출 경로 확보(§14) ③ 설계 단계부터 **BYOK 전환 비용·절차를 문서화** ④ 이전 시 주소가 바뀌는 점을 사용자에게 사전 고지 |
| **13** | **R2 객체 1MiB 초과분은 도구로 추출 불가** (관리형 `r2_get` 인라인 상한) | 중 | ① 대용량 서류는 **앱의 전체 내보내기(ZIP)** 로만 꺼낼 수 있음 → 1단계에 기능 포함(+2일) ② 1MiB 이하 소형 서류·메타데이터는 `d1_export`·`r2_get`으로 교차 검증 ③ 이전 리허설 시 실제 ZIP 복원 테스트 필수 |
| **14** | **보유 도메인 없음** → 관리형 주소 사용 → 추후 이전 시 **접속 주소가 바뀜** | 중 | ① 초기부터 회사 도메인 확보를 권고(연 1~2만원) ② 주소 변경 시 현장 게시용 QR·안내문 재배포 필요 ③ 앱 내 "주소가 바뀌었습니다" 안내 페이지 준비 |
| **15** | 관리형 호스팅은 **`triggers`(cron) 거부** — 정기 작업을 스케줄러로 못 돌림 | 하 | ① `last_run` 컬럼을 D1에 두고 **요청 시 지연 실행(lazy)** 방식으로 대체 ② 정기 집계·정리는 관리자가 화면에서 수동 실행 ③ 향후 BYOK 전환 시 cron으로 승격 |

---

## 10. 단계별 일정 (기준 52일)

| 단계 | 내용 | 공수 | 산출물 |
|---|---|---|---|
| **0** | **설계·명세** (이 문서) | 3일 | 설계서, API 명세, 체크리스트 |
| **1** | 기반 구축 — Worker·D1·R2 생성, 세션 인증 서버 이전, 오프라인 감지, **전체 내보내기(ZIP)** | 9일 | 로그인은 되고 서류는 아직 로컬 · 탈출 경로 확보 |
| **2** | 파일 계층 R2 이전 (12개 업로드 지점) | 8일 | 파일은 서버, 정보는 로컬 |
| **3** | 서류정보 D1 이전 (async 개편) | 9일 | 서류 전부 서버 |
| **4** | 현장 접근통제 (계정↔현장, 다운로드 권한) | 5일 | 권한별 열람 검증 완료 |
| **5** | PDF 확정본 (Noto 내장 → 12종 재검증 → **브라우저 생성 + 해시 업로드** → 잠금) | 11일 | 확정본 생성·검증·잠금 |
| **6** | 주민번호 마스킹 + 기존 자료 이전 | 6일 | 마이그레이션 완료·건수 대조 |
| **7** | 검증·배포·운영 문서 | 4일 | 배포 완료 |
| | **합계** | **52일** | 약 **10.5주** (연속 진행) |

### 선택 모듈 (별도 결정 필요)

| 모듈 | 내용 | 공수 | 선행조건 |
|---|---|---|---|
| 휴대폰 인증 | 가입 시 SMS 1회 확인 | +2일 | SMS 대행사 계약 |
| 오프라인 읽기 캐시 | 최근 열람 서류 오프라인 표시 (§9-1 대응) | +3일 | — |
| 국내 리전 전환 | 네이버 클라우드·AWS 서울 | +6일 | **BYOK 필수** (관리형은 국내 리전 선택 불가), 월 3~5만원 |

### 앞선 개략치와의 차이

| 시점 | 공수 | 변동 사유 |
|---|---|---|
| 1차 개략치 | 46일 | **④-가(하이브리드)** 가정 |
| 2차 정밀치 | 55일 | ④-나(전면 서버) 확정 −3일, ②-가(잠금) +3일, ①-가(핵심 5종) −2일 |
| **현재 기준** | **52일** | ⑧ **C-1(브라우저 PDF)** 5단계 13일 → 11일 **−2일**, ⑥ 관리형 호스팅 **1단계 7일 → 9일**(전체 내보내기 ZIP) **+2일**, 감사 로그·계정 분리 기반 재사용 **−1일** |

**5단계가 13일 → 11일로 줄어든 이유:** Browser Run 연동(약 2일)이 빠지고,
대신 **해시 계산 · 업로드 대화상자** 작업이 들어갑니다. 총량은 소폭 감소합니다.

**1단계가 7일 → 9일로 늘어난 이유:** 관리형 호스팅의 **R2 1MiB 추출 상한**(§9-13) 때문에
**전체 내보내기(ZIP)** 를 1단계에 넣어야 합니다(+2일). 이 기능은 탈출 경로이자
평상시 전체 자료 인수인계 수단으로도 쓰입니다.

---

## 11. 비용

### 11.1 1단계 기준 (Genspark 관리형 호스팅 · 회사 Cloudflare 계정 없음)

| 항목 | 내용 | 예상 실제 |
|---|---|---|
| Workers | 관리형 플랜에 포함 | **월 0원** (Genspark 플랜 범위 내) |
| D1 | 1개 자동 프로비저닝 | **월 0원** |
| R2 | 1개 자동 프로비저닝 | **월 0원** |
| PDF 생성 | 브라우저에서 생성 (서버 렌더 아님) → **Browser Run 불필요** | **월 0원** |
| 도메인 | 보유 도메인 없음 → 관리형 주소 사용 | **0원** |
| **합계** | | **월 0원** |

> ⚠️ **관리형 R2·D1의 실제 용량·요청 한도는 배포 후 대시보드에서 확인해야 합니다.**
> 아래 추정표는 Cloudflare 공개 한도 기준이며, 관리형 플랜이 이보다 낮게 잡혀 있을 수 있습니다.
> 저장량이 **18GB**를 넘어서면 §14의 BYOK 전환을 검토해야 합니다.

### 11.2 R2 저장 추정 (참고)

| 규모 | 연 저장량 | Cloudflare 기준 월 비용 | 관리형 판단 |
|---|---|---|---|
| 10현장 · 월 10건 · 3MB | 3.6GB | 무료 | 문제 없음 |
| 10현장 · 월 30건 · 5MB | 18GB | 약 200원 | **한도 확인 필요** |
| 20현장 · 월 50건 · 8MB | 96GB | 약 2,000원 | BYOK 전환 권고 |

### 11.3 BYOK 전환 시 (회사 Cloudflare 계정 확보 후 · 참고치)

| 항목 | 비용 |
|---|---|
| Workers Paid | $5/월 (약 7,000원) |
| D1 · R2 | 무료 구간 내 |
| PDF | C-1 유지 시 0원 / C-2(서버 렌더) 전환 시 Browser Run $5/월 내 |
| 도메인 | 1~2만원/년 |
| **합계** | **월 약 7,000원 ~ 1만원** |

---

## 12. 배포 전 최종 점검표

### 12.1 접근·권한

- [ ] 비로그인 상태에서 서류 API 전부 401
- [ ] manager가 타 현장 서류 목록·다운로드 URL 직접 접근 시 403
- [ ] localStorage를 조작해도 관리자가 되지 않음 (세션은 서버 검증)
- [ ] R2 공개 URL로 직접 접근 불가 — Worker 경유만 허용

### 12.2 PDF 확정본 (C-1 전용)

- [ ] **업로드한 PDF의 `sha256`이 R2 객체에서 서버가 재계산한 값과 일치** (전송 중 손상·변조 차단 확인)
- [ ] `pdf_snapshots.source_hash`가 확정 시점 원본 데이터의 해시와 일치
- [ ] 확정 후 원본을 수정하면 `verify`가 **`sourceMatched: false`** 반환
- [ ] `locked=1` 확정본에 대한 PATCH·DELETE 요청이 **거부**됨
- [ ] 개정판 생성 시 기존 확정본이 **덮어써지지 않고 보존**됨 (`pp-v1`, `pp-v2` …)
- [ ] 확정·검증·개정 이력이 감사 로그에 `action='lock'` 등으로 기록됨
- [ ] 사용자가 인쇄 창에서 "PDF로 저장"을 취소하면 **아무 것도 저장되지 않고** 안내가 뜸

### 12.3 인쇄·데이터

- [ ] 인쇄 12종 페이지 수가 폰트 교체 전과 동일 (이미지 픽셀 비교)
- [ ] 확정본 PDF가 인쇄 화면과 동일 (여백·페이지 번호 포함)
- [ ] 기존 자료 이전 건수 before/after 일치
- [ ] DB·파일에 13자리 주민번호 패턴 0건
- [ ] 오프라인 시 명확한 안내 표시 (흰 화면 아님)
- [ ] 감사 로그에 로그인·작성·확정·다운로드·삭제 전부 기록
- [ ] 전체 백업 파일로 복원 가능

### 12.4 호스팅 (관리형)

- [ ] **전체 내보내기(ZIP)** 로 서류 전건 + 메타데이터가 빠짐없이 나옴 (§14 탈출 경로)
- [ ] 내보낸 ZIP을 **빈 환경에서 복원**해 원본과 동일한지 확인
- [ ] 관리형 D1·R2의 실제 용량·요청 한도를 대시보드에서 확인·기록
- [ ] `triggers`(cron) 미사용 확인 — 정기 작업은 `last_run` 지연 실행으로 동작
- [ ] 1MiB 초과 서류가 정상 업로드·다운로드됨 (도구 추출은 불가, 앱 경유만)

---

## 13. 다음 단계

이 설계서 승인 후 **1단계(기반 구축)** 부터 착수합니다.
1단계 완료 시점에 로그인은 서버로 넘어가지만 서류는 아직 로컬이므로
**앱은 계속 정상 동작**합니다. 단계마다 배포 가능한 상태를 유지하는 방식으로 진행합니다.

1. **이 문서 승인** — §0 확정표(①~⑧) 기준으로 진행
2. **1단계 범위 확정** — Worker·D1·R2 프로비저닝, 세션 인증 이전, 오프라인 감지, **전체 내보내기(ZIP)**
3. **1단계 착수 전 준비물**
   - 관리자 계정 목록(성명·아이디·권한) — 현재 `goobo90` 기본 계정에서 출발
   - 현장 목록 확정 (**16곳** — 활성 13 + 준공 3, ID 고정)

     | 구분 | ID | 비고 |
     |---|---|---|
     | 활성 13곳 | 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 14, 15, 16 | 4·16(용인 은화삼지구 기계설비·소방설비), 6·14(송도 역세권 기계·소방)는 **같은 현장을 공종별로 분리한 의도된 구성** — 합치지 않는다 |
     | 준공 3곳 | 13, 2, 1 | 포승 지식산업센터(2026-12-10) · 운정3지구(2026-10-19) · 용인 에코타운(2026-10-19) |

     ※ ID 11·12·14·15·16 은 `gubo_sites` 에만 있고 1·2·13 은 `gubo_completed_sites` 에 있습니다.
     ※ 새 현장 ID 는 기존 최대값 + 1 로 발급되므로 **17번부터** 이어집니다.
   - 인쇄 12종의 **현재 PDF 기준본** 확보 (폰트 교체 후 비교용)
   - 개인정보 처리방침 문구 검토 (§9-10 국외이전 고지)
4. **1단계 배포 후 확인** — 관리형 D1·R2 한도 실측 → §11.2 추정표 갱신
5. **2단계 이후** — 파일 계층 → 서류정보 → 접근통제 → PDF 확정본 → 마이그레이션 순서

> **미착수 항목** (이번 승인 범위 아님): 아차사고, 관리자 대시보드 요약 통계,
> 휴대폰 본인인증, 오프라인 읽기 캐시, 국내 리전 전환.

---

## 14. 호스팅 경로와 이전 대비 (Genspark 관리형 → 회사 계정)

### 14.1 왜 이 절이 필요한가

확정 사항 ②(회사 Cloudflare 계정 없음)에 따라 **1단계는 Genspark 관리형 호스팅**으로 시작합니다.
그러나 프로젝트·D1·R2가 회사 소유가 아니므로, **나중에 회사 계정으로 옮길 수 있어야** 합니다.
이 절은 이전 가능성(무엇이 넘어가고 무엇이 안 넘어가는지)과 비용을 미리 정리합니다.

### 14.2 이전 가능성

| 자산 | 이전 방법 | 판정 | 비고 |
|---|---|---|---|
| **소스 코드** | Git (`dhkddlffo-ctrl/GOOBO-safety`) | ✅ **완전 이전** | 저장소가 이미 회사/개인 소유 |
| **D1 데이터** | 관리형 `d1_export` → SQL 덤프 | ✅ **이전 가능** | 1MiB 초과 시 비공개 다운로드 URL 발급 |
| **R2 파일 (1MiB 이하)** | 관리형 `r2_get` | ✅ 이전 가능 | 소형 서류·첨부 |
| **R2 파일 (1MiB 초과)** | **앱의 전체 내보내기(ZIP)** | ⚠️ **앱 경유 필수** | 도구 인라인 상한 1MiB → §14.3 |
| **관리형 주소** | `*.genspark.ai` 형태 | ❌ **이전 불가** | 회사 도메인으로 새로 연결 |
| **커스텀 도메인** | 보유 도메인 없음 | ⚠️ **주소 변경 발생** | 이전 시 QR·안내문 재배포 |
| **vars / secrets** | 수동 재입력 | ⚠️ 수동 | 값은 문서에 별도 보관 |

### 14.3 탈출 경로 — 전체 내보내기(ZIP)

관리형 R2는 **1MiB 초과 객체를 도구로 꺼낼 수 없습니다**(§9-13).
따라서 **앱 안에 내보내기 기능을 반드시 넣습니다** (1단계, +2일).

```
[내보내기] 전체 서류 + 메타데이터
  ├─ documents/*.pdf            원본 파일 (R2에서 스트리밍)
  ├─ documents.json             서류 메타데이터 (id · siteId · category · storageKey …)
  ├─ plan-snapshots/*.pdf       PDF 확정본 (pp-v1, pp-v2 …)
  ├─ snapshots.json             확정본 메타데이터 (sha256 · source_hash · locked · 확정자 · 시각)
  ├─ data/*.json                현장·계정·감사로그 등 D1 테이블별 덤프
  └─ manifest.json              생성 시각 · 건수 · 파일별 sha256
```

- 관리자(owner)만 실행 가능, 실행 자체를 감사 로그에 기록
- ZIP은 브라우저에서 생성 → 사용자가 직접 보관 (서버에 남기지 않음)
- **manifest.json의 건수·해시로 이전 후 무결성 대조** 가능

### 14.4 이전 절차 (개략)

1. 회사 Cloudflare 계정 확보 + 도메인 확보 (권장: 처음부터 확보)
2. 관리형에서 **전체 내보내기(ZIP)** 실행 → 보관
3. `d1_export` 로 D1 SQL 덤프 확보
4. 회사 계정에 Worker 배포 (`wrangler` — BYOK 경로)
5. D1 생성 → SQL 임포트 → R2 버킷 생성 → ZIP의 파일 업로드
6. 도메인 연결 (서브도메인 = CNAME / apex = TXT 후 A 2단계)
7. **검증**: 건수·해시 대조, 주요 화면 스모크 테스트, 확정본 `verify` 재실행
8. 기존 관리형 주소는 안내 페이지로 전환 후 폐쇄

### 14.5 BYOK 전환 후 달라지는 것

| 항목 | 관리형 (1단계) | BYOK (회사 계정) |
|---|---|---|
| 비용 | **월 0원** | 월 약 7,000원~1만원 (§11.3) |
| 주소 | 관리형 주소 | **회사 도메인** |
| 리전 | 선택 불가 | 국내 리전 가능 (+6일, 월 3~5만원) |
| cron | ❌ 불가 (지연 실행) | ✅ `triggers` 사용 가능 |
| PDF | C-1 (브라우저 생성) | C-1 유지 **또는 C-2(서버 렌더)로 승격 가능** |
| 대용량 추출 | 1MiB 상한 | 제한 없음 |
| 접근통제 | 플랫폼 규칙 | 자체 구현 (동일 설계) |

> **PDF는 나중에 C-1 → C-2로 올릴 수 있습니다.** 지금 C-1로 시작해도
> 나중에 "서버가 직접 그린 PDF"가 필요해지면 BYOK 전환 후 Browser Run을 붙이면 됩니다.
> 데이터 구조(`pdf_snapshots`)는 두 방식이 같으므로 **기존 확정본은 그대로 유효**합니다.

