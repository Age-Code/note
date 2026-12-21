/**
 * 자체 서버 연결. 기본은 화면과 같은 주소(서버가 화면도 내줌)이고, 다른 주소면 .env.local의 VITE_API_URL로 정한다.
 * 서버가 없으면(정적 호스팅·개발 중 서버 미실행) 로그인 없이 이 브라우저에만 저장하는 모드로 동작한다.
 */
import { MailInApi } from '../core/mailin';
import { SpacesApi } from '../core/spaces';
import { AssignApi } from '../core/assign';
import { AiApi } from '../core/ai';
import { ApiError, createBinHttp, createHttp, type HttpOptions } from '../core/api';
import { CommentApi, MentionApi } from '../core/comments';
import { SendNoteApi } from '../core/sendNote';
import { SemanticApi } from '../core/semantic';
import { CalFeedApi } from '../core/ical';
import { CalSyncApi } from '../core/calsync';
import { FileApi } from '../core/fileApi';
import { listen } from '../core/live';
import { HttpSyncServer } from '../core/httpServer';
import { HistoryApi } from '../core/history';
import { ShareApi } from '../core/sharing';
import { isDesktop } from '../desktop/platform';
import { desktopFetch } from '../desktop/bridge';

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
/** 웹: 빌드할 때 정한 주소(.env.local의 VITE_API_URL, 비면 화면과 같은 주소). 데스크톱: 앱에서 고른 주소. */
const ENV_URL = ((import.meta.env.VITE_API_URL as string | undefined) ?? '').replace(/\/$/, '');
export const SERVER_KEY = 'note.server';

/** 서버 주소 정리: 앞뒤 공백·끝 / 제거, 스킴이 없으면 http:// */
export function normalizeServerUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  const url = new URL(u);
  return `${url.protocol}//${url.host}${url.pathname.replace(/\/+$/, '')}`;
}

/** 데스크톱 앱에서 고른 서버 주소 (없으면 null = 서버 없이 이 컴퓨터에만 저장) */
export function desktopServer(): string | null {
  try {
    return localStorage.getItem(SERVER_KEY) || null;
  } catch {
    return null;
  }
}
export function setDesktopServer(url: string | null) {
  if (url) localStorage.setItem(SERVER_KEY, url);
  else localStorage.removeItem(SERVER_KEY);
}

/** 지금 쓰는 서버 주소. 빈 문자열 = 화면과 같은 주소 */
export const apiUrl = () => (isDesktop ? desktopServer() ?? '' : ENV_URL);
/** 서버를 찾지 않음: 웹은 VITE_API_URL=off, 데스크톱은 서버 주소를 고르지 않았을 때 */
const disabled = () => (isDesktop ? !desktopServer() : ENV_URL === 'off');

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
  get baseUrl() {
    return disabled() ? '' : apiUrl();
  },
  token: () => session?.token ?? null,
  // 로그인이 만료됐으면 세션만 지운다. 이 기기의 노트는 남고, 같은 계정으로 다시 로그인하면 이어서 동기화된다.
  onUnauthorized: () => setSession(null),
  fetch: isDesktop ? desktopFetch : undefined,
};
const doFetch: typeof fetch = (...a) => (isDesktop ? desktopFetch(...a) : fetch(...a));
export const http = createHttp(httpOptions);

export const syncServer = new HttpSyncServer(http);
export const shareApi = new ShareApi(http);
export const historyApi = new HistoryApi(http);
export const commentApi = new CommentApi(http);
export const mentionApi = new MentionApi(http);
export const sendNoteApi = new SendNoteApi(http);
export const spacesApi = new SpacesApi(http);
export const assignApi = new AssignApi(http);
export const semanticApi = new SemanticApi(http);
export const calFeedApi = new CalFeedApi(http);
export const calSyncApi = new CalSyncApi(http);
/** 링크 카드: 주소의 제목·설명·그림 (server/app/linkpreview.py) */
export const linkPreviewApi = async (url: string) => (await http('GET', `/api/link-preview?url=${encodeURIComponent(url)}`)) as import('../ui/editorExtras').LinkPreview;
export const mailInApi = new MailInApi(http);
/** 일기: 날씨·장소 이름 찾기 (server/app/diary.py) */
export interface DiaryLinkInfo { token: string; title: string; count: number; password: boolean; hideLocation: boolean; created: number; expires: number | null }
export interface DiaryPublicEntry { guid: string; title: string; content: unknown; tags: string[]; diary: import('../core/diary').DiaryInfo }
export const diaryLinkApi = {
  create: async (o: { title: string; guids: string[]; password?: string; hideLocation?: boolean; expiresDays?: number | null }) => (await http('POST', '/api/diary/links', o)) as { token: string; count: number },
  list: async () => ((await http('GET', '/api/diary/links')) as { links: DiaryLinkInfo[] }).links,
  remove: async (token: string) => { await http('DELETE', `/api/diary/links/${encodeURIComponent(token)}`); },
  /** 로그인 없이 링크 열기 (비밀번호는 본문으로) */
  open: async (token: string, password?: string) => (await http('POST', `/api/public/diary/${encodeURIComponent(token)}`, { password: password || null })) as { title: string; key: string; entries: DiaryPublicEntry[] },
  fileUrl: (token: string, hash: string, key: string) => `${apiUrl()}/api/public/diary/${encodeURIComponent(token)}/files/${hash}${key ? `?k=${key}` : ''}`,
};
export const diaryApi = {
  weather: async (lat: number, lng: number, t: number) => (await http('GET', `/api/diary/weather?lat=${lat}&lng=${lng}&t=${Math.round(t)}`)) as { code: number; tempC: number; at: string },
  place: async (lat: number, lng: number) => (await http('GET', `/api/diary/place?lat=${lat}&lng=${lng}`)) as { name: string; full: string },
  geocode: async (q: string) => ((await http('GET', `/api/diary/geocode?q=${encodeURIComponent(q)}`)) as { results: { name: string; full: string; lat: number; lng: number }[] }).results,
};
export const fileApi = new FileApi(http, createBinHttp(httpOptions));
/** AI는 답이 길게 걸릴 수 있어 3분까지 기다린다 */
export const aiApi = new AiApi(createHttp({ ...httpOptions, timeoutMs: 180_000 }));

/** 서버가 있는지 확인 (3초 안에 /api/health가 note 서버로 답하면 있음) */
export async function probeServer(base?: string): Promise<boolean> {
  if (base === undefined && disabled()) return false;
  try {
    const res = await doFetch(`${base ?? apiUrl()}/api/health`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) return false;
    const j = (await res.json()) as { app?: string };
    return j.app === 'note';
  } catch {
    return false;
  }
}

/** 공유 링크의 앞부분. 웹은 지금 주소, 데스크톱은 서버 주소(서버가 화면도 내준다) */
export const shareOrigin = () => (isDesktop ? apiUrl() : location.origin);

export { ApiError };

/** 서버 알림 스트림 열기 (path 예: /api/sync/events). 서버가 없으면 아무것도 하지 않는다. */
export function openLive(path: string, onData: (d: Record<string, unknown>) => void, onState?: (connected: boolean) => void): () => void {
  if (disabled()) return () => {};
  return listen({ url: `${apiUrl()}${path}`, fetch: doFetch, token: () => session?.token ?? null, onData, onState });
}
