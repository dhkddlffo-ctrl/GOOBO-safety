#!/usr/bin/env node
/**
 * 인쇄 12종 기준본 생성기
 *
 * 폰트를 고정한 상태에서 12종 인쇄 서식을 PDF로 뽑아 보관합니다.
 * 폰트 교체 후 같은 스크립트를 다시 돌려 페이지 수·용지 크기를 비교하면
 * 레이아웃이 틀어졌는지 자동으로 판정할 수 있습니다.
 *
 * 사용법:
 *   node tools/print-baseline/capture.mjs [group] [옵션]
 *
 *   group  생략 시 전부. 지정 가능: policy | risk | high | accident | report
 *
 * 옵션 (윈도우 cmd/PowerShell 에서도 그대로 동작)
 *   --no-pin-font     폰트 고정을 끕니다. **윈도우 실물 기준본은 반드시 이 옵션**을 씁니다.
 *                     (맑은 고딕을 그대로 써야 "실물"이 됩니다)
 *   --out=DIR         출력 폴더. 윈도우는 `--out=docs/print-baseline-win` 권장
 *   --base=URL        개발 서버 주소 (기본 http://localhost:3000)
 *
 * 환경변수 (같은 뜻, CI 용)
 *   BASE_URL, BASELINE_OUT, BASELINE_NO_PIN_FONT=1
 *
 * ⚠️ 개발 서버(포트 3000)가 떠 있어야 합니다.
 * ⚠️ 이 스크립트는 저장소 파일을 수정하지 않고, 브라우저 저장소에만 시드합니다.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/* ---------------- CLI 옵션 ---------------- */
const ARGV = process.argv.slice(2);
const FLAGS = new Set(ARGV.filter(a => a.startsWith('--')));
const optValue = name => {
  const hit = ARGV.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};
const GROUP = ARGV.find(a => !a.startsWith('--'));

/**
 * Playwright 를 찾습니다.
 *
 * 이 저장소의 devDependencies 에는 없습니다(번들 크기를 늘리지 않으려고).
 * 그래서 ① PLAYWRIGHT_PATH 환경변수 → ② 로컬 node_modules → ③ 알려진 npx 캐시
 * 순서로 찾습니다. 윈도우에서 쓰려면 `npm i -D playwright` 만 하면 ②에서 잡힙니다.
 */
const loadPlaywright = async () => {
  const candidates = [
    process.env.PLAYWRIGHT_PATH,
    'playwright',
    '/opt/npm-cache/_npx/e41f203b7505f1fb/node_modules/playwright/index.js',
  ].filter(Boolean);

  for (const target of candidates) {
    try {
      const mod = await import(target);
      const pw = mod.default ?? mod;
      if (pw?.chromium) return pw;
    } catch {
      /* 다음 후보 */
    }
  }
  throw new Error(
    'Playwright 를 찾지 못했습니다.\n' +
      '  설치: npm i -D playwright && npx playwright install chromium\n' +
      '  또는 PLAYWRIGHT_PATH 로 경로를 지정하세요.',
  );
};

const pw = await loadPlaywright();

const { chromium } = pw;

const BASE = optValue('base') || process.env.BASE_URL || 'http://localhost:3000';
const OUT_DIR = path.resolve(optValue('out') || process.env.BASELINE_OUT || 'docs/print-baseline');

/**
 * 폰트 고정 사용 여부.
 *
 * - 리눅스(이 저장소 기본): Malgun Gothic 이 없어 중국어 폰트로 렌더되므로 **고정 필요**.
 * - 윈도우(맑은 고딕 실물): 진짜 맑은 고딕을 써야 하므로 **고정 금지** (`--no-pin-font`).
 */
const PIN_ENABLED = !FLAGS.has('--no-pin-font') && process.env.BASELINE_NO_PIN_FONT !== '1';

/** 관리자 세션 — 계정 분리 이후 평문 '1' 은 인증되지 않습니다. */
const SESSION = {
  accountId: 'print-baseline',
  username: 'goobo90',
  name: '최고관리자',
  role: 'owner',
  loginAt: new Date().toISOString(),
};

