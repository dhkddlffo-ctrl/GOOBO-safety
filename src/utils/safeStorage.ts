/**
 * LocalStorage 안전 읽기/쓰기
 *
 * 이 앱은 서버 없이 LocalStorage 만 씁니다. 그런데 저장된 값이 한 번이라도
 * 깨지면 (브라우저 강제 종료 · 용량 초과 · 확장프로그램 간섭 등)
 *
 *   JSON.parse 예외  → 화면이 통째로 하얗게 됨 (앱 전체 중단)
 *   배열이 아닌 값     → .filter is not a function
 *
 * 이 되고, 그 상태에서 한 번만 저장이 일어나면 **읽지 못한 원본이 빈 배열로 덮여**
 * 자료가 진짜로 사라집니다.
 *
 * 그래서 여기서는
 *   1) 읽기가 실패해도 절대 예외를 던지지 않고 빈 배열을 돌려주고,
 *   2) 읽지 못한 원본 문자열은 **격리 키(quarantine)** 로 옮겨 보관하며,
 *   3) 격리된 원본이 있으면 호출한 화면이 사용자에게 알릴 수 있게 상태를 돌려줍니다.
 */

/** 격리 키 접두사 — 원본 키 이름과 시각을 붙여 보관합니다. */
export const QUARANTINE_PREFIX = 'gubo_corrupted_';

export interface ArrayReadResult<T> {
  /** 정상적으로 읽은 항목 (실패 시 빈 배열) */
  items: T[];
  /** 저장값이 깨져 있었는지 */
  corrupted: boolean;
  /** 깨진 원본을 옮겨 둔 키 (보관하지 못했으면 undefined) */
  quarantineKey?: string;
}

/**
 * 깨진 원본을 별도 키로 옮겨 둡니다.
 * 같은 값이 이미 보관되어 있으면 덮어쓰지 않습니다. (반복 실행해도 안전)
 */
const quarantine = (key: string, raw: string): string | undefined => {
  try {
    /* 이미 같은 내용이 보관되어 있으면 그 키를 그대로 씁니다. */
    for (let i = 0; i < localStorage.length; i += 1) {
      const existingKey = localStorage.key(i);
      if (!existingKey || !existingKey.startsWith(`${QUARANTINE_PREFIX}${key}__`)) continue;
      if (localStorage.getItem(existingKey) === raw) return existingKey;
    }

    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const target = `${QUARANTINE_PREFIX}${key}__${stamp}`;
    localStorage.setItem(target, raw);
    return target;
  } catch {
    /* 용량이 꽉 차서 보관하지 못하는 경우 — 원본은 그대로 두고 알리기만 합니다. */
    return undefined;
  }
};

/** 배열을 읽습니다. 어떤 경우에도 예외를 던지지 않습니다. */
export const readArray = <T>(key: string): ArrayReadResult<T> => {
  const raw = localStorage.getItem(key);
  if (raw === null) return { items: [], corrupted: false };
  /* 값이 비어 있는 것은 '깨짐'이 아니라 '자료 없음'으로 봅니다. */
  if (raw.trim() === '') return { items: [], corrupted: false };

  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return { items: parsed as T[], corrupted: false };
    }
    /* 배열이 아니면 이 키에 기대하는 형식이 아닙니다. */
    return { items: [], corrupted: true, quarantineKey: quarantine(key, raw) };
  } catch {
    return { items: [], corrupted: true, quarantineKey: quarantine(key, raw) };
  }
};

/**
 * 배열을 저장합니다.
 * 저장에 실패하면(용량 초과 등) 예외를 그대로 던져 화면이 알 수 있게 합니다.
 * ⚠️ 저장 전에 readArray 로 읽은 값을 쓰지 말고, 이 함수로만 쓰십시오.
 */
export const writeArray = <T>(key: string, items: T[]): void => {
  localStorage.setItem(key, JSON.stringify(items));
};

/** 깨진 채로 보관된 항목이 있는지 (원본 키 기준) */
export const getQuarantinedKeys = (key: string): string[] => {
  const found: string[] = [];
  for (let i = 0; i < localStorage.length; i += 1) {
    const existingKey = localStorage.key(i);
    if (existingKey && existingKey.startsWith(`${QUARANTINE_PREFIX}${key}__`)) {
      found.push(existingKey);
    }
  }
  return found.sort();
};

/**
 * 깨진 원본에서 **읽을 수 있는 항목만** 건져 냅니다.
 *
 * 브라우저가 저장 도중 종료되면 JSON 이 중간에서 잘리는 경우가 많습니다.
 *   [{...}, {...}, {...          ← 마지막 항목이 잘림
 * 이때 마지막으로 완결된 `}` 까지만 남기고 배열을 닫아 다시 파싱하면
 * 앞쪽의 온전한 항목들은 모두 되살릴 수 있습니다.
 *
 * @returns 살릴 수 있었던 항목 배열 (하나도 못 살리면 빈 배열)
 */
export const salvageArray = (raw: string): unknown[] => {
  const text = raw.trim();
  if (!text) return [];

  /* 1) 그대로 파싱되는 경우 */
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed;
  } catch {
    /* 아래에서 잘린 지점을 찾아 재시도합니다. */
  }

  /* 2) 끝이 잘린 배열 — 마지막 '}' 부터 거슬러 올라가며 닫아 봅니다. */
  const start = text.indexOf('[');
  if (start < 0) return [];

  let end = text.lastIndexOf('}');
  while (end > start) {
    try {
      const parsed: unknown = JSON.parse(`${text.slice(start, end + 1)}]`);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    } catch {
      /* 한 칸 더 줄여 다시 시도 */
    }
    end = text.lastIndexOf('}', end - 1);
  }

  return [];
};
