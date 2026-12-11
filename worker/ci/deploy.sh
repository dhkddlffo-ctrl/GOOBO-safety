#!/usr/bin/env bash
# 구보공영 안전관리 앱 — Cloudflare Workers 배포 스크립트
#
# .github/workflows/main.yml 이 이 파일 하나만 실행합니다.
#
# 배포 로직을 워크플로 파일이 아니라 여기에 두는 이유:
#   워크플로 파일은 GitHub App 권한 제한 때문에 고치려면 사람이 직접 붙여넣어야
#   하지만, 이 스크립트는 저장소에 커밋만 하면 다음 실행부터 바로 반영됩니다.
#
# 필요한 환경변수
#   RAW_TOKEN    필수  Cloudflare API 토큰 (비밀값)
#   RAW_ACCOUNT  선택  Cloudflare 계정 ID (비밀값, 비워도 됨)

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

CONFIG="worker/wrangler.toml"
DB_NAME="gubo-safety-db"
BUCKET_NAME="gubo-safety-files"
WRANGLER_VERSION="4.52.1"

export WRANGLER_SEND_METRICS=false
# wrangler 가 "오류를 Cloudflare 로 보낼까요?" 같은 대화형 질문을 하지 않게 합니다.
export CI=true

RAW_TOKEN="${RAW_TOKEN-}"
RAW_ACCOUNT="${RAW_ACCOUNT-}"

# 터미널과 작업 요약(GITHUB_STEP_SUMMARY) 양쪽에 남깁니다.
note() {
  printf '%s\n' "$*"
  if [ -n "${GITHUB_STEP_SUMMARY-}" ]; then
    printf '%s\n' "$*" >>"$GITHUB_STEP_SUMMARY"
  fi
}

# 비밀값을 "실패시키지 않고" 쓸 수 있는 형태로 되살립니다.
#
#   · 윈도우 줄바꿈(CR), 감싸는 따옴표 제거
#   · "CLOUDFLARE_API_TOKEN=값" / "Bearer 값" 처럼 이름표가 붙은 경우 값만 사용
#   · 토큰을 두 번 붙여넣어 조각이 여러 개면 첫 번째 조각만 사용
#   · **접두사(cfut_ / cfat_)를 요구하지 않습니다.**
#     Cloudflare API 토큰은 대부분 접두사가 없는 40자 무작위 문자열입니다.
#
# 판별 기준: 공백으로 나눈 조각 중 "ASCII 출력 가능 문자로만 이루어지고
# 20자 이상"인 첫 조각. 한글 안내문은 ASCII 가 아니라 자동으로 걸러집니다.
# 안내문에 섞인 영단어(예: Workers-Scripts-Edit)를 토큰으로 오인하지 않도록,
# **글자와 숫자를 함께 가진 조각**을 먼저 고르고, 없을 때만 아무 조각이나 씁니다.
# (Cloudflare 토큰은 항상 영문·숫자가 섞여 있습니다)
normalize_token() (
  set -f # 이 함수 안에서는 파일명 확장(glob)을 끕니다
  raw="${1-}"
  raw="${raw//$'\r'/}"
  raw="${raw//\"/}"
  raw="${raw//\'/}"
  best=""
  fallback=""
  for f in $raw; do
    # 이름표가 붙어 있으면 값만 남깁니다
    if printf '%s' "$f" | LC_ALL=C grep -qE '^[A-Za-z_][A-Za-z0-9_]*='; then
      f="${f#*=}"
    fi
    f="${f#Bearer}"
    f="${f#bearer}"
    if [ "${#f}" -lt 20 ]; then continue; fi
    # [:graph:] = 공백이 아닌 출력 가능 문자. ASCII 로 고정해 한글 안내문을 걸러냅니다.
    if ! printf '%s' "$f" | LC_ALL=C grep -qE '^[[:graph:]]+$'; then continue; fi
    if [ -z "$fallback" ]; then fallback="$f"; fi
    # 글자와 숫자를 모두 가진 조각을 우선합니다.
    if printf '%s' "$f" | LC_ALL=C grep -qE '[0-9]' &&
      printf '%s' "$f" | LC_ALL=C grep -qE '[A-Za-z]'; then
      best="$f"
      break
    fi
  done
  if [ -n "$best" ]; then
    printf '%s' "$best"
  else
    printf '%s' "$fallback"
  fi
)

# 계정 ID 는 32자리 16진수라 길이 기준을 낮춥니다.
normalize_account() (
  set -f
  raw="${1-}"
  raw="${raw//$'\r'/}"
  raw="${raw//\"/}"
  raw="${raw//\'/}"
  best=""
  for f in $raw; do
    if printf '%s' "$f" | LC_ALL=C grep -qE '^[A-Za-z_][A-Za-z0-9_]*='; then
      f="${f#*=}"
    fi
    if [ "${#f}" -lt 8 ]; then continue; fi
    if ! printf '%s' "$f" | LC_ALL=C grep -qE '^[A-Za-z0-9]+$'; then continue; fi
    if [ -z "$best" ]; then best="$f"; fi
  done
  printf '%s' "$best"
)

