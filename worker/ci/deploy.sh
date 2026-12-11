#!/usr/bin/env bash
# 구보공영 안전관리 앱 — Cloudflare Workers 수동 배포 스크립트
#
# 필요할 때 이 스크립트 하나만 실행하면 됩니다.
#   bash worker/ci/deploy.sh
#
# 하는 일
#   1) 토큰 확인 (형식 정리 + Cloudflare 인증 확인)
#   2) D1 · R2 준비 (없으면 만들고, 있으면 그대로)
#   3) 스키마 입력 · 현장 데이터 입력 (비어 있을 때만)
#   4) 빌드 → 배포
#
# 몇 번을 실행해도 안전합니다. 이미 있는 자원은 그대로 씁니다.
#
# ── 토큰 넣는 곳 (아래 순서로 찾습니다) ─────────────────────────────
#   1) 환경변수 CLOUDFLARE_API_TOKEN
#   2) 환경변수 RAW_TOKEN
#   3) 파일 worker/ci/.cf-token   ← 이 파일은 .gitignore 에 있어 커밋되지 않습니다
#
#   토큰은 Cloudflare 대시보드 > My Profile > API Tokens 에서 만듭니다.
#   권한: Workers Scripts:Edit · D1:Edit · Workers R2 Storage:Edit

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

CONFIG="worker/wrangler.toml"
DB_NAME="gubo-safety-db"
BUCKET_NAME="gubo-safety-files"
TOKEN_FILE="worker/ci/.cf-token"
WRANGLER="npx --yes wrangler@4.52.1"

export WRANGLER_SEND_METRICS=false
# wrangler 가 "오류를 Cloudflare 로 보낼까요?" 같은 질문을 하지 않게 합니다.
export CI=true

say() { printf '%s\n' "$*"; }
step() { printf '\n── %s\n' "$*"; }

# 토큰 문자열에서 "토큰으로 쓸 수 있는 글자"만 남깁니다.
#   · 따옴표 · 역따옴표 · CR · 공백 · 눈에 안 보이는 문자(ZWSP 등)를 모두 제거
#   · "NAME=값" 이면 값만 사용
#   · 여러 줄이면 쓸 수 있는 첫 줄만 사용 (중복 붙여넣기 대응)
#
# ⚠️ 남기는 글자는 영문 · 숫자 · _ · - 뿐입니다.
#    마침표(.) 와 물결표(~) 는 남기면 안 됩니다. Cloudflare 가 Authorization 헤더를
#    "Invalid format for Authorization header [code: 6111]" 로 거부하기 때문입니다.
#    (실제로 확인함: 영숫자만이면 통과, . 이나 ~ 가 한 글자라도 섞이면 6111)
clean_token() {
  local raw="${1-}" line cand best=""
  raw="${raw//$'\r'/}"
  while IFS= read -r line; do
    # 이름표가 붙어 있으면 값만 (마지막 = 뒤)
    case "$line" in
      *=*) line="${line##*=}" ;;
    esac
    # 토큰에 쓰이는 글자만 남깁니다 (영문 · 숫자 · _ · -)
    cand="$(printf '%s' "$line" | LC_ALL=C tr -dc 'A-Za-z0-9_-')"
    # "Bearer" 같은 이름표가 남아 있으면 떼어냅니다
    cand="${cand#Bearer}"
    cand="${cand#bearer}"
    if [ "${#cand}" -ge 20 ]; then
      best="$cand"
      break
    fi
  done <<<"$raw"
  printf '%s' "$best"
}

# wrangler 의 --json 출력을 읽습니다.
# jq 가 없는 환경(윈도우 Git Bash 등)에서도 돌도록 node 로 읽습니다.
# node 는 wrangler 를 실행하는 데 이미 필요합니다.

# stdin 의 D1 목록에 해당 이름이 있으면 종료코드 0
json_d1_has() {
  node -e '
    let s = "";
    process.stdin.on("data", d => (s += d)).on("end", () => {
      try {
        const list = JSON.parse(s);
        const hit = Array.isArray(list) && list.some(x => x && x.name === process.argv[1]);
        process.exit(hit ? 0 : 1);
      } catch {
        process.exit(1);
      }
    });
  ' "$1"
}

