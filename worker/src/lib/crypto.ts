/**
 * 해시 · 토큰 유틸
 *
 * 앱(src/utils/accountsStorage.ts)과 **같은 규칙**을 씁니다.
 *   password_hash = hex(SHA-256(`${salt}:${password}`))
 *   salt          = 32자리 hex (16바이트)
 * 이렇게 맞춰 두면 기존 로컬 계정을 서버로 옮길 때 해시를 그대로 쓸 수 있습니다.
 * (salt 와 password_hash 를 복사하면 비밀번호를 모른 채로 이전됩니다)
 */

const toHex = (buffer: ArrayBuffer): string =>
  [...new Uint8Array(buffer)].map(b => b.toString(16).padStart(2, '0')).join('');

export const randomHex = (bytes = 16): string => {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return [...arr].map(b => b.toString(16).padStart(2, '0')).join('');
};

/** 32바이트 base64url 무작위 토큰 (세션 토큰 원본) */
export const randomToken = (): string => {
  const arr = new Uint8Array(32);
  crypto.getRandomValues(arr);
  let bin = '';
  arr.forEach(b => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const sha256Hex = async (text: string): Promise<string> => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return toHex(digest);
};

export const sha256BytesHex = async (bytes: ArrayBuffer | Uint8Array): Promise<string> => {
  const buf = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  /* D1/R2 바인딩 타입과 ArrayBufferLike 차이를 없애기 위해 복사본을 씁니다. */
  const copy = new Uint8Array(buf.byteLength);
  copy.set(buf);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return toHex(digest);
};

/** 비밀번호 해시 (앱과 동일한 규칙) */
export const hashPassword = (password: string, salt: string): Promise<string> =>
  sha256Hex(`${salt}:${password}`);

/** 길이를 맞춰 비교합니다 (타이밍 차이로 정보가 새지 않도록). */
export const safeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

export const newId = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${randomHex(4)}`;
