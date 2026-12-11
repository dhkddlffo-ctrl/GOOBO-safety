/**
 * 현장 목록 일회성 정비 (마이그레이션)
 *
 * 왜 필요한가:
 *   예전 앱은 기본 현장을 **10곳**(1~10, 모두 운영중)으로 심었습니다.
 *   지금 표준 목록은 **16곳**(운영 13 + 준공 3)입니다.
 *
 *   시드는 "저장값이 없을 때만" 심기 때문에, 이미 쓰고 있는 PC 는
 *   자동으로 16곳이 되지 않습니다. 자동으로 덮어쓰면 사용자가 일부러 지운
 *   현장이 되살아나기 때문입니다.
 *
 * 그래서 **사용자가 직접 실행하는 일회성 정비**를 따로 둡니다.
 *
 * 원칙 (안전 우선)
 *   1. 기존 현장은 **지우지 않습니다.**
 *      (준공 목록으로 옮겨가는 것뿐이고, 현장 번호가 그대로라 문서·기록도 따라갑니다)
 *   2. 이름을 **강제로 바꾸지 않습니다.** (표기 정정은 따로 선택)
 *   3. ID 가 이미 쓰이고 있으면 **그 이름을 그대로 둡니다.**
 *   4. 실행 전에 **무엇이 바뀌는지 먼저 보여줍니다.** (미리보기 필수)
 *   5. 실행 결과를 감사 로그에 남깁니다.
 *
 * 구현 방식 (중복 방지)
 *   변경을 하나씩 덧붙이는 대신, **정비 후의 목표 목록을 먼저 계산한 뒤
 *   그대로 덮어씁니다.** 그래야 같은 실행을 두 번 해도 결과가 같고,
 *   준공 목록에 같은 번호가 두 번 들어가는 일이 생기지 않습니다.
 */

import type { Site } from '../types';
import {
  DEFAULT_COMPLETED_SITES,
  DEFAULT_SITES,
  getCompletedSites,
  getSites,
  saveCompletedSites,
  saveSites,
} from './storage';
import { logAudit } from './auditStorage';

/** 미리보기에서 보여줄 변경 1건 */
export interface SiteMigrationChange {
  kind: 'add-active' | 'add-completed' | 'move-to-completed' | 'rename';
  id: number;
  /** 화면에 보여줄 설명 */
  label: string;
  /** rename 일 때 바뀌기 전 이름 */
  before?: string;
  /** rename 일 때 바뀐 뒤 이름 */
  after?: string;
}

export interface SiteMigrationPlan {
  /** 이번에 할 일 목록 (비어 있으면 정비할 것이 없음) */
  changes: SiteMigrationChange[];
  /**
   * 이름 표기만 표준과 다른 현장 (항상 계산해 둡니다).
   * `includeRename=false` 로 계산했을 때는 `changes` 에 들어가지 않으므로,
   * 화면에서 "이름 정정 N건" 을 안내하는 데 씁니다.
   */
  renameAvailable: SiteMigrationChange[];
  /** 이 계획이 이름 정정까지 포함하는지 (apply 에서 그대로 씁니다) */
  includeRename: boolean;
  /** 현재 저장된 현장 수 (운영 / 준공) */
  current: { active: number; completed: number };
  /** 정비 후 예상 현장 수 */
  after: { active: number; completed: number };
  /** 표준 목록에 없지만 사용자가 가진 현장 (건드리지 않음 — 참고 표시) */
  unknown: { id: number; name: string }[];
}

/** 정비 후 목표 상태 + 그 상태에 이르는 변경 요약 */
interface MigrationTarget {
  active: Site[];
  completed: Site[];
  addedActive: Site[];
  addedCompleted: Site[];
  movedToCompleted: number[];
  renamed: SiteMigrationChange[];
}

const completedStdById = new Map(DEFAULT_COMPLETED_SITES.map(s => [s.id, s]));
const activeStdById = new Map(DEFAULT_SITES.map(s => [s.id, s]));

/**
 * 정비 후의 목표 목록을 계산합니다. 저장은 하지 않습니다.
 * @param includeRename 이름 표기까지 표준으로 맞출지
 */