# stdin 의 D1 목록에서 해당 이름의 uuid 를 출력 (없으면 빈 문자열)
json_d1_id() {
  node -e '
    let s = "";
    process.stdin.on("data", d => (s += d)).on("end", () => {
      let out = "";
      try {
        const list = JSON.parse(s);
        const hit = (Array.isArray(list) ? list : []).find(x => x && x.name === process.argv[1]);
        if (hit) out = hit.uuid || "";
      } catch {}
      process.stdout.write(out);
    });
  ' "$1"
}

# stdin 의 d1 execute --json 결과에서 첫 행 첫 열 값을 출력 (없으면 0)
json_first_cell() {
  node -e '
    let s = "";
    process.stdin.on("data", d => (s += d)).on("end", () => {
      let out = "0";
      try {
        const r = JSON.parse(s);
        const row = Array.isArray(r) && r[0] && r[0].results && r[0].results[0];
        if (row) out = String(Object.values(row)[0] ?? 0);
      } catch {}
      process.stdout.write(out);
    });
  '
}

# ── 1. 토큰 확인 ──────────────────────────────────────────────────
step "1/5 토큰 확인"

RAW_TOKEN="${CLOUDFLARE_API_TOKEN:-${RAW_TOKEN:-}}"
TOKEN_SOURCE="환경변수"
if [ -z "$RAW_TOKEN" ] && [ -f "$TOKEN_FILE" ]; then
  RAW_TOKEN="$(cat "$TOKEN_FILE")"
  TOKEN_SOURCE="파일 $TOKEN_FILE"
fi

if [ -z "$RAW_TOKEN" ]; then
  say "토큰을 찾지 못했습니다."
  say ""
  say "아래 중 하나로 넣어 주세요."
  say "  1) 환경변수   export CLOUDFLARE_API_TOKEN=...   후 다시 실행"
  say "  2) 파일       echo '토큰' > $TOKEN_FILE   후 다시 실행"
  say ""
  say "$TOKEN_FILE 은 .gitignore 에 있어 커밋되지 않습니다."
  exit 1
fi

TOKEN="$(clean_token "$RAW_TOKEN")"
if [ -z "$TOKEN" ]; then
  say "토큰을 읽었지만 쓸 수 있는 형태가 아닙니다. (값은 출력하지 않습니다)"
  say "  원본 길이: $(printf '%s' "$RAW_TOKEN" | wc -c | tr -d ' ')바이트"
  say "  Cloudflare API 토큰은 cfut_ 또는 cfat_ 로 시작하는 53자입니다. 복사가 잘렸는지 확인해 주세요."
  exit 1
fi

export CLOUDFLARE_API_TOKEN="$TOKEN"
say "토큰 확인: ${#TOKEN}자 (가져온 곳: $TOKEN_SOURCE)"

# 토큰 값 자체는 절대 찍지 않습니다. 접두사 종류만 알려 줍니다.
#   cfut_ = 사용자 소유 토큰, cfat_ = 계정 소유 토큰. 둘 다 정상이고 wrangler 가 받습니다.
case "$TOKEN" in
  cfut_*) say "  종류: 사용자 소유 토큰 (cfut_)" ;;
  cfat_*) say "  종류: 계정 소유 토큰 (cfat_)" ;;
  *) say "  ⚠️ cfut_ / cfat_ 접두사가 없습니다. Cloudflare API 토큰이 맞는지 확인해 주세요." ;;
esac

if [ "$TOKEN" != "$RAW_TOKEN" ]; then
  say "  붙여넣기 과정의 공백·따옴표·줄바꿈·보이지 않는 문자를 제거했습니다."
fi

# 정상 길이는 접두사 5자 + 48자 = 53자입니다. 다르면 복사 사고를 의심합니다.
if [ "${#TOKEN}" -ne 53 ]; then
  say "  ⚠️ 길이가 53자가 아닙니다. (지금 ${#TOKEN}자)"
  say "     정상: cfut_ 또는 cfat_ + 48자 = 53자"
  say "     붙여넣기가 잘렸거나, 다른 값(계정 ID 등)이 섞였을 수 있습니다."
fi

