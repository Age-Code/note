/**
 * 휴대폰 앱 잠금: 숫자 암호(+ 지문·얼굴 인식). 설정은 이 기기에만(store setting 'appLock', 로그아웃해도 남음).
 * 앱을 열 때, 그리고 앱을 떠났다가 정한 시간(바로·1분·5분·15분·1시간)이 지나 돌아오면 잠근다.
 * 공용 논리는 src/core/appLock.ts (웹·데스크톱과 같음).
 */
import { useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import * as Crypto from 'expo-crypto';
import * as LocalAuth from 'expo-local-authentication';
import { afterFail, makeLock, shouldLock, verifyPin, type LockConfig, type LockState } from '@core/appLock';
import { getSetting, setSetting } from './store';

export const sha256Hex = (v: string) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, v, { encoding: Crypto.CryptoEncoding.HEX });
const randomHex = (n: number) => [...Crypto.getRandomBytes(n)].map((b) => b.toString(16).padStart(2, '0')).join('');

let locked: boolean | null = null; // null = 아직 안 봄 (store를 읽은 뒤 정한다)
let hiddenAt: number | null = null;
let away = false; // 앱이 뒤에 있음 (앱 전환 화면에 노트가 비치지 않게 가린다)
const listeners = new Set<() => void>();
const emit = () => { ver++; listeners.forEach((f) => f()); };
let ver = 0;

export const lockConfig = () => getSetting<LockConfig>('appLock') ?? null;
export const lockState = (): LockState => getSetting<LockState>('appLockState') ?? { fails: 0, until: 0 };

function isLocked() {
  if (locked === null) locked = !!lockConfig();
  return locked;
}

export function useAppLock() {
  useSyncExternalStore((f) => { listeners.add(f); return () => listeners.delete(f); }, () => ver);
  return { config: lockConfig(), locked: isLocked(), away };
}

let started = false;
/** 앱이 뒤로 가고 돌아오는 것을 지켜본다 (한 번만) */
export function startAppLock() {
  if (started) return;
  started = true;
  AppState.addEventListener('change', (s) => {
    const cfg = lockConfig();
    if (!cfg) return;
    if (s === 'active') {
      if (shouldLock(cfg, hiddenAt)) locked = true;
      hiddenAt = null;
      away = false;
    } else {
      if (hiddenAt == null && s === 'background') hiddenAt = Date.now();
      away = true;
    }
    emit();
  });
}

export function lockNow() {
  if (lockConfig()) { locked = true; emit(); }
}

/** 맞으면 풀고 true. 틀리면 실패 횟수를 늘린다 */
export async function tryUnlock(pin: string): Promise<boolean> {
  const cfg = lockConfig();
  if (!cfg) return true;
  if (await verifyPin(cfg, pin, sha256Hex)) {
    setSetting('appLockState', null);
    locked = false;
    emit();
    return true;
  }
  setSetting('appLockState', afterFail(lockState()));
  emit();
  return false;
}

export function unlockedByBiometric() {
  setSetting('appLockState', null);
  locked = false;
  emit();
}

export async function setLock(pin: string, minutes: number, biometric: boolean) {
  setSetting('appLock', await makeLock(pin, minutes, sha256Hex, randomHex, biometric));
  locked = false;
  emit();
}
export function updateLock(p: Partial<Pick<LockConfig, 'minutes' | 'biometric'>>) {
  const cfg = lockConfig();
  if (cfg) { setSetting('appLock', { ...cfg, ...p }); emit(); }
}
export function clearLock() {
  setSetting('appLock', null);
  setSetting('appLockState', null);
  locked = false;
  emit();
}
export const checkPin = async (pin: string) => { const cfg = lockConfig(); return !!cfg && verifyPin(cfg, pin, sha256Hex); };

/** 이 기기에서 지문·얼굴 인식을 쓸 수 있나 (등록까지 돼 있어야) → 이름 */
export async function biometricKind(): Promise<string | null> {
  try {
    if (!(await LocalAuth.hasHardwareAsync()) || !(await LocalAuth.isEnrolledAsync())) return null;
    const types = await LocalAuth.supportedAuthenticationTypesAsync();
    if (types.includes(LocalAuth.AuthenticationType.FACIAL_RECOGNITION)) return '얼굴 인식';
    if (types.includes(LocalAuth.AuthenticationType.FINGERPRINT)) return '지문';
    return '생체 인식';
  } catch {
    return null;
  }
}

export async function askBiometric(): Promise<boolean> {
  try {
    const r = await LocalAuth.authenticateAsync({ promptMessage: 'note 잠금 풀기', cancelLabel: '암호 입력', disableDeviceFallback: true });
    return r.success;
  } catch {
    return false;
  }
}
