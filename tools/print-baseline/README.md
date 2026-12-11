# 인쇄 12종 기준본 (Print Baseline)

폰트를 교체하기 **전** 상태의 인쇄 결과물을 고정해 두는 도구입니다.
폰트 교체 후 같은 스크립트를 돌려 픽셀·페이지 수를 비교하면,
레이아웃이 틀어졌는지 자동으로 판정할 수 있습니다.

## 왜 필요한가

이 앱은 웹폰트를 내장하지 않고 `'Malgun Gothic'`(윈도우 전용)을 1순위로 씁니다.
그래서 **같은 코드라도 실행 환경마다 글자 폭이 달라집니다.**

기준본을 그냥 아무 환경에서 뽑으면, 나중에 폰트를 넣었을 때
"실제로는 안 바뀐 것"이 바뀐 것처럼 보이거나 그 반대가 됩니다.
그래서 **폰트를 고정한 상태에서** 뽑습니다.

## 폰트 고정 방법

`capture.mjs` 가 캡처 직전에 아래 스타일을 주입합니다.

```css
@font-face { font-family:'PinKR'; src: local('Noto Sans CJK KR'); font-weight:400; }
@font-face { font-family:'PinKR'; src: local('Noto Sans CJK KR Bold'); font-weight:700; }
@media print { body, body * { font-family:'PinKR', sans-serif !important; } }
```

**측정으로 확인한 사실**

| 방법 | 결과 |
|---|---|
| 아무 처리 없음 | 한글이 **WenQuanYi Zen Hei**(중국어 폰트)로 렌더 → 한국어 서식과 다름 |
| `FONTCONFIG_FILE` 별칭 | ❌ Chromium 이 무시함 (`fc-match`는 바뀌지만 렌더는 그대로) |
| `@font-face` + `local()` | ✅ **적용됨** (한글 16자 폭 280px → 252px) |

그래서 `fonts.conf` 는 참고용으로만 남겨 두고, 실제 고정은 CSS 로 합니다.

> ⚠️ **이 기준본은 "리눅스 + Noto Sans CJK KR" 렌더입니다.**
> 사무실 윈도우 PC의 맑은 고딕 렌더와는 글자 모양이 다릅니다.
> 목적은 **동일 환경에서의 전/후 비교**이며, 윈도우 실물과의 일치가 아닙니다.

## 사용법 — 리눅스/맥 (기본, 폰트 고정)

개발 서버(포트 3000)가 떠 있어야 합니다.

```bash
cd /home/user/webapp
npm run dev          # 다른 터미널에서

# 기준본 생성 (폰트 고정 O — Noto Sans CJK KR)
node tools/print-baseline/capture.mjs          # 12종 전부
node tools/print-baseline/capture.mjs policy   # 그룹만 (policy|risk|high|accident|report)

# 규격 검증
node tools/print-baseline/verify.mjs
```

## 사용법 — 윈도우 실물 기준본 (맑은 고딕)

**이 절차는 사무실 윈도우 PC에서 직접 실행해야 합니다.**
맑은 고딕이 설치된 PC에서 뽑아야 "실물" 기준본이 됩니다. 리눅스 샌드박스에서는 만들 수 없습니다.

### 1) 준비 (최초 1회)

```powershell
cd C:\경로\GOOBO-safety

npm install                 # 의존성
npm i -D playwright         # 기준본 도구 전용 (앱 번들에는 포함되지 않음)
npx playwright install chromium
```

### 2) 개발 서버 실행

```powershell
npm run dev
```

> ⚠️ `npm run preview`(빌드 결과물)로는 **안 됩니다.** 기준본 스크립트가
> `import('/src/utils/*.ts')` 로 앱의 실제 팩토리를 불러와 시드하기 때문에
> Vite 개발 서버가 필요합니다.

### 3) 기준본 생성 (다른 터미널)

```powershell
node tools/print-baseline/capture.mjs --no-pin-font --out=docs/print-baseline-win
```

