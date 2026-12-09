/**
 * 고른 글 암호화 — 비밀번호로 만든 키(PBKDF2-SHA256)로 AES-GCM 암호화. 기기 안(브라우저·휴대폰 편집기)에서만 풀고,
 * 서버와 동기화에는 암호문만 오간다. 비밀번호는 어디에도 저장하지 않으므로 잊으면 풀 수 없다.
 */
export interface Sealed {
  /** 형식 판 */
  v: 1;
  salt: string;
  iv: string;
  data: string;
  /** 비밀번호 힌트 (암호화하지 않음) */
  hint: string;
}

const ITER = 310_000;
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function keyFor(password: string, salt: Uint8Array<ArrayBuffer>, iterations = ITER): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

export async function seal(plain: string, password: string, hint = ''): Promise<Sealed> {
  if (!password) throw new Error('비밀번호를 넣어 주세요.');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(password, salt);
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, enc.encode(plain)));
  return { v: 1, salt: b64(salt), iv: b64(iv), data: b64(data), hint: hint.slice(0, 200) };
}

/** 비밀번호가 틀리면 null */
export async function unseal(s: Pick<Sealed, 'salt' | 'iv' | 'data'>, password: string): Promise<string | null> {
  try {
    const key = await keyFor(password, unb64(s.salt));
    const out = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.iv) }, key, unb64(s.data));
    return dec.decode(out);
  } catch {
    return null;
  }
}
