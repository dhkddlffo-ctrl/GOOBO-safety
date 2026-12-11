# 서버 (Cloudflare Worker) — 1단계 기반 구축

설계서 [`../docs/server-migration-design.md`](../docs/server-migration-design.md) §1·§2·§4 구현입니다.

## 지금 상태 (중요)

| 항목 | 상태 |
|---|---|
| Worker 코드 | ✅ 완성 · 타입 검사 통과 (`npx tsc -p worker/tsconfig.json`) |
| D1 스키마 (10개 테이블) | ✅ 완성 · **로컬 D1 에 실제 적용해 검증** |
| 화면 + API 동시 서빙 | ✅ 완성 · `[assets]` 로 `dist/` 를 함께 올림 (흰 화면 문제 해결) |
| 서버 모드 로그인 | ✅ 완성 · 비밀번호를 D1 에서 검사, HttpOnly 세션 쿠키 발급 |
| 현장 목록 서버 연동 | ✅ 완성 · 서버 → 로컬 사본 채우기 + 쓰기 반영 |
| 첫 계정 자동 생성 | ✅ 완성 · 계정 0건이면 `goobo90/goobo90` 최고관리자를 만듦 |
| 로컬 실행 (`wrangler dev`) | ✅ 동작 · 화면·API·D1·R2 를 한 번에 검증 |
| 실제 배포 | ❌ **API 토큰 없음** — 아래 "배포" 참조 |

**배포가 막힌 이유 (샌드박스에서 확인):**

| 경로 | 결과 |
|---|---|
| `gsk` CLI (관리형 호스팅) | 없음 — `command -v gsk` 실패, npm 에도 배포본 없음 |
| `npx wrangler whoami` | 미인증 — `You are not authenticated` |
| `CLOUDFLARE_API_TOKEN` 환경변수 | 0건 |
| `.tables/schema.json` (light-git 경로) | 이 프로젝트에 없음 |

→ 코드·스키마·화면 서빙·로그인·현장 연동까지 **전부 완성**했고,
   **API 토큰 한 개만 들어오면 즉시 배포 가능한 상태**입니다.

## 앱은 지금도 정상 동작합니다

`src/utils/apiClient.ts` 가 기동 시 `GET /api/health` 를 1.5초 시도합니다.

- 응답 있음 → **서버 모드** (로그인·현장 목록이 D1 기준)
- 응답 없음 → **로컬 모드** (지금과 완전히 동일하게 동작)

서버 모드에서 인터넷이 끊기면 `components/OfflineGuard.tsx` 가 상단 배너로 알립니다.
로컬 모드에서는 배너가 뜨지 않습니다 — 서버가 없는 것이 정상 상태이기 때문입니다.

## 구조

```
worker/
├─ wrangler.toml          [assets]=../dist · D1 1개 · R2 1개 · cron 없음
├─ schema.sql             10개 테이블 + 11개 인덱스 (멱등)
├─ seed.sql               현장 시드 — 활성 13 + 준공 3 = 16곳
├─ tsconfig.json          worker 전용 (앱 tsconfig 는 src 만 검사)
└─ src/
   ├─ index.ts            화면 서빙(SPA fallback) · 라우터 · CORS · 지연 세션정리
   ├─ lib/
   │  ├─ types.ts         Env(ASSETS 포함) · Ctx · AuthUser
   │  ├─ http.ts          {ok,data}/{ok,error} 봉투 · 경로 매칭
   │  ├─ crypto.ts        SHA-256 · salt · 토큰 (앱과 같은 해시 규칙)
   │  ├─ session.ts       HttpOnly 쿠키 세션 · requireUser/requireOwner
   │  ├─ bootstrap.ts     첫 최고관리자 자동 생성 (계정 0건일 때만)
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
# 1) 화면 빌드 (dist/ 를 Worker 가 함께 서빙합니다)
npm run build

# 2) 스키마 · 현장 시드
npx wrangler d1 execute gubo-safety-db --config worker/wrangler.toml --local --file=worker/schema.sql
npx wrangler d1 execute gubo-safety-db --config worker/wrangler.toml --local --file=worker/seed.sql

# 3) 서버 실행 (화면 + API, http://localhost:8787)
npx wrangler dev -c worker/wrangler.toml --port 8787 --local
```

