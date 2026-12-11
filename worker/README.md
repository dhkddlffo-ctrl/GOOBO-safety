# 서버 (Cloudflare Worker) — 1단계 기반 구축

설계서 [`../docs/server-migration-design.md`](../docs/server-migration-design.md) §1·§2·§4 구현입니다.

## 지금 상태 (중요)

| 항목 | 상태 |
|---|---|
| Worker 코드 | ✅ 완성 · 타입 검사 통과 (`npx tsc -p worker/tsconfig.json`) |
| D1 스키마 (10개 테이블) | ✅ 완성 · **로컬 D1 에 실제 적용해 검증** |
| 로컬 실행 (`wrangler dev`) | ✅ 동작 |
| 실제 배포 | ❌ **자격증명 없음** — 아래 "배포" 참조 |

**배포가 막힌 이유 (샌드박스에서 3가지 모두 확인):**

| 경로 | 결과 |
|---|---|
| `gsk` CLI (관리형 호스팅) | 없음 — `command -v gsk` 실패, npm 에서도 배포 중단 |
| `npx wrangler whoami` | 미인증 — `You are not authenticated` |
| 회사 Cloudflare 계정 | 확정 ②에 따라 없음 |
| `.tables/schema.json` (light-git 경로) | 이 프로젝트에 없음 |

→ 코드와 스키마는 완성했고, **자격증명이 생기는 즉시 배포 가능한 상태**입니다.

## 앱은 지금도 정상 동작합니다

`src/utils/apiClient.ts` 가 기동 시 `GET /api/health` 를 1.5초 시도합니다.

- 응답 있음 → **서버 모드**
- 응답 없음 → **로컬 모드** (지금과 완전히 동일하게 동작)

서버 모드에서 인터넷이 끊기면 `components/OfflineGuard.tsx` 가 상단 배너로 알립니다.
로컬 모드에서는 배너가 뜨지 않습니다 — 지금은 서버가 없는 것이 정상 상태이기 때문입니다.

## 구조

```
worker/
├─ wrangler.toml          D1 1개 · R2 1개 · cron 없음 (관리형 제약)
├─ schema.sql             10개 테이블 + 11개 인덱스 (멱등)
├─ seed.sql               현장 시드 — 활성 13 + 준공 3 = 16곳
├─ tsconfig.json          worker 전용 (앱 tsconfig 는 src 만 검사)
└─ src/
   ├─ index.ts            라우터 · CORS · 지연 세션정리
   ├─ lib/
   │  ├─ types.ts         Env · Ctx · AuthUser
   │  ├─ http.ts          {ok,data}/{ok,error} 봉투 · 경로 매칭
   │  ├─ crypto.ts        SHA-256 · salt · 토큰 (앱과 같은 해시 규칙)
   │  ├─ session.ts       HttpOnly 쿠키 세션 · requireUser/requireOwner
   │  ├─ access.ts        현장 접근 권한 (§7 공통 검사)
   │  └─ audit.ts         감사 로그 append-only
   └─ routes/
      ├─ auth.ts          로그인/로그아웃/내정보/비밀번호
      ├─ accounts.ts      계정 CRUD + 현장 배정 (owner 전용)
      ├─ sites.ts         현장 목록(권한 필터)/추가/수정/삭제 + info
      └─ audit.ts         조회 · CSV 내보내기 (삭제 API 없음)
```

## 로컬 검증 (지금 바로 가능)

```bash
# 스키마 적용
npx wrangler d1 execute gubo-safety-db --local --file=worker/schema.sql
npx wrangler d1 execute gubo-safety-db --local --file=worker/seed.sql

# 서버 실행 (http://localhost:8787)
npx wrangler dev -c worker/wrangler.toml --local
```

스키마 적용 결과(실측): 테이블 10개 + 인덱스 11개 생성, `"success": true`.

## 배포 (자격증명이 생긴 뒤)

### A. Genspark 관리형 호스팅
1. `.tables/schema.json` 프로비저닝 경로로 D1 이 생성되면 `wrangler.toml` 의 `database_id` 는
   파이프라인이 자동으로 덮어씁니다 (placeholder 그대로 두어도 됨).
2. `gsk hosted deploy` → 사용자 승인 → `gsk hosted action_wait`.
3. ⚠️ **KV · Durable Objects · queues · hyperdrive · vectorize · services · `triggers` 를
   추가하면 배포가 실패합니다. 이 파일에는 넣지 마세요.**

### B. 회사 Cloudflare 계정 (BYOK)
```bash
npx wrangler login
npx wrangler d1 create gubo-safety-db        # 나온 id 를 wrangler.toml 에
npx wrangler r2 bucket create gubo-safety-files
npx wrangler d1 execute gubo-safety-db --remote --file=worker/schema.sql
npx wrangler d1 execute gubo-safety-db --remote --file=worker/seed.sql
npx wrangler deploy -c worker/wrangler.toml
```

## 첫 계정 만들기

기본 계정(`goobo90/goobo90`)은 **앱(로컬)에만** 있습니다. 서버는 계정이 0건이면
아무도 로그인할 수 없으므로, 배포 직후 아래 중 하나로 첫 최고관리자를 만듭니다.

- **권장:** 앱의 `gubo_accounts` 를 백업 JSON 에서 꺼내 `POST /api/accounts` 로 **해시째 이전**
  (`salt` + `passwordHash` 를 그대로 넘기면 비밀번호를 모른 채 이전됩니다).
- 또는 D1 콘솔에서 직접 1건 INSERT (salt·hash 는 앱의 `hashPassword` 규칙과 동일).

## 인증 설계 요점

- 세션 토큰 원본은 **HttpOnly 쿠키에만** 있고, D1 에는 **SHA-256 해시만** 저장합니다.
  → localStorage 를 조작해 관리자가 되는 현재 구멍이 닫힙니다.
- 비밀번호 해시 규칙은 앱과 동일: `hex(SHA-256(\`${salt}:${password}\`))`.
- 비밀번호 변경·계정 중지 시 해당 계정의 세션을 즉시 삭제합니다.
- 강제 지점(§7) 6곳 중 1·2·6번(`GET /api/sites` 필터, 현장별 접근, 계정↔현장 배정)이
  이번 단계에 포함됐습니다. 문서 다운로드 관련 3곳은 파일 계층 이전(2단계)에서 연결됩니다.

## 이번 단계에서 하지 않은 것

- 로그인을 서버로 **강제 이전**하지 않았습니다. 서버가 없으면 앱이 잠기기 때문입니다.
  배포가 확인된 뒤에 전환합니다.
- 서류 파일 업로드/다운로드(2단계), 서류 메타 async 개편(3단계), PDF 확정본(5단계).
- `triggers`(cron) 대신 만료 세션을 요청 시 지연 정리합니다.
