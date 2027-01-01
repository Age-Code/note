/**
 * 언제 동기화할지 정한다: 로그인 직후, 로컬 변경 2초 뒤, 30초마다, 창으로 돌아왔을 때, 다시 온라인이 됐을 때.
 * 실패하면 30초부터 최대 5분까지 간격을 늘려 다시 시도한다.
 */
import { runSync, syncWithFiles, type SyncReport, type SyncServer } from '../core/sync';
import type { Table } from 'dexie';
import { db as defaultDb, type NoteDB } from './db';
import { dexieSyncStore, pendingChanges } from './repo';
import { gcLocalFiles, uploadPendingFiles } from './files';

/** 같은 기기의 다른 창이 로컬 DB에 썼다는 알림 채널 */
export const WRITES_CHANNEL = 'note.local-writes';

/** 동기화를 돌리지 않는 창(데스크톱의 별도 노트 창·빠른 메모)에서: 로컬 쓰기를 메인 창에 알린다 */
export function broadcastLocalWrites(d: NoteDB): () => void {
  if (typeof BroadcastChannel === 'undefined') return () => {};
  const bc = new BroadcastChannel(WRITES_CHANNEL);
  const post = () => bc.postMessage('write');
  const tables = [d.notes, d.notebooks, d.tags, d.searches, d.expunges, d.files, d.tasks, d.events, d.templates, d.prefs] as Table<any, any>[];
  for (const t of tables) { t.hook('creating', post); t.hook('updating', post); t.hook('deleting', post); }
  return () => {
    for (const t of tables) { t.hook('creating').unsubscribe(post); t.hook('updating').unsubscribe(post); t.hook('deleting').unsubscribe(post); }
    bc.close();
  };
}
import type { FileApi } from '../core/fileApi';

export type SyncPhase = 'idle' | 'syncing' | 'offline' | 'error';
export interface SyncStatus {
  phase: SyncPhase;
  lastSync: number | null;
  pending: number;
  error: string | null;
  lastReport: SyncReport | null;
}

const EDIT_DELAY = 2000;
const POLL = 30_000;
const SLOW_POLL = 5 * 60_000;
const MAX_BACKOFF = 5 * 60_000;
const GC_EVERY = 60 * 60_000;

export class SyncController {
  status: SyncStatus = { phase: 'idle', lastSync: null, pending: 0, error: null, lastReport: null };
  private listeners = new Set<(s: SyncStatus) => void>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private poll: ReturnType<typeof setInterval> | null = null;
  private running: Promise<void> | null = null;
  private again = false;
  private failures = 0;
  private stopped = true;
  private cleanups: (() => void)[] = [];
  private lastGc = 0;

  /** 실시간 알림 연결 중인지 */
  live = false;
  private stopLive: (() => void) | null = null;

  /**
   * live: 서버 알림 스트림을 여는 함수(멈추는 함수를 돌려줌). 알림의 updateCount가 이 기기가 받은 USN보다 크면 바로 동기화한다.
   */
  constructor(
    private server: SyncServer,
    private d: NoteDB = defaultDb,
    private files: FileApi | null = null,
    private openLive: ((onData: (d: Record<string, unknown>) => void, onState: (c: boolean) => void) => () => void) | null = null,
  ) {}

  subscribe(fn: (s: SyncStatus) => void) {
    this.listeners.add(fn);
    fn(this.status);
    return () => void this.listeners.delete(fn);
  }

  private set(patch: Partial<SyncStatus>) {
    this.status = { ...this.status, ...patch };
    for (const fn of this.listeners) fn(this.status);
  }