실측 결과:

| 확인 항목 | 결과 |
|---|---|
| `GET /` (화면) | 200 · `text/html` |
| `GET /admin` (SPA 새로고침) | 200 (index.html 폴백) |
| `GET /api/health` | `{"ok":true,"data":{"app":"gubo-safety-api",...}}` |
| 계정 0건 + `POST /api/auth/login` | 200 · 첫 최고관리자 자동 생성 + 세션 쿠키 |
| `GET /api/auth/me` (쿠키) | 200 · 로그인 계정 |
| `GET /api/sites` | 16곳 (활성 13 · 준공 3) |
| 앱에서 현장 추가 | 서버 17곳으로 증가 (D1 반영) |
| 새로고침 후 로그인 유지 | 유지 (HttpOnly 쿠키) |
| 서버 없는 3000번 접속 | 로컬 모드 · 기존 동작 그대로 |

## 배포

### A. 필요할 때 직접 배포 — 권장

배포는 **필요할 때 한 번씩** 실행합니다. 푸시할 때마다 자동으로 나가지 않습니다.

```bash
bash worker/ci/deploy.sh
```

이 명령 하나로 아래가 전부 끝납니다.

| 순서 | 내용 |
|---|---|
| 1/5 토큰 확인 | 붙여넣기 사고 정리 → `wrangler whoami` 로 인증 확인 |
| 2/5 D1 · R2 준비 | 없으면 만들고, 있으면 그대로 |
| 3/5 스키마 · 현장 데이터 | `schema.sql` 은 매번, `seed.sql` 은 `sites` 가 0건일 때만 |
| 4/5 빌드 | `npm run build` (타입 검사 포함) |
| 5/5 배포 | `wrangler deploy -c worker/wrangler.toml` |

**몇 번을 실행해도 안전합니다.** 이미 있는 자원은 그대로 쓰고, 지운 현장이 되살아나지 않습니다.

#### 토큰 넣는 곳

스크립트는 아래 순서로 토큰을 찾습니다. **한 곳에만** 넣으면 됩니다.

| 순서 | 방법 |
|---|---|
| 1 | 환경변수 `CLOUDFLARE_API_TOKEN` |
| 2 | 환경변수 `RAW_TOKEN` |
| 3 | 파일 `worker/ci/.cf-token` |

가장 편한 방법은 **토큰 넣기 전용 스크립트**입니다. 토큰을 화면에 보이지 않게 받아서
저장하고, 붙여넣기 사고를 정리하고, 커밋되지 않는지까지 확인합니다.

```bash
cd /home/user/webapp
bash worker/ci/set-token.sh            # 토큰을 숨김 입력으로 받습니다
bash worker/ci/set-token.sh --verify   # 넣은 뒤 Cloudflare 인증까지 확인
```

파이프·환경변수로도 넣을 수 있습니다. (쉘 기록에 남지 않게 주의)

```bash
CF_TOKEN="토큰" bash worker/ci/set-token.sh
printf '%s' "토큰" | bash worker/ci/set-token.sh
```

직접 파일로 만들어도 됩니다.

```bash
printf '%s' '여기에_토큰' > worker/ci/.cf-token
chmod 600 worker/ci/.cf-token
```

- `worker/ci/.cf-token` 은 **`.gitignore` 에 있어 커밋되지 않습니다.**
- 토큰은 **Cloudflare 대시보드 > My Profile > API Tokens** 에서 만듭니다.
  권한: **Workers Scripts : Edit**, **D1 : Edit**, **Workers R2 Storage : Edit**
- 계정 ID 는 선택입니다. 비워 두면 토큰에 연결된 계정을 자동으로 씁니다.

#### 토큰 형식에 대해

Cloudflare API 토큰은 **`cfut_`(사용자 소유) 또는 `cfat_`(계정 소유) + 48자 = 53자**입니다.
그래서 `cfut_` 를 떼고 쓰면 안 되고, 반대로 "접두사가 없는 40자"라고 가정해도 안 됩니다.
스크립트는 접두사가 있든 없든 **그대로** 쓰고, 붙여넣기 과정에서 끼어든
따옴표 · 역따옴표 · 공백 · 줄바꿈 · 보이지 않는 문자(ZWSP·NBSP·BOM)만 걷어냅니다.

