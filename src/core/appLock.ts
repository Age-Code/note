/**
 * 앱 잠금(암호 잠금): 이 기기에서 앱을 열거나 잠시 떠났다 돌아오면 숫자 암호(4~8자리)를 묻는다.
 * 설정과 암호 해시는 기기에만 있다(동기화하지 않음). 웹·데스크톱(src/ui/AppLock.tsx)과 휴대폰(mobile/src/lib/appLock.ts)이 같이 쓴다.
 * 기기를 손에 쥔 사람을 막는 화면 잠금이지 노트 암호화는 아니다 — 노트 속 비밀은 '글 암호화'를 쓴다.
 */

export interface LockConfig {
  v: 1;
  salt: string;
  hash: string;
  /** 앱을 떠난 뒤 몇 분이 지나면 잠글지. 0 = 바로 */
  minutes: number;
  /** 휴대폰: 지문·얼굴 인식으로도 풀기 */
  biometric?: boolean;
}

export interface LockState {
  fails: number;
  /** 이 때까지는 다시 시도할 수 없음 (ms) */
  until: number;
}

export const LOCK_MINUTES = [0, 1, 5, 15, 60] as const;
export const minutesLabel = (m: number) => (m === 0 ? '바로' : m < 60 ? `${m}분 뒤` : `${m / 60}시간 뒤`);

export const PIN_MIN = 4;
export const PIN_MAX = 8;
const ROUNDS = 300;

export function checkPinFormat(pin: string): string | null {
  if (!/^\d+$/.test(pin)) return '숫자만 쓸 수 있습니다.';
  if (pin.length < PIN_MIN || pin.length > PIN_MAX) return `${PIN_MIN}~${PIN_MAX}자리로 정하세요.`;
  if (/^(\d)\1+$/.test(pin)) return '같은 숫자만 반복한 암호는 쓸 수 없습니다.';
  if ('01234567890'.includes(pin) || '09876543210'.includes(pin)) return '연속된 숫자는 쓸 수 없습니다.';
  return null;
}

type Sha256Hex = (s: string) => Promise<string>;

/** 소금(salt)을 넣어 여러 번 거른 해시 */
export async function hashPin(pin: string, salt: string, sha256Hex: Sha256Hex): Promise<string> {
  let h = `${salt}:${pin}`;
  for (let i = 0; i < ROUNDS; i++) h = await sha256Hex(`${h}:${salt}`);
  return h;
}

export async function makeLock(pin: string, minutes: number, sha256Hex: Sha256Hex, randomHex: (bytes: number) => string, biometric = false): Promise<LockConfig> {
  const err = checkPinFormat(pin);
  if (err) throw new Error(err);
  const salt = randomHex(16);
  return { v: 1, salt, hash: await hashPin(pin, salt, sha256Hex), minutes, biometric };
}

/** 같은 길이 비교 (시간 차이로 알아내지 못하게) */
function same(a: string, b: string) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function verifyPin(cfg: LockConfig, pin: string, sha256Hex: Sha256Hex): Promise<boolean> {
  return same(await hashPin(pin, cfg.salt, sha256Hex), cfg.hash);
}

/** 틀린 횟수에 따라 기다릴 시간(ms): 5번까지는 바로, 그 뒤 30초부터 두 배씩, 최대 15분 */
export function failDelay(fails: number): number {
  if (fails < 5) return 0;
  return Math.min(15 * 60_000, 30_000 * 2 ** (fails - 5));
}

export function afterFail(s: LockState, now = Date.now()): LockState {
  const fails = s.fails + 1;
  return { fails, until: now + failDelay(fails) };
}

/** 떠난 때(hiddenAt)부터 지금까지가 잠글 시간을 넘었나 */
export function shouldLock(cfg: LockConfig | null | undefined, hiddenAt: number | null, now = Date.now()): boolean {
  if (!cfg) return false;
  if (hiddenAt == null) return false;
  return now - hiddenAt >= cfg.minutes * 60_000;
}

export function waitLabel(ms: number): string {
  const s = Math.ceil(ms / 1000);
  return s >= 60 ? `${Math.ceil(s / 60)}분` : `${s}초`;
}