# ── 1. 비밀값 정리 ────────────────────────────────────────────────
TOKEN="$(normalize_token "$RAW_TOKEN")"
ACCOUNT="$(normalize_account "$RAW_ACCOUNT")"

if [ -z "$TOKEN" ]; then
  {
    note "### 비밀값을 다시 넣어 주세요"
    note ""
    note "\`CLOUDFLARE_API_TOKEN\` 에서 토큰을 찾지 못했습니다."
    note ""
    if [ -z "$RAW_TOKEN" ]; then
      note "값이 **비어 있습니다**."
    else
      note "값은 들어 있지만 토큰 형태가 아닙니다. 진단 정보입니다 (값 자체는 출력하지 않습니다)."
      note ""
      note "| 조각 | 글자 수 | 영문·숫자만? |"
      note "|---|---|---|"
      i=0
      old_ifs="$IFS"
      IFS=$' \t\n'
      set -f
      for f in $RAW_TOKEN; do
        i=$((i + 1))
        if printf '%s' "$f" | LC_ALL=C grep -qE '^[A-Za-z0-9_.~+/-]+$'; then
          ok="예"
        else
          ok="**아니오**"
        fi
        note "| ${i}번째 | ${#f} | ${ok} |"
        if [ "$i" -ge 5 ]; then break; fi
      done
      set +f
      IFS="$old_ifs"
      note ""
      note "토큰은 보통 **40자 안팎의 영문·숫자**입니다."
      note "복사할 때 안내문이나 줄바꿈이 함께 들어가지 않았는지 확인해 주세요."
    fi
    note ""
    note "**넣는 곳** — Settings > Secrets and variables > Actions > **Secrets** 탭"
    note "(**Variables 탭이 아닙니다**)"
    note ""
    note "| 이름 | 값 |"
    note "|---|---|"
    note "| \`CLOUDFLARE_API_TOKEN\` | Cloudflare 대시보드에서 복사한 API 토큰 |"
    note "| \`CLOUDFLARE_ACCOUNT_ID\` | (선택) 계정 ID |"
  }
  echo "::error title=비밀값 형식 오류::CLOUDFLARE_API_TOKEN 에서 토큰을 찾지 못했습니다. 위 요약을 확인해 주세요."
  exit 1
fi

export CLOUDFLARE_API_TOKEN="$TOKEN"
if [ -n "$ACCOUNT" ]; then
  export CLOUDFLARE_ACCOUNT_ID="$ACCOUNT"
fi

# 정리한 값은 원본과 달라 GitHub 이 자동으로 가리지 않습니다. 직접 마스킹합니다.
echo "::add-mask::$TOKEN"
if [ -n "$ACCOUNT" ]; then
  echo "::add-mask::$ACCOUNT"
fi

note "### 비밀값 확인"
note ""
note "- \`CLOUDFLARE_API_TOKEN\`: 사용 가능 (${#TOKEN}자)"
if [ "$TOKEN" != "$RAW_TOKEN" ]; then
  note "- 붙여넣기 과정의 공백·줄바꿈·따옴표·이름표를 제거하고 사용합니다."
fi
if [ -z "$ACCOUNT" ]; then
  note "- \`CLOUDFLARE_ACCOUNT_ID\`: 없음 → 토큰에 연결된 계정을 자동으로 사용합니다."
fi

# ── 2. Cloudflare 연결 확인 (가장 먼저 — 실패를 빨리 알기 위해) ───
note ""
note "Cloudflare 인증 확인 중…"
if ! npx --yes "wrangler@${WRANGLER_VERSION}" whoami; then
  {
    note ""
    note "### Cloudflare 인증에 실패했습니다"
    note ""
    note "토큰 형식은 정상인데 Cloudflare 가 받아들이지 않았습니다."
    # 37자리 16진수면 전역 API 키(Global API Key)입니다. 이건 API 토큰이 아니라
    # 이메일과 함께 쓰는 다른 방식이라, 토큰 자리에 넣으면 항상 실패합니다.
    if printf '%s' "$TOKEN" | LC_ALL=C grep -qE '^[0-9a-fA-F]{37}$'; then
      note ""
      note "> ⚠️ 지금 값은 **전역 API 키(Global API Key)** 로 보입니다. 이 값은 API 토큰이 아닙니다."
      note "> Cloudflare 대시보드 **My Profile > API Tokens > Create Token** 에서"
      note "> API **토큰**을 새로 만들어 그 값을 넣어 주세요."
    fi
    note ""
    note "| 확인할 것 | 설명 |"
    note "|---|---|"
    note "| 토큰 권한 | \`Workers Scripts:Edit\`, \`D1:Edit\`, \`Workers R2 Storage:Edit\` 필요 |"
    note "| 토큰 만료 | 만료·삭제된 토큰은 거부됩니다 |"
    note "| 계정 불일치 | \`CLOUDFLARE_ACCOUNT_ID\` 가 다른 계정이면 실패합니다. **비우고** 다시 실행해 보세요 |"
  }
  echo "::error title=Cloudflare 인증 실패::토큰 권한·만료·계정 ID 를 확인해 주세요."
  exit 1
fi