토큰에 쓸 수 있는 글자는 **영문 · 숫자 · `_` · `-`** 뿐입니다.
마침표(`.`)와 물결표(`~`)는 **한 글자라도 섞이면 안 됩니다.**
Cloudflare 가 헤더를 `Invalid format for Authorization header [code: 6111]` 로 거부합니다.
(실제로 확인했습니다 — 영숫자만이면 통과, `.` 이나 `~` 가 있으면 6111)
스크립트는 이 두 글자도 자동으로 걷어냅니다.

토큰을 채팅에 붙여넣었다면 그 토큰은 **노출된 것**으로 보고 **Roll(재발급)** 하세요.

### B. GitHub Actions (선택 · 지금은 쓰지 않음)

자동 배포가 필요해질 때만 씁니다. 현재는 위 **A** 방식을 씁니다.

워크플로 파일: **`.github/workflows/main.yml`**
(`main` 에 푸시되면 자동 실행 + Actions 탭에서 수동 실행도 가능)

저장소 기본 브랜치는 **`main`** 이고, 앱 코드와 이 워크플로가 모두 `main` 에 있습니다.
(예전 `master` 브랜치는 `main` 에 병합되어 그대로 포함되어 있습니다.)

#### 워크플로는 얇게, 배포 로직은 스크립트로

| 파일 | 역할 |
|---|---|
| `.github/workflows/main.yml` | 저장소 받기 → Node 준비 → **`bash worker/ci/deploy.sh`** 실행. 이게 전부입니다. |
| `worker/ci/deploy.sh` | 비밀값 정리 · 인증 확인 · D1/R2 준비 · 스키마 · 빌드 · 배포 |

이렇게 나눈 이유가 있습니다. GitHub 앱 권한으로는 `.github/workflows/` 를
**고칠 수 없어서**, 워크플로를 손볼 때마다 사람이 GitHub 웹에서 직접 붙여넣어야 합니다.
반면 `worker/ci/deploy.sh` 는 평범한 파일이라 **커밋만 하면 다음 실행부터 바로 반영**됩니다.
그래서 배포 절차 수정은 앞으로 스크립트만 고치면 됩니다.

> `worker/deploy-workflow.yml` 은 `.github/workflows/main.yml` 과 **같은 내용의 복사본**입니다.
> 워크플로 자체를 바꿔야 할 드문 경우에만 이 파일을 고쳐 GitHub 웹에서 붙여넣습니다.

1. 비밀값 1개를 아래 **둘 중 한 곳**에 추가합니다. (한 곳이면 충분합니다)

   | 위치 | 경로 |
   |---|---|
   | 저장소 비밀값 (권장) | Settings > Secrets and variables > Actions > **Secrets** 탭 |
   | 환경 비밀값 | Settings > Secrets and variables > Actions > **Environments** > `goobo` |

   | 이름 | 값 | 필수 |
   |---|---|---|
   | `CLOUDFLARE_API_TOKEN` | Cloudflare API 토큰 | 필수 |
   | `CLOUDFLARE_ACCOUNT_ID` | 계정 ID | 선택 (없으면 토큰에 연결된 계정 사용) |

   토큰 권한: **Workers Scripts : Edit**, **D1 : Edit**, **Workers R2 Storage : Edit**.

   ⚠️ **변수(Variables) 탭이 아니라 Secrets 탭**이어야 합니다.
   워크플로는 `secrets.CLOUDFLARE_API_TOKEN` 으로만 읽습니다.
   환경 쪽에 넣었다면 워크플로가 `environment: goobo` 를 선언하고 있으므로 그대로 전달됩니다.

   ⚠️ **Cloudflare API 토큰은 `cfut_` 로 시작하는 53자**입니다 (`cfut_` + 49자).
   `cfut_` 접두사를 떼지 말고 **그대로** 넣으세요. (전역 API 키인 37자리 16진수도
   API 토큰이 아니므로 쓰면 안 됩니다.)

   붙여넣기 사고는 `worker/ci/deploy.sh` 가 알아서 복구합니다.
   끝에 따라온 줄바꿈·CR, 앞뒤 공백, 감싼 따옴표·역따옴표, `이름=값` / `Bearer 값` 형태의
   이름표, 토큰을 두 번 붙여넣은 경우, 보이지 않는 문자(ZWSP·NBSP·BOM)까지 모두
   걷어내고 **첫 토큰만 골라** 진행합니다.
   정말로 토큰을 못 찾으면 실패하면서, 값은 노출하지 않고 **길이만** 알려 줍니다.

