/** 확장 설정: 서버 주소·로그인 토큰·마지막으로 고른 노트북과 방식 (chrome.storage.local, 이 브라우저에만) */
import type { ClipMode } from '../../src/core/clip';

export interface Settings {
  serverUrl: string;
  token: string | null;
  email: string | null;
  lastNotebook: string | null;
  lastMode: ClipMode;
}

const DEFAULTS: Settings = { serverUrl: '', token: null, email: null, lastNotebook: null, lastMode: 'article' };

export async function loadSettings(): Promise<Settings> {
  const got = await chrome.storage.local.get<Partial<Settings>>(Object.keys(DEFAULTS) as (keyof Settings)[]);
  return { ...DEFAULTS, ...got };
}

export async function saveSettings(p: Partial<Settings>): Promise<void> {
  await chrome.storage.local.set(p);
}