# 계정 ID 는 선택입니다. 없으면 토큰에 연결된 계정을 자동으로 씁니다.
if [ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  say "계정 ID: 환경변수에서 가져왔습니다."
else
  say "계정 ID: 없음 → 토큰에 연결된 계정을 자동으로 사용합니다."
fi

say ""
say "Cloudflare 인증 확인 중…"
if ! $WRANGLER whoami; then
  say ""
  say "### Cloudflare 인증에 실패했습니다"
  say "토큰 형식은 정상인데 Cloudflare 가 받아들이지 않았습니다."
  say ""
  say "| 확인할 것 | 설명 |"
  say "|---|---|"
  say "| 토큰 권한 | Workers Scripts:Edit · D1:Edit · Workers R2 Storage:Edit |"
  say "| 토큰 만료 | 만료·삭제·Roll 된 토큰은 거부됩니다 |"
  say "| 계정 불일치 | CLOUDFLARE_ACCOUNT_ID 가 다른 계정이면 실패합니다. 비우고 다시 실행해 보세요 |"
  exit 1
fi

# ── 2. D1 · R2 준비 ──────────────────────────────────────────────
step "2/5 D1 · R2 준비"

if $WRANGLER d1 list --json | json_d1_has "$DB_NAME"; then
  say "- D1: 이미 있는 $DB_NAME 을 그대로 씁니다."
else
  say "- D1: $DB_NAME 이 없어 새로 만듭니다."
  $WRANGLER d1 create "$DB_NAME"
fi

# R2 는 Cloudflare 대시보드에서 직접 활성화해야 만들 수 있습니다.
# 꺼져 있으면 code 10042 로 실패하는데, 지금 Worker 코드는 R2 를 쓰지 않으므로
# 그 경우 배포를 멈추지 않고 건너뜁니다.
R2_OUT="$($WRANGLER r2 bucket list 2>&1 || true)"
if printf '%s' "$R2_OUT" | grep -q "10042"; then
  say "- R2: 계정에서 아직 활성화되지 않았습니다 → 건너뜁니다."
  say "  (대시보드 > R2 에서 켠 뒤 다시 실행하면 자동으로 만들어집니다)"
elif printf '%s' "$R2_OUT" | grep -q "$BUCKET_NAME"; then
  say "- R2: 이미 있는 $BUCKET_NAME 을 그대로 씁니다."
else
  say "- R2: $BUCKET_NAME 이 없어 새로 만듭니다."
  $WRANGLER r2 bucket create "$BUCKET_NAME" ||
    say "- R2: 버킷을 만들지 못했습니다 → 건너뜁니다. (배포는 계속합니다)"
fi

# ── 3. D1 주소 · 스키마 · 현장 데이터 ─────────────────────────────
step "3/5 D1 주소 · 스키마 · 현장 데이터"

ID="$($WRANGLER d1 list --json | json_d1_id "$DB_NAME")"
if [ -z "$ID" ]; then
  say "D1 $DB_NAME 의 database_id 를 찾지 못했습니다."
  exit 1
fi
# 설정 파일의 placeholder 를 실제 값으로 맞춥니다 (이미 맞으면 그대로).
sed -i "s/^database_id = .*/database_id = \"$ID\"/" "$CONFIG"
say "- database_id = $ID"

# schema.sql 은 IF NOT EXISTS 라 여러 번 실행해도 안전합니다.
$WRANGLER d1 execute "$DB_NAME" -c "$CONFIG" --remote -y --file=worker/schema.sql

# 현장 데이터는 비어 있을 때만 넣습니다. (지운 현장이 되살아나지 않도록)
COUNT="$($WRANGLER d1 execute "$DB_NAME" -c "$CONFIG" \
  --remote --json -y --command "SELECT COUNT(*) AS c FROM sites" | json_first_cell)"
say "- 현재 현장 수: $COUNT"
if [ "$COUNT" = "0" ]; then
  say "- 비어 있어 초기 현장 데이터를 넣습니다."
  $WRANGLER d1 execute "$DB_NAME" -c "$CONFIG" --remote -y --file=worker/seed.sql
else
  say "- 이미 현장 데이터가 있어 seed 를 건너뜁니다."
fi

# ── 4. 빌드 ──────────────────────────────────────────────────────
step "4/5 빌드 (타입 검사 + 화면 빌드)"
npm run build

# ── 5. 배포 ──────────────────────────────────────────────────────
step "5/5 배포"
$WRANGLER deploy -c "$CONFIG"

say ""
say "배포 완료. 위 로그의 주소를 확인하세요."
say "- 첫 로그인: goobo90 / goobo90 (로그인 후 비밀번호를 바꿔 주세요)"