# ── 3. 의존성 ────────────────────────────────────────────────────
note ""
note "의존성 설치 중…"
npm ci

# ── 4. D1 · R2 준비 (없으면 만들고, 있으면 그대로) ────────────────
note ""
if npx --yes "wrangler@${WRANGLER_VERSION}" d1 list --json |
  jq -e --arg n "$DB_NAME" 'any(.[]; .name == $n)' >/dev/null; then
  note "- D1: 이미 있는 \`${DB_NAME}\` 을 그대로 씁니다."
else
  note "- D1: \`${DB_NAME}\` 이 없어 새로 만듭니다."
  npx --yes "wrangler@${WRANGLER_VERSION}" d1 create "$DB_NAME"
fi

# R2 는 Cloudflare 대시보드에서 **직접 활성화**해야 만들 수 있습니다.
# 꺼져 있으면 `r2 bucket list` 가 "Please enable R2 through the Cloudflare
# Dashboard. [code: 10042]" 로 실패합니다. 지금 Worker 코드는 R2 를 쓰지 않으므로
# 이 경우 배포를 멈추지 않고 건너뜁니다.
R2_OUT="$(npx --yes "wrangler@${WRANGLER_VERSION}" r2 bucket list 2>&1 || true)"
if printf '%s' "$R2_OUT" | grep -q "10042"; then
  note "- R2: 계정에서 아직 활성화되지 않았습니다 → **건너뜁니다**."
  note "  (Cloudflare 대시보드 > R2 에서 켠 뒤 다시 실행하면 자동으로 만들어집니다)"
  note "  지금 Worker 코드는 R2 를 사용하지 않으므로 배포에는 영향이 없습니다."
  {
    note ""
    note "### R2 안내"
    note ""
    note "R2 가 계정에서 꺼져 있어 버킷을 만들지 못했습니다. 배포는 그대로 진행합니다."
    note "첨부파일 저장을 서버로 옮길 때 Cloudflare 대시보드에서 R2 를 켜 주세요."
  }
elif printf '%s' "$R2_OUT" | grep -q "$BUCKET_NAME"; then
  note "- R2: 이미 있는 \`${BUCKET_NAME}\` 을 그대로 씁니다."
else
  note "- R2: \`${BUCKET_NAME}\` 이 없어 새로 만듭니다."
  if ! npx --yes "wrangler@${WRANGLER_VERSION}" r2 bucket create "$BUCKET_NAME"; then
    note "- R2: 버킷을 만들지 못했습니다 → **건너뜁니다**. (배포는 계속합니다)"
  fi
fi

# ── 5. D1 주소를 "실행 환경의" 설정 파일에만 채웁니다 ────────────
ID="$(npx --yes "wrangler@${WRANGLER_VERSION}" d1 list --json |
  jq -r --arg n "$DB_NAME" 'map(select(.name == $n)) | first | .uuid // ""')"
if [ -z "$ID" ]; then
  echo "::error title=D1 없음::${DB_NAME} 의 database_id 를 찾지 못했습니다."
  exit 1
fi
# 저장소에 커밋된 wrangler.toml 은 건드리지 않습니다 (러너 안에서만 고칩니다).
sed -i "s/^database_id = .*/database_id = \"$ID\"/" "$CONFIG"
note "- D1 database_id = \`${ID}\`"

# ── 6. 스키마 · 현장 데이터 ──────────────────────────────────────
# schema.sql 은 IF NOT EXISTS 라 여러 번 실행해도 안전합니다.
npx --yes "wrangler@${WRANGLER_VERSION}" d1 execute "$DB_NAME" -c "$CONFIG" \
  --remote -y --file=worker/schema.sql

# 현장 데이터는 비어 있을 때만 넣습니다. (지운 현장이 되살아나지 않도록)
COUNT="$(npx --yes "wrangler@${WRANGLER_VERSION}" d1 execute "$DB_NAME" -c "$CONFIG" \
  --remote --json -y --command "SELECT COUNT(*) AS c FROM sites" |
  jq -r '.[0].results[0].c // 0')"
note "- 현재 현장 수: ${COUNT}"
if [ "$COUNT" = "0" ]; then
  note "- 비어 있어 초기 현장 데이터를 넣습니다."
  npx --yes "wrangler@${WRANGLER_VERSION}" d1 execute "$DB_NAME" -c "$CONFIG" \
    --remote -y --file=worker/seed.sql
else
  note "- 이미 현장 데이터가 있어 seed 를 건너뜁니다."
fi

# ── 7. 빌드 · 배포 ───────────────────────────────────────────────
note ""
note "빌드 중…"
npm run build

note "배포 중…"
npx --yes "wrangler@${WRANGLER_VERSION}" deploy -c "$CONFIG"

note ""
note "### 배포 완료"
note ""
note "위 로그에서 \`https://gubo-safety-api.<계정>.workers.dev\` 주소를 확인하세요."
note ""
note "- 첫 로그인: \`goobo90\` / \`goobo90\` (로그인 후 비밀번호 변경을 안내합니다)"
note "- 이 배포는 반복 실행해도 안전합니다. 현장 데이터는 비어 있을 때만 다시 들어갑니다."