  start() {
    if (!this.stopped) return;
    this.stopped = false;
    // 로컬 쓰기를 감지해 잠시 뒤 올린다.
    const onWrite = () => this.schedule(EDIT_DELAY);
    for (const t of [this.d.notes, this.d.notebooks, this.d.tags, this.d.searches, this.d.expunges, this.d.files, this.d.tasks, this.d.events, this.d.templates, this.d.prefs] as Table<any, any>[]) {
      t.hook('creating', onWrite);
      t.hook('updating', onWrite);
      t.hook('deleting', onWrite);
      this.cleanups.push(() => {
        t.hook('creating').unsubscribe(onWrite);
        t.hook('updating').unsubscribe(onWrite);
        t.hook('deleting').unsubscribe(onWrite);
      });
    }
    // 데스크톱 앱의 다른 창(별도 노트 창·빠른 메모)에서 쓴 것도 알림을 받아 올린다
    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel(WRITES_CHANNEL);
      bc.onmessage = onWrite;
      this.cleanups.push(() => bc.close());
    }
    const now = () => this.schedule(0);
    const offline = () => this.set({ phase: 'offline' });
    const visible = () => document.visibilityState === 'visible' && now();
    window.addEventListener('online', now);
    window.addEventListener('offline', offline);
    window.addEventListener('focus', now);
    document.addEventListener('visibilitychange', visible);
    this.cleanups.push(() => {
      window.removeEventListener('online', now);
      window.removeEventListener('offline', offline);
      window.removeEventListener('focus', now);
      document.removeEventListener('visibilitychange', visible);
    });
    this.poll = setInterval(() => { if (!this.live) this.schedule(0); }, POLL);
    // 실시간 알림이 붙어 있으면 30초 폴링은 쉬고, 5분마다 한 번만 확인한다
    const slow = setInterval(() => this.schedule(0), SLOW_POLL);
    this.cleanups.push(() => clearInterval(slow));
    if (this.openLive) {
      this.stopLive = this.openLive(
        (data) => void this.onLive(data),
        (c) => { this.live = c; if (c) this.schedule(0); },
      );
    }
    this.schedule(0);
  }

  private async onLive(data: Record<string, unknown>) {
    const n = typeof data.updateCount === 'number' ? data.updateCount : null;
    if (n == null || this.stopped) return;
    const mine = ((await this.d.meta.get('lastUsn'))?.value as number | undefined) ?? 0;
    if (n > mine) {
      if (this.running) this.again = true;
      else this.schedule(0);
    }
  }

  stop() {
    this.stopped = true;
    this.stopLive?.();
    this.stopLive = null;
    this.live = false;
    if (this.timer) clearTimeout(this.timer);
    if (this.poll) clearInterval(this.poll);
    this.timer = this.poll = null;
    for (const c of this.cleanups.splice(0)) c();
  }

  private schedule(ms: number) {
    // 동기화 중의 쓰기(받은 노트 저장 등)는 무시한다. 그사이 사용자가 고친 것은 끝난 뒤 pending으로 잡힌다.
    if (this.stopped || this.running) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.syncNow(), ms);
  }

  /** 지금 동기화 (이미 도는 중이면 그것이 끝날 때까지 기다린 뒤 한 번 더) */
  async syncNow(): Promise<void> {
    if (this.running) {
      this.again = true;
      return this.running;
    }
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.set({ phase: 'offline', pending: await pendingChanges(this.d) });
      return;
    }
    this.running = (async () => {
      this.set({ phase: 'syncing' });
      try {
        const report = await syncWithFiles(
          async (limit) => { if (this.files) await uploadPendingFiles(this.files, this.d, limit); },
          () => runSync(dexieSyncStore(this.d), this.server),
        );
        // 안 쓰는 첨부 정리는 모든 노트 본문을 훑는다(노트가 많으면 무거움). 한 시간 지나야 지울 수 있으니 한 시간에 한 번만
        if (Date.now() - this.lastGc >= GC_EVERY) {
          this.lastGc = Date.now();
          await gcLocalFiles(this.d).catch(() => 0);
        }
        this.failures = 0;
        this.set({ phase: 'idle', lastSync: Date.now(), error: null, lastReport: report, pending: await pendingChanges(this.d) });
      } catch (e) {
        const pending = await pendingChanges(this.d);
        // 조금이라도 올렸으면 기다리는 시간을 늘리지 않는다 (느린 연결에서 대량으로 올릴 때 5분씩 쉬지 않게)
        this.failures = pending < this.status.pending ? 1 : this.failures + 1;
        this.set({ phase: 'error', error: e instanceof Error ? e.message : String(e), pending });
      }
    })();
    await this.running;
    this.running = null;
    if (this.stopped) return;
    if (this.status.phase === 'error') {
      this.again = false;
      this.schedule(Math.min(POLL * 2 ** (this.failures - 1), MAX_BACKOFF));
    } else if (this.again || this.status.pending > 0) {
      this.again = false;
      this.schedule(EDIT_DELAY);
    }
  }
}
