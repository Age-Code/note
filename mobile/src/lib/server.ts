/**
 * 자체 서버(라즈베리파이의 server/, FastAPI) 연결과 로그인, 동기화 시점.
 * 앱을 처음 열면 서버 주소를 묻는다. 서버 없이 '이 기기에서만 쓰기'도 고를 수 있다(나중에 더보기에서 연결).
 * 동기화 시점은 웹(syncController)과 같다: 로그인 직후, 고친 뒤 2초, 30초마다, 앱으로 돌아왔을 때.
 */
import { AppState } from 'react-native';
import { useSyncExternalStore } from 'react';
import { ApiError, createHttp, seg } from '@core/api';
import { HttpSyncServer } from '@core/httpServer';
import { runSync, syncWithFiles, uploadFiles, type SyncReport } from '@core/sync';
import { FileApi, type FileScope } from '@core/fileApi';
import { createBinHttp } from '@core/api';
import { randomSecretWeb, startGoogleAppLogin, type GoogleAppLogin } from '@core/googleLogin';
import * as Crypto from 'expo-crypto';
import * as Linking from 'expo-linking';
import { isChallenge, TwoFactorApi } from '@core/twofa';
import { prompt } from '../ui/dialogs';
import { blobs } from './blobs';
import { readToken, SECURE, writeToken } from './secret';
import { startWidgetSync } from './widget';
import * as store from './store';

export interface SessionUser {
  id: string;
  email: string;
  emailConfirmed: boolean;
}
export interface Session {
  token: string;
  user: SessionUser;
}
/** 처음 실행 때 고른 사용 방식 */
export type Mode = 'server' | 'local';

export const getMode = () => store.getSetting<Mode>('mode') ?? null;
/** 기본 서버. 처음 실행하면 주소를 묻지 않고 이 서버의 로그인 화면으로 바로 간다(설정 → 서버 주소에서 바꿀 수 있음). */
export const DEFAULT_SERVER_URL = 'https://note.gwang.store';
export const getServerUrl = () => store.getSetting<string>('serverUrl') || DEFAULT_SERVER_URL;
/**
 * 로그인 정보. 토큰은 휴대폰 암호화 저장소(secret.ts)에, 계정 정보(이메일 등)만 앱 설정에 둔다.
 * 예전 판처럼 설정에 토큰이 남아 있으면 처음 읽을 때 암호화 저장소로 옮기고 설정에서는 지운다.
 */
export function getSession(): Session | null {
  const s = store.getSetting<Session>('session');
  if (!s) return null;
  if (!SECURE) return s;
  if (s.token) {
    try {
      writeToken(s.token);
      store.setSetting('session', { ...s, token: '' });
    } catch {
      /* 잠금 해제 전 등으로 못 썼으면 설정에 둔 채 다음에 다시 옮긴다 */
    }
    return s;
  }
  const token = readToken();
  return token ? { ...s, token } : null;
}

function saveSession(s: Session | null) {
  if (!SECURE) return store.setSetting('session', s);
  writeToken(s?.token ?? null);
  store.setSetting('session', s ? { ...s, token: '' } : null);
}

/** 'http://' 생략, 끝의 / 제거 */
export function normalizeUrl(raw: string): string {
  let u = raw.trim().replace(/\/+$/, '');
  if (!u) return '';
  if (!/^https?:\/\//i.test(u)) u = `http://${u}`;
  return u;
}

/** 서버가 note 서버인지 확인 (5초) */
export async function probeServer(url: string): Promise<'ok' | 'not-note' | 'unreachable'> {
  try {
    const res = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) return 'not-note';
    const j = (await res.json()) as { app?: string };
    return j.app === 'note' ? 'ok' : 'not-note';
  } catch {
    return 'unreachable';
  }
}

const httpOptions = {
  get baseUrl() {
    return getServerUrl();
  },
  token: () => getSession()?.token ?? null,
  // 로그인이 만료되면 세션만 지운다. 노트는 남고, 같은 계정으로 다시 로그인하면 이어서 동기화된다.
  onUnauthorized: () => setSession(null),
};
export const http = createHttp(httpOptions);
// 동기화 답을 기다리는 사이 로그아웃했으면 그 답을 쓰지 않는다 (지운 노트가 이 기기에 다시 생기지 않게)
const syncServer = new HttpSyncServer(async (method, path, body) => {
  const token = getSession()?.token;
  const r = await http(method, path, body);
  if (!token || getSession()?.token !== token) throw new ApiError('로그아웃되어 동기화를 멈췄습니다.', 401);
  return r;
});
export const fileApi = new FileApi(http, createBinHttp(httpOptions));

export function chooseLocalOnly() {
  store.setSetting('mode', 'local');
}

export function setServer(url: string) {
  store.setSetting('serverUrl', url);
  store.setSetting('mode', 'server');
}

