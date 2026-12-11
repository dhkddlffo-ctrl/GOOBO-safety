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

## 사용법

개발 서버(포트 3000)가 떠 있어야 합니다.

```bash
cd /home/user/webapp
npm run dev          # 다른 터미널에서

# 기준본 생성
node tools/print-baseline/capture.mjs          # 12종 전부
node tools/print-baseline/capture.mjs policy   # 그룹만 (policy|risk|high|accident|report)

# 규격 검증
node tools/print-baseline/verify.mjs
```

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
