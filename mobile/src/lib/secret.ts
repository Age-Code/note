/**
 * 로그인 토큰 보관: 휴대폰에서는 기기 암호화 저장소(iOS 키체인 · Android Keystore, expo-secure-store)에 둔다.
 * 앱 데이터(SQLite)를 백업·복사해 가도 토큰은 따라가지 않는다. 웹 미리보기에는 그런 저장소가 없어 앱 설정에 둔다.
 * 읽기는 동기(SecureStore.getItem)이고 한 번 읽으면 메모리에 기억한다.
 */
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

export const SECURE = Platform.OS === 'ios' || Platform.OS === 'android';
const KEY = 'note.session.token';
// 잠금 해제 전(재부팅 직후)에는 못 읽지만 그 뒤로는 백그라운드에서도 읽힌다. 다른 기기로 복원되지 않는다.
const OPTS: SecureStore.SecureStoreOptions = { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY };

let cache: string | null | undefined;

export function readToken(): string | null {
  if (cache !== undefined) return cache;
  try {
    cache = SECURE ? SecureStore.getItem(KEY, OPTS) : null;
  } catch {
    return null; // 잠금 해제 전 등: 기억하지 않고 다음에 다시 읽는다
  }
  return cache;
}

/** 못 쓰면(잠금 해제 전 등) 던진다. 그때는 기억해 둔 값도 바꾸지 않는다. */
export function writeToken(t: string | null): void {
  if (SECURE) {
    if (t) SecureStore.setItem(KEY, t, OPTS);
    else void SecureStore.deleteItemAsync(KEY, OPTS);
  }
  cache = t;
}