const MM = 72 / 25.4;
const A4P = { w: 210 * MM, h: 297 * MM };
const A4L = { w: 297 * MM, h: 210 * MM };
const A3P = { w: 297 * MM, h: 420 * MM };
const A3L = { w: 420 * MM, h: 297 * MM };

/* ------------------------------------------------------------------ */
/* 캡처 전용 스타일                                                     */
/* ------------------------------------------------------------------ */

/**
 * 폰트 고정 스타일.
 *
 * 앱은 웹폰트 없이 'Malgun Gothic'(윈도우 전용)을 씁니다. 리눅스에는 없어서
 * 그냥 두면 한글이 WenQuanYi(중국어 폰트)로 렌더되어 기준본이 무의미해집니다.
 * fontconfig(FONTCONFIG_FILE)는 Chromium 이 무시했고,
 * @font-face 의 local() 로 이름을 갈아끼우는 방식은 실제로 적용됩니다.
 * (측정: 한글 16자 폭 280px → 252px)
 *
 * ⚠️ 윈도우 실물 기준본에서는 이 스타일을 넣지 않습니다(PIN_ENABLED=false).
 *    넣으면 맑은 고딕 대신 Noto 로 바뀌어 "실물"이 아니게 됩니다.
 */
const PIN_FONT = `
@font-face { font-family:'PinKR'; src: local('Noto Sans CJK KR'); font-weight:400; font-display:block; }
@font-face { font-family:'PinKR'; src: local('Noto Sans CJK KR Bold'), local('Noto Sans CJK KR Medium'); font-weight:700; font-display:block; }
@media print { body, body * { font-family:'PinKR', sans-serif !important; } }
`;

/** 마법사의 특정 단계만 인쇄 (8개 서식이 한 DOM 에 모두 마운트되어 있음) */
const onlyStep = n =>
  `@media print { .rw-pane { display:none !important; } .rw-pane[data-step="${n}"] { display:block !important; } }`;

const applyCaptureStyle = async (page, extra = '') => {
  const css = (PIN_ENABLED ? PIN_FONT : '') + extra;
  if (css.trim()) await page.addStyleTag({ content: css });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.waitForTimeout(250);
};

/* ------------------------------------------------------------------ */
/* 공용 헬퍼                                                            */
/* ------------------------------------------------------------------ */