const computeTarget = (includeRename: boolean): MigrationTarget => {
  const activeRaw = getSites();
  const completedRaw = getCompletedSites();

  const activeById = new Map(activeRaw.map(s => [s.id, s]));
  const completedById = new Map(completedRaw.map(s => [s.id, s]));

  /* ---------- 1. 준공 목록 (표준 3곳 + 사용자의 준공 현장) ---------- */
  const completed: Site[] = [];
  const addedCompleted: Site[] = [];
  const movedToCompleted: number[] = [];

  DEFAULT_COMPLETED_SITES.forEach(std => {
    const fromCompleted = completedById.get(std.id);
    if (fromCompleted) {
      /* 이미 준공 목록에 있습니다 — 그대로 둡니다. */
      completed.push({
        ...fromCompleted,
        status: 'completed',
        completedAt: fromCompleted.completedAt ?? std.completedAt,
      });
      /* 운영 목록에도 남아 있다면 정리 대상입니다 (중복). */
      if (activeById.has(std.id)) movedToCompleted.push(std.id);
      return;
    }
    const fromActive = activeById.get(std.id);
    if (fromActive) {
      /* 운영 목록에만 있던 현장 → 준공으로 옮깁니다. 이름은 그대로 유지. */
      completed.push({
        ...fromActive,
        status: 'completed',
        completedAt: std.completedAt ?? new Date().toISOString(),
      });
      movedToCompleted.push(std.id);
      return;
    }
    /* 아예 없던 현장 → 표준으로 새로 추가합니다. */
    completed.push({ ...std });
    addedCompleted.push(std);
  });

  /* 표준에 없는 사용자의 준공 현장은 지우지 않고 뒤에 붙입니다. */
  completedRaw.forEach(s => {
    if (completedStdById.has(s.id)) return;
    completed.push(s);
  });

  /* ---------- 2. 운영 목록 (준공 번호는 제외 + 빠진 표준 채우기) ---------- */
  const active: Site[] = [];
  const addedActive: Site[] = [];
  const renamed: SiteMigrationChange[] = [];
  const seen = new Set<number>();

  activeRaw.forEach(site => {
    /* 준공 목록으로 옮겨가는 번호는 운영 목록에서 뺍니다. */
    if (completedStdById.has(site.id)) return;
    if (seen.has(site.id)) return;
    seen.add(site.id);

    const std = activeStdById.get(site.id);
    if (std && includeRename && site.name !== std.name) {
      renamed.push({
        kind: 'rename',
        id: site.id,
        label: `이름 정정 — ${site.name} → ${std.name}`,
        before: site.name,
        after: std.name,
      });
      active.push({ ...site, name: std.name });
      return;
    }
    active.push(site);
  });

  DEFAULT_SITES.forEach(std => {
    if (seen.has(std.id)) return;
    /* 준공 번호와 겹치는 표준 운영 현장은 없지만, 방어적으로 확인합니다. */
    if (completedStdById.has(std.id)) return;
    seen.add(std.id);
    active.push({ ...std });
    addedActive.push(std);
  });

  /* 이름만 표준과 다른 후보 (항상 계산 — includeRename=false 일 때도 안내용) */
  const renameCandidates: SiteMigrationChange[] = [];
  activeRaw.forEach(site => {
    if (completedStdById.has(site.id)) return;
    const std = activeStdById.get(site.id);
    if (!std) return;
    if (site.name === std.name) return;
    renameCandidates.push({
      kind: 'rename',
      id: site.id,
      label: `이름 정정 — ${site.name} → ${std.name}`,
      before: site.name,
      after: std.name,
    });
  });

  const sortById = (list: Site[]): Site[] => [...list].sort((a, b) => a.id - b.id);

  return {
    active: sortById(active),
    completed,
    addedActive,
    addedCompleted,
    movedToCompleted,
    renamed: renameCandidates,
  };
};

/**
 * 무엇이 바뀌는지 계산만 합니다. 저장은 하지 않습니다.
 * @param includeRename 이름 표기까지 표준으로 맞출지 (기본 false)
 */
