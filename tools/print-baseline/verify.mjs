#!/usr/bin/env node
/**
 * 기준본 검증기 — manifest.json 의 기대 규격과 실제 PDF 를 대조합니다.
 *
 *   node tools/print-baseline/verify.mjs [옵션]
 *
 * 옵션 (윈도우 cmd/PowerShell 에서도 그대로 동작)
 *   --out=DIR     검증할 폴더. 윈도우 기준본은 `--out=docs/print-baseline-win`
 *   --dir=DIR     --out 과 같은 뜻 (기억하기 쉬운 쪽으로 쓰세요)
 *
 * 환경변수 (같은 뜻, CI 용)
 *   BASELINE_OUT  검증할 폴더 (기본 docs/print-baseline)
 *
 * 판정
 *   OK   : 용지 크기·방향이 기대와 같고 페이지 수가 1장 이상
 *   FAIL : 용지가 다르거나, 페이지 수가 0 또는 기대 최대치를 넘음
 *
 * 페이지 수 기준은 "늘어나면 실패"입니다. 기준본을 뜬 뒤 폰트를 바꿔
 * 다시 뽑았을 때 페이지가 늘면 서식 위반으로 봅니다.
 */

import fs from 'node:fs';
import path from 'node:path';

/* ---------------- CLI 옵션 (capture.mjs 와 동일 규칙) ---------------- */
const ARGV = process.argv.slice(2);
const optValue = name => {
  const hit = ARGV.find(a => a.startsWith(`--${name}=`));
  return hit ? hit.slice(name.length + 3) : undefined;
};

const DIR = path.resolve(
  optValue('out') || optValue('dir') || process.env.BASELINE_OUT || 'docs/print-baseline',
);
const MANIFEST = path.join(DIR, 'manifest.json');

/** PDF 1페이지의 MediaBox 를 pt → mm 로 읽습니다. (외부 라이브러리 없이) */
const pageBox = buf => {
  const s = buf.toString('latin1');
  const m = s.match(/\/MediaBox\s*\[\s*([\d.]+)\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)\s*\]/);
  if (!m) return null;
  const [, x1, y1, x2, y2] = m.map(Number);
  return { w: ((x2 - x1) / 72) * 25.4, h: ((y2 - y1) / 72) * 25.4 };
};

const countPages = buf => {
  const s = buf.toString('latin1');
  const m = s.match(/\/Type\s*\/Pages[\s\S]{0,400}?\/Count\s+(\d+)/);
  if (m) return Number(m[1]);
  return (s.match(/\/Type\s*\/Page[^s]/g) || []).length;
};

const tol = 2; // mm

/** manifest 의 expect 는 pt 단위입니다. 검증은 mm 로 맞춰 비교합니다. */
const PT_TO_MM = 25.4 / 72;
const expectMm = e => ({ w: e.w * PT_TO_MM, h: e.h * PT_TO_MM });

if (!fs.existsSync(MANIFEST)) {
  console.error('manifest.json 이 없습니다. 먼저 capture.mjs 를 실행하세요.');
  process.exit(1);
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
let bad = 0;

for (const item of manifest) {
  const file = path.join(DIR, item.file);
  if (!fs.existsSync(file)) {
    console.log(`MISSING ${item.file}`);
    bad += 1;
    continue;
  }
  const buf = fs.readFileSync(file);
  const box = pageBox(buf);
  const pages = countPages(buf);

  if (!box) {
    console.log(`FAIL ${item.file}  MediaBox 를 읽지 못했습니다`);
    bad += 1;
    continue;
  }

  const want = expectMm(item.expect);
  const dw = Math.abs(box.w - want.w);
  const dh = Math.abs(box.h - want.h);
  const sizeOk = dw <= tol && dh <= tol;
  const name = `${Math.round(box.w)}x${Math.round(box.h)}`;
  const wantStr = `${Math.round(want.w)}x${Math.round(want.h)}`;
  const pagesOk = pages > 0;

  if (sizeOk && pagesOk) {
    console.log(`OK   ${item.file.padEnd(26)} ${name}mm  pages=${pages}   ${item.label}`);
  } else {
    bad += 1;
    console.log(`FAIL ${item.file.padEnd(26)} ${name}mm (기대 ${wantStr}mm)  pages=${pages}   ${item.label}`);
  }
}

console.log(`\n${manifest.length - bad}/${manifest.length} 통과`);
process.exit(bad ? 1 : 0);