- `--no-pin-font` — **윈도우에서는 필수입니다.**
  빼먹으면 맑은 고딕 대신 Noto 로 강제 교체되어 리눅스 기준본과 같은 것이 나옵니다. "실물"이 아니게 됩니다.
- `--out=docs/print-baseline-win` — 기존 `docs/print-baseline`(리눅스 판)을 덮어쓰지 않습니다.

그룹만 뽑으려면 앞에 그룹명을 붙입니다.

```powershell
node tools/print-baseline/capture.mjs policy --no-pin-font --out=docs/print-baseline-win
```

### 4) 규격 검증

```powershell
node tools/print-baseline/verify.mjs --out=docs/print-baseline-win
```

PowerShell 에서는 환경변수 대신 그냥 `--out=` 을 쓰세요. (cmd 에서 환경변수로 넘기려면 `set BASELINE_OUT=docs/print-baseline-win`)

### 5) 결과 확인

`docs/print-baseline-win/` 에 PDF 12건 + `manifest.json` 이 생깁니다.

| 확인 항목 | 정상 |
|---|---|
| `verify.mjs` 출력 | `12/12 통과` |
| PDF 글자 모양 | 맑은 고딕 (Noto 아님) |
| 페이지 수 | 01~05 · 09~12 → 1장, 06 → 4장, 07·08 → 2장, 10 → 2장 |

### 6) 회신

`docs/print-baseline-win/` 폴더를 그대로 커밋해 주시면
제가 리눅스 판과 대조해 **어느 서식이 환경에 민감한지** 표로 정리해 드립니다.

## 두 기준본의 역할

| 기준본 | 환경 | 폰트 | 검증할 수 있는 것 |
|---|---|---|---|
| `docs/print-baseline/` | 리눅스 | Noto Sans CJK KR (고정) | **폰트 교체 전/후 상대 비교** — 내가 넣은 폰트 때문에 레이아웃이 틀어졌는가 |
| `docs/print-baseline-win/` | 윈도우 | **맑은 고딕 (실물)** | **사무실 실물과 같은가** — 배포 후 인쇄가 사무실과 일치하는가 |

둘은 대체 관계가 아니라 **보완 관계**입니다. 리눅스 판은 앞으로의 회귀 감시용,
윈도우 판은 최종 인쇄 품질의 기준입니다.

## 산출물

```
docs/print-baseline/
  ├─ 01-policy-a4.pdf          safety-policy-page          A4 세로
  ├─ 02-policy-a3.pdf          safety-policy-a3-page       A3 세로
  ├─ 03-plan-a4.pdf            safety-policy-plan-page     A4 가로
  ├─ 04-plan-a3.pdf            safety-policy-plan-a3-page  A3 가로
  ├─ 05-risk.pdf               risk-assessment-page        A4 가로
  ├─ 06-accident-report.pdf    accident-report-page        A4 세로
  ├─ 07-accident-review.pdf    accident-review-page        A4 세로
  ├─ 08-disease-opinion.pdf    disease-opinion-page        A4 세로
  ├─ 09-high-grade.pdf         high-grade-page             A4 가로
  ├─ 10-org-chart.pdf          so-chart-page               A4 가로
  ├─ 11-report-portrait.pdf    report-portrait-page        A4 세로
  ├─ 12-report-landscape.pdf   report-landscape-page       A4 가로
  └─ manifest.json             기대 규격 · 실제 측정값 · sha256
```

## 판정 기준

- **페이지 수가 늘어나면 실패** (A4 1장 → 2장은 서식 위반)
- 용지 크기(가로/세로, A4/A3)가 달라지면 실패
- 페이지 수·용지가 같으면 통과, 픽셀 차이는 눈으로 확인

`manifest.json` 의 `expect` 값과 측정값이 다르면 스크립트가 경고합니다.

## 주의

- 이 스크립트는 **저장소 파일을 수정하지 않습니다.** 로컬 저장소에만 시드합니다.
- 브라우저 세션은 매번 새로 만들어 이전 상태가 섞이지 않습니다.
- PDF를 git에 넣으므로 용량이 커지면 PNG로 전환을 검토합니다.