export const planSiteMigration = (includeRename = false): SiteMigrationPlan => {
  const activeRaw = getSites();
  const completedRaw = getCompletedSites();
  const target = computeTarget(includeRename);

  const changes: SiteMigrationChange[] = [];

  target.addedActive.forEach(std => {
    changes.push({
      kind: 'add-active',
      id: std.id,
      label: `운영 현장 추가 — ${std.name}`,
      after: std.name,
    });
  });

  target.addedCompleted.forEach(std => {
    changes.push({
      kind: 'add-completed',
      id: std.id,
      label: `준공 현장 추가 — ${std.name}`,
      after: std.name,
    });
  });

  /* 운영 목록 → 준공 목록으로 정리되는 번호 (중복 포함) */
  const activeById = new Map(activeRaw.map(s => [s.id, s]));
  target.movedToCompleted.forEach(id => {
    const found = activeById.get(id);
    changes.push({
      kind: 'move-to-completed',
      id,
      label: `준공으로 이동 — ${found?.name ?? `현장 ${id}`}`,
      before: found?.name,
    });
  });

  /* 이름 정정은 선택 사항이므로, 요청했을 때만 변경 목록에 넣습니다. */
  const renameAvailable = target.renamed;
  if (includeRename) changes.push(...renameAvailable);

  /* ---------- 표준에 없는 현장 (참고용, 변경하지 않음) ---------- */
  const unknown = [...activeRaw, ...completedRaw]
    .filter(s => !activeStdById.has(s.id) && !completedStdById.has(s.id))
    .map(s => ({ id: s.id, name: s.name }))
    .sort((a, b) => a.id - b.id);

  return {
    changes,
    renameAvailable,
    includeRename,
    current: { active: activeRaw.length, completed: completedRaw.length },
    after: { active: target.active.length, completed: target.completed.length },
    unknown,
  };
};

/**
 * 계산된 계획을 실제로 적용합니다.
 *
 * 변경을 하나씩 덧붙이지 않고 **목표 목록을 다시 계산해 그대로 저장**합니다.
 * 그래야 두 번 실행해도 같은 결과가 나오고, 준공 목록에 중복이 생기지 않습니다.
 *
 * @param plan planSiteMigration() 결과
 * @returns 실제로 반영된 건수 (미리보기와 어긋나지 않도록 실제 차이로 계산)
 */
export const applySiteMigration = (plan: SiteMigrationPlan): { applied: number } => {
  if (plan.changes.length === 0) return { applied: 0 };

  /* 적용 직전 상태를 한 번 더 읽어, 실제 차이를 기준으로 건수를 셉니다. */
  const beforeActive = getSites();
  const beforeCompleted = getCompletedSites();
  const target = computeTarget(plan.includeRename);

  let applied = 0;

  /* 1) 새로 생긴 현장 (운영·준공) */
  const beforeIds = new Set([...beforeActive, ...beforeCompleted].map(s => s.id));
  [...target.active, ...target.completed].forEach(s => {
    if (!beforeIds.has(s.id)) applied += 1;
  });

  /* 2) 준공으로 옮겨간 현장 (운영에 있다가 빠진 번호) */
  const afterActiveIds = new Set(target.active.map(s => s.id));
  beforeActive.forEach(s => {
    if (afterActiveIds.has(s.id)) return;
    if (target.completed.some(c => c.id === s.id)) applied += 1;
  });

  /* 3) 이름이 바뀐 현장 */
  const beforeNameById = new Map(beforeActive.map(s => [s.id, s.name]));
  target.active.forEach(s => {
    const old = beforeNameById.get(s.id);
    if (old !== undefined && old !== s.name) applied += 1;
  });

  saveSites(target.active);
  saveCompletedSites(target.completed);

  logAudit({
    action: 'update',
    area: '현장',
    summary:
      `현장 목록 일회성 정비 — ${applied}건 반영 ` +
      `(운영 ${beforeActive.length}→${target.active.length}, ` +
      `준공 ${beforeCompleted.length}→${target.completed.length})`,
  });

  return { applied };
};

/** 정비할 것이 있는지만 빠르게 확인합니다 (탭 배지용). */
export const hasPendingSiteMigration = (): boolean => planSiteMigration(false).changes.length > 0;