2. **Actions** 탭 → **배포 (Cloudflare Workers)** → **Run workflow** (또는 `main` 에 푸시)

   입력값이 없습니다. **몇 번을 실행해도 안전**합니다.
   D1·R2 가 없으면 만들고, 이미 있으면 그대로 씁니다.
   현장 데이터는 `sites` 가 비어 있을 때만 들어가므로, 지운 현장이 되살아나지 않습니다.

3. 배포 스크립트가 하는 일 (`worker/ci/deploy.sh`)

   | 순서 | 내용 |
   |---|---|
   | 비밀값 정리 | 붙여넣기 사고 복구 → 없으면 값 노출 없이 진단표 출력 |
   | 연결 확인 | `wrangler whoami` (여기서 **가장 먼저** 실패를 알립니다) |
   | 의존성 | `npm ci` |
   | D1 준비 | `d1 list` 로 확인 → 없으면 `d1 create` |
   | R2 준비 | `r2 bucket list` 로 확인 → 없으면 `r2 bucket create` |
   | D1 주소 채우기 | 실제 `database_id` 를 찾아 **실행 환경의** `wrangler.toml` 에만 반영 |
   | 스키마 | `schema.sql` (전부 `IF NOT EXISTS` 라 매번 실행해도 안전) |
   | 현장 데이터 | `sites` 가 0건일 때만 `seed.sql` |
   | 빌드 | `npm run build` (타입 검사 포함) |
   | 배포 | `wrangler deploy -c worker/wrangler.toml` |

   `database_id` 는 실행할 때마다 자동으로 찾으므로, 이 파일의 placeholder 를 직접
   고치지 않아도 됩니다. 다만 로그에 찍힌 값을 `worker/wrangler.toml` 에 커밋해 두면
   조회 단계를 줄일 수 있습니다.

배포 후 주소 하나로 앱이 열립니다 (`https://gubo-safety-api.<계정>.workers.dev`).

### C. 손으로 실행 (스크립트 없이 명령만 직접)

```bash
npx wrangler whoami                          # 인증 확인
npx wrangler d1 create gubo-safety-db        # 나온 database_id 를 wrangler.toml 에
npx wrangler r2 bucket create gubo-safety-files
npm run build                                # dist/ 먼저
npx wrangler d1 execute gubo-safety-db --remote --file=worker/schema.sql
npx wrangler d1 execute gubo-safety-db --remote --file=worker/seed.sql
npx wrangler deploy -c worker/wrangler.toml
```

### D. Genspark 관리형 호스팅
1. `.tables/schema.json` 프로비저닝 경로로 D1 이 생성되면 `wrangler.toml` 의 `database_id` 는
   파이프라인이 자동으로 덮어씁니다 (placeholder 그대로 두어도 됨).
2. `gsk hosted deploy` → 사용자 승인 → `gsk hosted action_wait`.
3. ⚠️ **KV · Durable Objects · queues · hyperdrive · vectorize · services · `triggers` 를
   추가하면 배포가 실패합니다. 이 파일에는 넣지 마세요.**

## 첫 계정 만들기

**자동입니다.** 서버는 `/api/auth/*` 요청이 올 때 계정이 0건이면
`goobo90 / goobo90` 최고관리자를 만듭니다 (`lib/bootstrap.ts`).

- `must_change_password = 1` 이므로 화면에서 기본 비밀번호 경고가 뜹니다.
- ⚠️ 배포 직후에는 **누구나** 기본 계정으로 들어올 수 있습니다.
  첫 로그인 후 **즉시 비밀번호를 바꾸세요.**
- 이미 쓰던 계정이 있으면 백업 JSON 의 `salt` + `passwordHash` 를
  `POST /api/accounts` 로 넘겨 **비밀번호를 모른 채 이전**할 수도 있습니다.


