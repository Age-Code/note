/**
 * 자체 서버 연결. 기본은 화면과 같은 주소(서버가 화면도 내줌)이고, 다른 주소면 .env.local의 VITE_API_URL로 정한다.
 * 서버가 없으면(정적 호스팅·개발 중 서버 미실행) 로그인 없이 이 브라우저에만 저장하는 모드로 동작한다.
 */
import { ApiError, createBinHttp, createHttp, type HttpOptions } from '../core/api';
import { FileApi } from '../core/fileApi';
import { listen } from '../core/live';
import { HttpSyncServer } from '../core/httpServer';
import { HistoryApi } from '../core/history';
import { ShareApi } from '../core/sharing';

export interface SessionUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
}
export interface Session {
  token: string;
  user: SessionUser;
}

const KEY = 'note.session';
export const API_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');
/** VITE_API_URL=off 이면 서버를 찾지 않는다 */
const DISABLED = API_URL === 'off';

function loadSession(): Session | null {
  try {
    const v = localStorage.getItem(KEY);
    const s = v ? (JSON.parse(v) as Session) : null;
    return s?.token && s.user?.id ? s : null;
  } catch {
    return null;
  }
}

let session: Session | null = typeof localStorage !== 'undefined' ? loadSession() : null;
const listeners = new Set<(s: Session | null) => void>();

export const getSession = () => session;
export function setSession(s: Session | null) {
  session = s;
  if (s) localStorage.setItem(KEY, JSON.stringify(s));
  else localStorage.removeItem(KEY);
  for (const fn of listeners) fn(s);
}
export function onSession(fn: (s: Session | null) => void) {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

// 다른 탭에서 로그인·로그아웃하면 따라간다
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    session = loadSession();
    for (const fn of listeners) fn(session);
  });

const httpOptions: HttpOptions = {
  baseUrl: DISABLED ? '' : API_URL,
  token: () => session?.token ?? null,
  // 로그인이 만료됐으면 세션만 지운다. 이 기기의 노트는 남고, 같은 계정으로 다시 로그인하면 이어서 동기화된다.
  onUnauthorized: () => setSession(null),
};
export const http = createHttp(httpOptions);

export const syncServer = new HttpSyncServer(http);
export const shareApi = new ShareApi(http);
export const historyApi = new HistoryApi(http);
export const fileApi = new FileApi(http, createBinHttp(httpOptions));

/** 서버가 있는지 확인 (3초 안에 /api/health가 note 서버로 답하면 있음) */
export async function probeServer(): Promise<boolean> {
  if (DISABLED) return false;
  try {
    const res = await fetch(`${API_URL}/api/health`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return false;
    const j = (await res.json()) as { app?: string };
    return j.app === 'note';
  } catch {
    return false;
  }
}

export { ApiError };

/** 서버 알림 스트림 열기 (path 예: /api/sync/events). 서버가 없으면 아무것도 하지 않는다. */
export function openLive(path: string, onData: (d: Record<string, unknown>) => void, onState?: (connected: boolean) => void): () => void {
  if (DISABLED) return () => {};
  return listen({ url: `${API_URL}${path}`, token: () => session?.token ?? null, onData, onState });
}