function setSession(s: Session | null) {
  saveSession(s);
  if (s) {
    store.claimLocalData(s.user.id);
    sync.start();
  } else {
    sync.stop();
  }
}

export const authMessage = (e: unknown) => (e instanceof ApiError || e instanceof Error ? e.message : String(e));

export const twoFactorApi = new TwoFactorApi(http);

/**
 * 서버의 로그인 답: 세션이면 바로, 2단계 인증이 켜진 계정이면 인증 앱 코드(또는 복구 코드)를 물어 세션으로 바꾼다.
 * 코드가 틀리면 다시 묻고(서버가 5번까지 받음), 취소하면 null.
 */
async function acceptLogin(r: unknown): Promise<Session | null> {
  if (!isChallenge(r)) {
    setSession(r as Session);
    return r as Session;
  }
  let message = '인증 앱에 보이는 6자리 코드를 넣으세요. 휴대폰을 잃어버렸으면 복구 코드를 넣어도 됩니다.';
  for (;;) {
    const code = await prompt({ title: '2단계 인증', message, placeholder: '123456', ok: '확인' });
    if (code == null) return null;
    try {
      const s = await twoFactorApi.verify<Session>(r.ticket, code.trim());
      setSession(s);
      return s;
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) throw e;
      message = authMessage(e);
      if (message.includes('처음부터')) throw e;
    }
  }
}

/** 로그인. 2단계 인증 코드를 묻다가 취소하면 false */
export async function signIn(email: string, password: string): Promise<boolean> {
  return !!(await acceptLogin(await http('POST', '/api/auth/login', { email: email.trim(), password })));
}

export async function signUp(email: string, password: string) {
  setSession((await http('POST', '/api/auth/signup', { email: email.trim(), password })) as Session);
}

/** 서버에 Google 로그인이 켜져 있는지 (/api/health의 google) */
export async function googleAvailable(): Promise<boolean> {
  try {
    const h = (await http('GET', '/api/health')) as { google?: boolean } | null;
    return !!h?.google;
  } catch {
    return false;
  }
}

/** 휴대폰 브라우저에서 Google 로그인하고, 확인이 끝나면 이 앱이 세션을 받는다 (wait가 끝나면 로그인됨) */
export async function startGoogleLogin(): Promise<GoogleAppLogin> {
  const login = await startGoogleAppLogin({
    baseUrl: getServerUrl(),
    http,
    secret: randomSecretWeb(),
    sha256Hex: (v) => Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, v, { encoding: Crypto.CryptoEncoding.HEX }),
  });
  await Linking.openURL(login.url);
  const wait = login.wait;
  return {
    ...login,
    wait: async () => {
      const r = await wait();
      return r ? acceptLogin(r) : null;
    },
  };
}

export async function sendPasswordReset(email: string) {
  await http('POST', '/api/auth/reset', { email: email.trim() });
}

/** 로그아웃: 서버 세션을 끊고 이 기기의 사본을 지운다(서버에는 남음) */
export async function signOut() {
  try {
    await http('POST', '/api/auth/logout');
  } catch {
    /* 오프라인이거나 이미 만료됨 */
  }
  setSession(null);
  store.clearLocalData();
}

/** 서버 연결을 끊고 이 기기에서만 쓰기로 (로그인 중이면 먼저 로그아웃해야 함) */
// ── 첨부 파일 ───────────────────────────────────────
const authHeaders = (): Record<string, string> => {
  const t = getSession()?.token;
  return t ? { authorization: `Bearer ${t}` } : {};
};

/** 파일 주소 (내 파일 / 공유받은 노트의 파일) */
const fileUrl = (hash: string, scope: FileScope) =>
  scope.kind === 'shared' ? `${getServerUrl()}/api/notes/${seg(scope.owner)}/${seg(scope.guid)}/files/${seg(hash)}`
  : scope.kind === 'public' ? `${getServerUrl()}/api/public/${seg(scope.token)}/files/${seg(hash)}`
  : `${getServerUrl()}/api/files/${seg(hash)}`;

/**
 * 이 기기에 없으면 서버에서 받는다. 받으면 true.
 * 공유받은 노트의 파일도 같은 해시 폴더에 두고, 내 노트에 쓰이지 않으면 한 시간 뒤 gcFiles가 지운다.
 */
export async function ensureFile(hash: string, mime: string, scope: FileScope = { kind: 'mine' }): Promise<boolean> {
  if (blobs.has(hash)) return true;
  if (!getSession() || !getServerUrl()) return false;
  const ok = await blobs.download(fileUrl(hash, scope), hash, authHeaders());
  if (ok) {
    const bytes = blobs.readBytes(hash);
    if (bytes) store.storeFile(bytes, mime, 1);
  }
  return ok;
}

