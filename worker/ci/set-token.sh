#!/usr/bin/env bash
# Cloudflare API 토큰을 worker/ci/.cf-token 에 안전하게 넣습니다.
#
#   bash worker/ci/set-token.sh             ← 실행하면 토큰을 숨김 입력으로 받습니다
#   bash worker/ci/set-token.sh --verify    ← 넣은 뒤 Cloudflare 인증까지 확인합니다
#
# 다른 방법 (자동화·파이프용)
#   CF_TOKEN="토큰" bash worker/ci/set-token.sh
#   printf '%s' "토큰" | bash worker/ci/set-token.sh
#
# 하는 일
#   · 붙여넣은 값에서 따옴표 · 공백 · 줄바꿈 · 보이지 않는 문자를 걷어냅니다
#   · 형식(길이 · 접두사)을 확인합니다
#   · 파일을 본인만 읽을 수 있게(600) 저장합니다
#   · .gitignore 로 커밋되지 않는지 확인합니다
#   · 토큰 값은 화면에 절대 찍지 않습니다
#
# ⚠️ 토큰에 쓸 수 있는 글자는 영문 · 숫자 · _ · - 뿐입니다.
#    마침표(.)와 물결표(~)가 한 글자라도 섞이면 Cloudflare 가
#    "Invalid format for Authorization header [code: 6111]" 로 거부합니다.
#    (실제로 확인한 내용이라 여기서 미리 걷어냅니다)

set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

TOKEN_FILE="worker/ci/.cf-token"
VERIFY=0
for arg in "$@"; do
  case "$arg" in
    --verify) VERIFY=1 ;;
    -h | --help)
      sed -n '2,21p' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    *)
      printf '알 수 없는 옵션입니다: %s\n' "$arg"
      exit 2
      ;;
  esac
done

say() { printf '%s\n' "$*"; }

# 토큰으로 쓸 수 있는 글자만 남기고, "NAME=값" / "Bearer 값" 껍데기를 벗깁니다.
clean_token() {
  local raw="${1-}" line cand best=""
  raw="${raw//$'\r'/}"
  while IFS= read -r line; do
    case "$line" in
      *=*) line="${line##*=}" ;;
    esac
    cand="$(printf '%s' "$line" | LC_ALL=C tr -dc 'A-Za-z0-9_-')"
    cand="${cand#Bearer}"
    cand="${cand#bearer}"
    if [ "${#cand}" -ge 20 ]; then
      best="$cand"
      break
    fi
  done <<<"$raw"
  printf '%s' "$best"
}

# ── 1. 토큰 받기 ─────────────────────────────────────────────────
RAW=""
if [ -n "${CF_TOKEN:-}" ]; then
  RAW="$CF_TOKEN"
  say "- 환경변수 CF_TOKEN 에서 읽었습니다."
elif [ -t 0 ]; then
  say ""
  say "Cloudflare API 토큰을 붙여넣고 Enter 를 누르세요."
  say "(입력은 화면에 보이지 않습니다)"
  printf '> '
  IFS= read -rs RAW || true
  say ""
else
  RAW="$(cat)"
  say "- 표준입력에서 읽었습니다. (쉘 기록에 남지 않게 조심하세요)"
fi

if [ -z "${RAW//[[:space:]]/}" ]; then
  say ""
  say "### 토큰이 비어 있습니다"
  say "토큰을 넣는 세 가지 방법 중 하나를 쓰세요."
  say ""
  say "| 방법 | 명령 |"
  say "|---|---|"
  say "| 숨김 입력 (권장) | bash worker/ci/set-token.sh |"
  say "| 환경변수 | CF_TOKEN=\"토큰\" bash worker/ci/set-token.sh |"
  say "| 파이프 | printf '%s' \"토큰\" \\| bash worker/ci/set-token.sh |"
  say ""
  say "⚠️ 토큰을 채팅에 붙여넣지 마세요."
  exit 1
fi

TOKEN="$(clean_token "$RAW")"
unset RAW

if [ "${#TOKEN}" -lt 20 ]; then
  say ""
  say "### 토큰으로 쓸 만한 값이 없습니다"
  say "붙여넣은 내용에서 영문·숫자가 거의 남지 않았습니다."
  say "Cloudflare 대시보드 > My Profile > API Tokens 에서 다시 복사해 주세요."
  exit 1
fi

# ── 2. 형식 확인 (값은 찍지 않고 길이·접두사만) ─────────────────────
say "- 정리 후 길이: ${#TOKEN}자"

case "$TOKEN" in
  cfut_*) say "- 종류: 사용자 소유 토큰 (cfut_)" ;;
  cfat_*) say "- 종류: 계정 소유 토큰 (cfat_)" ;;
  *)
    say "- ⚠️ cfut_ / cfat_ 접두사가 없습니다."
    say "  Cloudflare API 토큰이 아닌 다른 값일 수 있습니다. 계속 진행하지만 확인해 주세요."
    ;;
esac

if [ "${#TOKEN}" -ne 53 ]; then
  say "- ⚠️ 길이가 53자가 아닙니다. (지금 ${#TOKEN}자)"
  say "  정상: cfut_ 또는 cfat_ + 48자 = 53자"
  say "  복사가 잘렸거나, 다른 값이 섞였을 수 있습니다."
fi

# ── 3. 저장 (본인만 읽기) ────────────────────────────────────────
umask 077
mkdir -p "$(dirname "$TOKEN_FILE")"
printf '%s\n' "$TOKEN" >"$TOKEN_FILE"
chmod 600 "$TOKEN_FILE"
unset TOKEN

say "- 저장: $TOKEN_FILE (권한 600)"

# ── 4. 커밋되지 않는지 확인 ──────────────────────────────────────
if git rev-parse --git-dir >/dev/null 2>&1; then
  if git check-ignore -q "$TOKEN_FILE"; then
    say "- .gitignore 확인: 커밋되지 않습니다 (정상)"
  else
    say "- ⚠️ .gitignore 에 $TOKEN_FILE 이 없습니다! 커밋되면 토큰이 유출됩니다."
    say "  .gitignore 에 아래 줄을 추가한 뒤 다시 실행하세요:"
    say "    $TOKEN_FILE"
    exit 1
  fi
fi

# ── 5. (선택) 인증 확인 ──────────────────────────────────────────
if [ "$VERIFY" -eq 1 ]; then
  say ""
  say "Cloudflare 인증 확인 중…"
  if CLOUDFLARE_API_TOKEN="$(cat "$TOKEN_FILE")" \
      npx --yes wrangler@4.52.1 whoami 2>&1 | tail -15; then
    say ""
    say "- 인증 확인 통과"
  else
    say ""
    say "### Cloudflare 인증에 실패했습니다"
    say "| 확인할 것 | 설명 |"
    say "|---|---|"
    say "| 토큰 권한 | Workers Scripts:Edit · D1:Edit · Workers R2 Storage:Edit |"
    say "| 토큰 만료 | 만료·삭제·Roll 된 토큰은 거부됩니다 |"
    say "| 계정 불일치 | CLOUDFLARE_ACCOUNT_ID 가 다른 계정이면 실패합니다 |"
    exit 1
  fi
fi

say ""
say "다음: bash worker/ci/deploy.sh"