## 인증 설계 요점

- 세션 토큰 원본은 **HttpOnly 쿠키에만** 있고, D1 에는 **SHA-256 해시만** 저장합니다.
  → localStorage 를 조작해 관리자가 되는 현재 구멍이 닫힙니다.
- 비밀번호 해시 규칙은 앱과 동일: `hex(SHA-256(\`${salt}:${password}\`))`.
- 비밀번호 변경·계정 중지 시 해당 계정의 세션을 즉시 삭제합니다.
- 강제 지점(§7) 6곳 중 1·2·6번(`GET /api/sites` 필터, 현장별 접근, 계정↔현장 배정)이
  이번 단계에 포함됐습니다. 문서 다운로드 관련 3곳은 파일 계층 이전(2단계)에서 연결됩니다.
- 화면 쪽도 이제 서버 세션을 씁니다 (`src/utils/auth.ts`).
  - 로그인: `POST /api/auth/login` → 쿠키 발급 → 성공 시 세션 정보를 화면용으로 기록
  - 새로고침: `GET /api/auth/me` 로 쿠키만 보고 로그인 상태 복원
  - 로그아웃: `POST /api/auth/logout` 으로 서버 세션까지 폐기
  - 서버 모드에서만 위 경로를 타고, **로컬 모드는 예전 동작 그대로**입니다.

## 서버 모드에서 데이터가 흐르는 방식

화면 코드 28곳이 `getSites()` 를 **동기**로 읽고 있어서, 호출부를 async 로 바꾸지 않았습니다.
대신 서버 응답을 로컬 사본에 채워 넣는 방식(미러링)을 씁니다.

- 읽기: 로그인·새로고침 때 `GET /api/sites` → `saveSites` / `saveCompletedSites`
  → 기존 `getSites()` 가 그대로 최신 서버 값을 돌려줍니다.
- 쓰기: 화면에서 먼저 로컬을 고친 뒤 서버에 반영합니다
  (`pushSiteCreate` / `pushSiteUpdate` / `pushSiteDelete` / `pushSiteStatus`).
- 서버가 죽거나 오프라인이면 `OfflineGuard` 배너가 뜨고, 로컬 사본으로 화면은 계속 보입니다.

## 이번 단계에서 하지 않은 것

- 현장 **정보·서류·첨부파일**은 여전히 로컬(IndexedDB)입니다 — 설계서 2단계(R2)에서 이전합니다.
- 서류 파일 업로드/다운로드(2단계), 서류 메타 async 개편(3단계), PDF 확정본(5단계).
- `triggers`(cron) 대신 만료 세션을 요청 시 지연 정리합니다.

## 계정 · 감사 로그 연동 (`src/utils/adminServerSync.ts`)

로그인은 D1 에서 검사하는데 계정 목록·감사 로그는 브라우저 사본을 읽고 있어서,
서버 모드에서 화면과 실제 데이터가 어긋나던 문제를 닫았습니다.

- **계정 목록**: `GET /api/accounts` (최고관리자 전용) → 화면에 그대로 반영
- **계정 쓰기**: 추가·성명/권한 변경·사용 중지·비밀번호 재설정·삭제를 서버에 먼저 반영하고,
  성공하면 목록을 다시 읽어옵니다. 마지막 최고관리자 보호는 서버가 판정합니다.
- **감사 로그**: `GET /api/audit` 로 **서버가 필터·정렬·기간을 처리**합니다.
  덕분에 최근 500건이 아니라 전체 기간에서 조건에 맞는 기록을 가져옵니다.
- **감사 로그 삭제 불가**: 서버는 append-only 라 삭제 API 를 두지 않았습니다.
  서버 모드에서는 '전체 삭제' 버튼이 비활성화되고, CSV 내려받기만 남깁니다.

⚠️ 서버 계정 사본은 **로컬 계정과 다른 키**(`gubo_server_accounts`)에 저장합니다.
   서버는 `salt`·`passwordHash` 를 내려주지 않아서, 같은 키에 덮어쓰면
   서버가 잠깐 죽어 로컬 모드로 떨어졌을 때 로그인이 망가집니다.