/** 파일 하나를 바로 서버에 올린다 (문서 스캔 글자 인식, 공유받은 노트에 넣은 사진) */
export async function uploadFileNow(hash: string, scope: FileScope = { kind: 'mine' }) {
  const meta = store.fileMeta(hash);
  const bytes = blobs.readBytes(hash);
  if (!meta || !bytes) throw new Error('파일을 찾지 못했습니다.');
  await fileApi.put(hash, bytes, meta.mime, scope);
  if (scope.kind === 'mine') store.markFileUploaded(hash);
}

/** 노트에 든 파일 중 서버에 없는 것을 올린다. limit이 있으면 그 개수까지만 */
async function uploadPendingFiles(limit = Infinity) {
  await uploadFiles(
    store.pendingFiles(),
    limit,
    (hs) => fileApi.missing(hs),
    async (f) => {
      const bytes = blobs.readBytes(f.hash);
      if (bytes) await fileApi.put(f.hash, bytes, f.mime);
      return !!bytes;
    },
    (hash) => store.markFileUploaded(hash),
  );
}

// ── 동기화 ──────────────────────────────────────────
export type SyncPhase = 'idle' | 'syncing' | 'error' | 'off';
export interface SyncStatus {
  phase: SyncPhase;
  lastSync: number | null;
  pending: number;
  error: string | null;
  lastReport: SyncReport | null;
}

const EDIT_DELAY = 2000;
const POLL = 30_000;
const MAX_BACKOFF = 5 * 60_000;

class MobileSync {
  status: SyncStatus = { phase: 'off', lastSync: null, pending: 0, error: null, lastReport: null };
  private listeners = new Set<() => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private failures = 0;
  private cleanups: (() => void)[] = [];

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  };
  private set(p: Partial<SyncStatus>) {
    this.status = { ...this.status, ...p };
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        /* 화면을 그리다 난 오류를 동기화 실패로 보지 않는다 */
      }
    }
  }

  get started() {
    return this.status.phase !== 'off';
  }

  start() {
    if (this.started || !getSession()) return;
    this.set({ phase: 'idle', lastSync: store.getMeta<number>('lastSync') ?? null, pending: store.pendingChanges() });
    this.cleanups.push(store.onWrite(() => this.schedule(EDIT_DELAY)));
    const sub = AppState.addEventListener('change', (s) => s === 'active' && this.schedule(0));
    this.cleanups.push(() => sub.remove());
    this.poll = setInterval(() => AppState.currentState === 'active' && this.schedule(0), POLL);
    this.schedule(0);
  }

  stop() {
    if (this.timer) clearTimeout(this.timer);
    if (this.poll) clearInterval(this.poll);
    this.timer = this.poll = null;
    for (const c of this.cleanups.splice(0)) c();
    this.set({ phase: 'off', error: null });
  }

  private schedule(ms: number) {
    if (!this.started || this.running) {
      if (this.running) this.again = true;
      return;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncNow(), ms);
  }

  async syncNow(): Promise<void> {
    if (!this.started) return;
    if (this.running) {
      this.again = true;
      return this.running;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.running = (async () => {
      this.set({ phase: 'syncing' });
      try {
        const report = await syncWithFiles(uploadPendingFiles, () => runSync(store.syncStore, syncServer));
        store.gcFiles();
        this.failures = 0;
        this.set({ phase: 'idle', lastSync: Date.now(), error: null, lastReport: report, pending: store.pendingChanges() });
      } catch (e) {
        const pending = store.pendingChanges();
        // 조금이라도 올렸으면 기다리는 시간을 늘리지 않는다 (느린 연결에서 대량으로 올릴 때 5분씩 쉬지 않게)
        this.failures = pending < this.status.pending ? 1 : this.failures + 1;
        this.set({ phase: 'error', error: authMessage(e), pending });
      }
    })();
    await this.running;
    this.running = null;
    if (!this.started) return;
    if (this.status.phase === 'error') {
      this.again = false;
      this.schedule(Math.min(POLL * 2 ** (this.failures - 1), MAX_BACKOFF));
    } else if (this.again || this.status.pending > 0) {
      this.again = false;
      this.schedule(EDIT_DELAY);
    }
  }
}

export const sync = new MobileSync();
export const useSyncStatus = () => useSyncExternalStore(sync.subscribe, () => sync.status);

/** 앱 시작: 저장소를 읽고, 로그인돼 있으면 동기화를 켠다 */
export function bootstrap() {
  store.loadStore();
  startWidgetSync();
  if (getSession()) {
    sync.start();
    // 이메일 확인 여부 등 계정 정보 새로 고침 (오프라인이면 조용히 넘어감)
    http('GET', '/api/auth/me').then(
      (user) => {
        const cur = getSession();
        if (cur) saveSession({ ...cur, user: user as SessionUser });
      },
      () => undefined,
    );
  }
}