const gotoHash = async (page, hash) => {
  await page.goto(`${BASE}/#${hash}`, { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(600);
};

const clickText = async (page, selector, text, { exact = false } = {}) => {
  const loc = page.locator(selector).filter({ hasText: text });
  await (exact ? loc.first() : loc.first()).click();
  await page.waitForTimeout(350);
};

/**
 * 데모 데이터 시드.
 * 앱의 실제 팩토리 함수를 dev 서버에서 그대로 import 해서 만듭니다.
 * (손으로 JSON 을 쓰면 타입이 어긋나 렌더가 깨집니다)
 */
const seedData = async page => {
  await page.evaluate(async () => {
    const st = await import('/src/utils/storage.ts');
    const sp = await import('/src/utils/safetyPolicyStorage.ts');
    const risk = await import('/src/utils/riskAssessmentStorage.ts');
    const org = await import('/src/utils/orgChartStorage.ts');
    const em = await import('/src/utils/emergencyStorage.ts');
    const sample = await import('/src/data/sampleAccidentCase.ts');

    /*
     * 현장 목록을 **기준본 전용으로 고정**합니다.
     *
     * 이유: 인쇄물에 현장 이름이 그대로 박힙니다(경영방침·세부추진계획표 등).
     *       앱의 기본 시드는 운영 현장에 맞춰 바뀌지만, 기준본은 픽셀 비교용이므로
     *       여기서 1번 현장을 명시적으로 심어 **항상 같은 PDF** 가 나오게 합니다.
     *       (앱 시드가 바뀌어도 기준본이 흔들리지 않습니다)
     */
    localStorage.setItem(
      'gubo_sites',
      JSON.stringify([
        {
          id: 1,
          name: '용인시 에코타운 조성 민자사업 현장',
          location: '용인시',
          status: 'active',
        },
      ]),
    );
    /* 준공 현장 기본값이 끼어들지 않도록 비웁니다. */
    localStorage.setItem('gubo_completed_sites', JSON.stringify([]));

    /* 경영방침 — 서명·실적까지 채워 표의 빈칸을 줄입니다 */
    const policy = sp.createEmptySafetyPolicy(1, '용인시 에코타운 조성 민자사업 현장', '홍길동');
    policy.authorName = '홍길동';
    policy.signerName = '홍길동';
    policy.evalTerm = '2026년 상반기';
    policy.evalNote = '전 항목 목표 달성, 무재해 500일 달성';
    policy.planRows = policy.planRows.map((row, i) => ({
      ...row,
      months: row.months.map((m, k) => (k < 6 ? (i === 0 ? 10 : 5) : 0)),
      scores: row.scores.map((s, k) => (k < 6 ? (i === 0 ? 10 : 4) : 0)),
    }));
    sp.saveSafetyPolicy(policy);

    /* 안전조직도 — 기본 단 구성에 작성자만 채움 */
    const chart = org.createEmptyOrgChart(1, '용인시 에코타운 조성 민자사업 현장');
    chart.author = '홍길동';
    org.saveOrgChart(chart);

    /* 비상연락망 — 기본 골격 저장 */
    em.saveEmergencyPlan(em.createEmptyEmergencyPlan(1, '용인시 에코타운 조성 민자사업 현장'));

    /* 위험성평가 — 등록(게시) 상태 1건. 마법사가 이 글을 엽니다. */
    const ra = risk.createEmptyRiskAssessment(1, '용인시 에코타운 조성 민자사업 현장', '홍길동');
    const rows = [
      ['2026-11-01 ~ 11-30', '지하 2층 A구간', '김현수', '슬래브 계단 개구부 미덮개로 인한 추락', '추락', 4, 3, 'O'],
      ['2026-11-01 ~ 11-30', '205동 지상 3층', '이만식', '외부 비계 작업발판 고정 불량', '추락', 3, 3, 'O'],
      ['2026-11-01 ~ 11-30', '자재 야적장', '박정우', '중량물 인양 중 줄걸이 파단', '맞음', 3, 2, 'O'],
      ['2026-11-01 ~ 11-30', '용접 작업구역', '김현수', '가연물 방치로 인한 화재', '화재', 2, 2, 'X'],
      ['2026-11-01 ~ 11-30', '굴착기 작업반경', '이만식', '장비 후진 시 협착', '깔림', 3, 3, 'O'],
    ];
    ra.rows = rows.map((r, i) => ({
      ...ra.rows[i] ?? ra.rows[0],
      id: `bl-${i}`,
      workPeriod: r[0],
      workLocation: r[1],
      hazardFinder: r[2],
      hazard: r[3],
      accidentType: r[4],
      intensity: r[5],
      frequency: r[6],
      manageRegistered: r[7],
      improvementPlan: '개구부 덮개·안전난간 설치 후 작업 재개',
      actionDueDate: '2026-11-25',
      actionDoneDate: '2026-11-24',
      inspector: '김현수',
    }));
    ra.extraHazards = '동절기 결빙 구간 미끄럼 (필요시)';
    ra.monitoringNote = '개구부 12개소 전수 점검 완료, 덮개 미설치 2개소 즉시 조치';
    ra.note = '2026년 11월 수시 위험성평가';
    delete ra.isDraft;
    risk.saveRiskAssessment(ra);

    /* 사고사례 — 업무상 사고 1건(샘플) + 업무상 질병 1건 */
    st.saveAccidentCase(sample.createSampleAccidentCase());

    const sick = sample.createSampleAccidentCase();
    sick.id = 'baseline-disease-0001';
    sick.kind = '질병';
    const dis = await import('/src/utils/diseaseOpinion.ts');
    sick.diseaseOpinion = {
      ...dis.createEmptyDiseaseOpinion(),
      workerName: '김동현',
      workerResidentId: '780412-1******',
      onsetDate: '2026-10-28',
      diseaseName: '요추 추간판 탈출증',
      hireDate: '2024-03-04',
      nationality: '내국인',
      jobType: '철근공',
      employmentStatus: '근로자',
      employmentType: '기간의 정함이 없는 근로계약',
      dutyDescription: '철근 가공·조립 및 자재 운반',
      wage: '3,200,000',
      writtenDate: '2026-12-01',
      ownerName: '이상영',
      mobileNumber: '010-3382-7415',
      acknowledge: '예',
    };
    st.saveAccidentCase(sick);
  });
  await page.waitForTimeout(400);
};

/* ------------------------------------------------------------------ */
/* 서식별 준비                                                          */
/* ------------------------------------------------------------------ */

const PREP = {
  'policy-a4': async (page, paper, label) => {
    await gotoHash(page, '/site/1/policy');
    await clickText(page, '.sp-viewtab', '서식', { exact: true });
    await clickText(page, '.sp-doc-tab', label);
    await clickText(page, '.sp-paper-btn', paper, { exact: true });
    await applyCaptureStyle(page);
    const n = await page.locator('.sp-sheet').count();
    if (n !== 1) throw new Error(`${label} 서식 ${n}개 (1개여야 함)`);
  },

  org: async page => {
    await gotoHash(page, '/site/1/org');
    await applyCaptureStyle(page);
    if ((await page.locator('.so-page').count()) === 0) throw new Error('조직도 페이지 없음');
  },

  /** 마법사 특정 단계 */
  wizard: async (page, step) => {
    await gotoHash(page, '/site/1/risk');
    /* 게시된 위험성평가 글을 눌러 마법사(전체 보기)를 엽니다 */
    await page.locator('.rb-row').first().click();
    await page.waitForTimeout(900);
    const pane = page.locator(`.rw-pane[data-step="${step}"]`);
    if ((await pane.count()) === 0) throw new Error(`마법사 단계 ${step} 없음`);
    /* 전체 보기(flow)로 전환해 8개 서식이 모두 렌더되게 합니다 */
    const flowBtn = page.locator('.rw-chrome').filter({ hasText: '전체' }).locator('button').first();
    if (await flowBtn.count()) {
      await flowBtn.click().catch(() => {});
      await page.waitForTimeout(400);
    }
    await applyCaptureStyle(page, onlyStep(step));
    await page.waitForTimeout(300);
    if ((await pane.locator('.ra-sheet, .hg-sheet, .rf-sheet').count()) === 0) {
      throw new Error(`단계 ${step} 서식 없음`);
    }
  },

  /**
   * 관리자 화면의 사고보고서 출력.
   *
   * 사고사례 탭에는 사고·질병 건이 함께 나오고 카드 머리글에는 사고형태만 보입니다.
   * 그래서 "어느 카드가 질병인지"를 화면 글자로는 확정할 수 없습니다.
   * → 캡처 전에 저장소를 정리해 **원하는 종류 1건만** 남깁니다.
   */
  accidentReport: async (page, wantDisease) => {
    /* evaluate 안에서 앱 모듈을 import 하려면 dev 서버 페이지가 먼저 로드되어 있어야 합니다 */
    await gotoHash(page, '/');

    await page.evaluate(async want => {
      const st = await import('/src/utils/storage.ts');
      const sample = await import('/src/data/sampleAccidentCase.ts');
      const dis = await import('/src/utils/diseaseOpinion.ts');

      const all = st.getAccidentCases();
      const keep = all.filter(c => (want ? c.kind === '질병' : c.kind !== '질병'));
      let base = keep[0];

      if (!base) {
        const created = sample.createSampleAccidentCase();
        if (want) {
          created.id = 'baseline-disease-0001';
          created.kind = '질병';
          created.diseaseOpinion = {
            ...dis.createEmptyDiseaseOpinion(),
            workerName: '김동현',
            workerResidentId: '780412-1******',
            onsetDate: '2026-10-28',
            diseaseName: '요추 추간판 탈출증',
            hireDate: '2024-03-04',
            nationality: '내국인',
            jobType: '철근공',
            employmentStatus: '근로자',
            employmentType: '기간의 정함이 없는 근로계약',
            dutyDescription: '철근 가공·조립 및 자재 운반',
            wage: '3,200,000',
            writtenDate: '2026-12-01',
            ownerName: '이상영',
            mobileNumber: '010-3382-7415',
            acknowledge: '예',
          };
        }
        base = created;
      }
      /* 원하는 1건만 남깁니다 (저장 키 직접 사용 — 일괄 저장 API 는 없습니다) */
      localStorage.setItem('gubo_accident_cases', JSON.stringify([base]));
    }, wantDisease);

    await gotoHash(page, '/admin');
    await clickText(page, '.tab', '사고사례');
    await page.waitForTimeout(700);

    const cards = page.locator('.item-card');
    if ((await cards.count()) === 0) throw new Error('사고사례 카드가 없습니다');
    await cards.first().locator('.btn-report').first().click();
    await page.waitForTimeout(1000);

    const hasDisease = (await page.locator('.disease-opinion-portal').count()) > 0;
    if (hasDisease !== wantDisease) {
      throw new Error(wantDisease ? '의견서가 열리지 않았습니다' : '사고보고서가 열리지 않았습니다');
    }
    await applyCaptureStyle(page);
    await page.waitForTimeout(300);
  },

  /** 관리자 경향분석 → 경영자검토 보고서 */
  review: async page => {
    await gotoHash(page, '/admin');
    await clickText(page, '.tab', '경향분석');
    await page.waitForTimeout(900);
    await page.locator('button').filter({ hasText: '경영자검토 보고서' }).first().click();
    await page.waitForTimeout(1200);
    await applyCaptureStyle(page);
    if ((await page.locator('.rv-page, .accident-review-portal').count()) === 0) {
      throw new Error('경영자검토 보고서가 열리지 않았습니다');
    }
  },
};

/* ------------------------------------------------------------------ */
/* 12종 정의                                                            */
/* ------------------------------------------------------------------ */

const FORMS = [
  { group: 'policy', file: '01-policy-a4.pdf', pageName: 'safety-policy-page', label: '경영방침 A4 세로', expect: A4P,
    prep: p => PREP['policy-a4'](p, 'A4', '경영방침') },
  { group: 'policy', file: '02-policy-a3.pdf', pageName: 'safety-policy-a3-page', label: '경영방침 A3 세로', expect: A3P,
    prep: p => PREP['policy-a4'](p, 'A3', '경영방침') },
  { group: 'policy', file: '03-plan-a4.pdf', pageName: 'safety-policy-plan-page', label: '세부추진계획표 A4 가로', expect: A4L,
    prep: p => PREP['policy-a4'](p, 'A4', '세부추진계획표') },
  { group: 'policy', file: '04-plan-a3.pdf', pageName: 'safety-policy-plan-a3-page', label: '세부추진계획표 A3 가로', expect: A3L,
    prep: p => PREP['policy-a4'](p, 'A3', '세부추진계획표') },

  { group: 'risk', file: '05-risk.pdf', pageName: 'risk-assessment-page', label: '위험성평가표 A4 가로', expect: A4L,
    prep: p => PREP.wizard(p, 'register') },
  { group: 'accident', file: '06-accident-report.pdf', pageName: 'accident-report-page', label: '사고보고서 A4 세로', expect: A4P,
    prep: p => PREP.accidentReport(p, false) },
  { group: 'accident', file: '07-accident-review.pdf', pageName: 'accident-review-page', label: '경영자검토 보고서 A4 세로', expect: A4P,
    prep: PREP.review },
  { group: 'accident', file: '08-disease-opinion.pdf', pageName: 'disease-opinion-page', label: '보험가입자 의견서 A4 세로', expect: A4P,
    prep: p => PREP.accidentReport(p, true) },

  { group: 'high', file: '09-high-grade.pdf', pageName: 'high-grade-page', label: '상등급 관리 시트 A4 가로', expect: A4L,
    prep: p => PREP.wizard(p, 'high') },
  { group: 'org', file: '10-org-chart.pdf', pageName: 'so-chart-page', label: '안전조직도 A4 가로', expect: A4L,
    prep: PREP.org },

  { group: 'report', file: '11-report-portrait.pdf', pageName: 'report-portrait-page', label: '보고서 마법사 세로(회의록)', expect: A4P,
    prep: p => PREP.wizard(p, 'meeting') },
  /* 가로 서식은 `rf-sheet--landscape` 를 쓰는 공사 공정표(work)로 뽑습니다.
     사진대지(photo)는 2종류가 있어 회의 사진대지는 세로 서식입니다. */
  { group: 'report', file: '12-report-landscape.pdf', pageName: 'report-landscape-page', label: '보고서 마법사 가로(공사 공정표)', expect: A4L,
    prep: p => PREP.wizard(p, 'work') },
];

/* ------------------------------------------------------------------ */
/* 실행                                                                 */
/* ------------------------------------------------------------------ */

const run = async () => {
  const want = GROUP;
  const targets = want ? FORMS.filter(f => f.group === want) : FORMS;
  if (!targets.length) {
    console.log(`그룹 없음: ${want} / 사용 가능: ${[...new Set(FORMS.map(f => f.group))].join(' | ')}`);
    process.exit(1);
  }

  console.log(`출력 폴더 : ${OUT_DIR}`);
  console.log(`폰트 고정 : ${PIN_ENABLED ? '사용 (Noto Sans CJK KR)' : '안 함 (시스템 폰트 그대로)'}`);
  console.log('');

  fs.mkdirSync(OUT_DIR, { recursive: true });

  const browser = await chromium.launch();

  /* 시드용 컨텍스트 (한 번만) */
  const seedCtx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
  await seedCtx.addInitScript(([s]) => localStorage.setItem('gubo_admin_auth', JSON.stringify(s)), [SESSION]);
  const seedPage = await seedCtx.newPage();
  await gotoHash(seedPage, '/');
  await seedData(seedPage);
  const storage = await seedCtx.storageState();
  await seedCtx.close();

  let failed = 0;
  const manifest = [];

  for (const form of targets) {
    const ctx = await browser.newContext({
      viewport: { width: 1600, height: 1100 },
      storageState: storage,
    });
    await ctx.addInitScript(([s]) => localStorage.setItem('gubo_admin_auth', JSON.stringify(s)), [SESSION]);
    const page = await ctx.newPage();
    const errs = [];
    page.on('pageerror', e => errs.push(String(e).slice(0, 160)));

    try {
      await form.prep(page);
      const out = path.join(OUT_DIR, form.file);
      await page.pdf({ path: out, preferCSSPageSize: true, printBackground: true });

      const buf = fs.readFileSync(out);
      manifest.push({
        file: form.file,
        pageName: form.pageName,
        label: form.label,
        expect: form.expect,
        bytes: buf.length,
        sha256: crypto.createHash('sha256').update(buf).digest('hex'),
        pageErrors: errs,
      });
      console.log(`✓ ${form.file.padEnd(26)} ${form.label}  (${(buf.length / 1024).toFixed(1)} KB)`);
    } catch (e) {
      failed += 1;
      console.log(`✗ ${form.file.padEnd(26)} ${form.label}  → ${String(e).slice(0, 140)}`);
    } finally {
      await ctx.close();
    }
  }

  await browser.close();

  const mPath = path.join(OUT_DIR, 'manifest.json');
  const prev = fs.existsSync(mPath) ? JSON.parse(fs.readFileSync(mPath, 'utf8')) : [];
  const keep = prev.filter(p => !manifest.some(m => m.file === p.file));
  const merged = [...keep, ...manifest].sort((a, b) => a.file.localeCompare(b.file));
  fs.writeFileSync(mPath, `${JSON.stringify(merged, null, 2)}\n`, 'utf8');

  console.log(`\nmanifest: ${mPath} (${merged.length}건)`);
  if (failed) {
    console.log(`실패 ${failed}건`);
    process.exit(1);
  }
};

run().catch(e => {
  console.error(e);
  process.exit(1);
});
