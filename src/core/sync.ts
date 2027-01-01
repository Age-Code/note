/**
 * USN 동기화 — 구현 명세 ① §7을 단순화한 것.
 * 서버는 계정 단위로 USN을 1씩 올린다. 기기는 마지막으로 받은 USN 이후 변경만 받고(증분),
 * 로컬에서 바뀐(dirty) 객체는 '기대 USN'과 함께 올린다. 서버가 먼저 바뀌었으면 서버본을 유지하고
 * 로컬 노트는 conflictSourceNoteGuid를 단 새 노트로 남긴다(절대 덮어쓰지 않음).
 *
 * 1단계에서는 MemorySyncServer로 프로토콜을 검증하고, 자체 서버(server/, HttpSyncServer)도 같은 인터페이스로 붙인다.
 */
import type { CalEvent, EntityKind, Guid, Note, Notebook, NoteTemplate, Pref, SavedSearch, Tag, Task } from './types';
import { newGuid } from './id';

export type EntityOf<K extends EntityKind> = K extends 'note'
  ? Note
  : K extends 'notebook'
    ? Notebook
    : K extends 'tag'
      ? Tag
      : K extends 'task'
        ? Task
        : K extends 'event'
          ? CalEvent
          : K extends 'template'
            ? NoteTemplate
            : K extends 'pref'
              ? Pref
              : SavedSearch;

export type AnyEntity = Note | Notebook | Tag | SavedSearch | Task | CalEvent | NoteTemplate | Pref;

/** 동기화 종류 판: 2 = 작업(task)·일정(event), 3 = 템플릿(template)·공용 설정(pref) */
export const KINDS_VERSION = 3;

export interface SyncState {
  currentTime: number;
  fullSyncBefore: number;
  updateCount: number;
}

export interface SyncChunk {
  chunkHighUSN: number;
  updateCount: number;
  items: { kind: EntityKind; entity: AnyEntity }[];
  expunged: { kind: EntityKind; guid: Guid; usn: number }[];
}

export type UploadResult = { ok: true; usn: number } | { ok: false; server: AnyEntity };

export interface SyncServer {
  getSyncState(): Promise<SyncState>;
  getSyncChunk(afterUSN: number, maxEntries: number): Promise<SyncChunk>;
  /** expectedUsn: 로컬이 알고 있던 서버 USN(새 객체면 0). 다르면 충돌. */
  upload(kind: EntityKind, entity: AnyEntity, expectedUsn: number): Promise<UploadResult>;
  expunge(kind: EntityKind, guid: Guid): Promise<number>;
}

export interface SyncStore {
  getLastUsn(): Promise<number>;
  getLastSyncTime(): Promise<number>;
  setSyncMark(usn: number, time: number): Promise<void>;
  get(kind: EntityKind, guid: Guid): Promise<AnyEntity | undefined>;
  dirty(): Promise<{ kind: EntityKind; entity: AnyEntity }[]>;
  /** 서버본으로 덮어쓰고 dirty=false */
  putClean(kind: EntityKind, entity: AnyEntity): Promise<void>;
  /**
   * 올리기 성공 표시. 올리는 사이에 사용자가 또 고쳤으면 그 변경을 덮지 않고 usn만 갱신해 dirty로 남긴다.
   */
  markUploaded(kind: EntityKind, sent: AnyEntity, usn: number): Promise<void>;
  /** 새 로컬 노트 추가(dirty=true) */
  addLocal(kind: EntityKind, entity: AnyEntity): Promise<void>;
  remove(kind: EntityKind, guid: Guid): Promise<void>;
  /** 로컬에서 영구 삭제해 서버에도 지워야 하는 것 */
  pendingExpunges(): Promise<{ kind: EntityKind; guid: Guid }[]>;
  clearExpunge(kind: EntityKind, guid: Guid): Promise<void>;
  /** 이 기기가 받아 온 종류의 판 (없으면 처음부터 KINDS_VERSION으로 본다) */
  getKindsVersion?(): Promise<number>;
  setKindsVersion?(v: number): Promise<void>;
  /** 받기를 마친 뒤, 올리기 전에 로컬을 정리할 기회 (예: 기본 노트북이 둘이 된 경우 합치기) */
  afterReceive?(): Promise<void>;
  /**
   * 받은 묶음 하나를 한 번에 쓴다 (트랜잭션 하나). 한 개씩 쓰면 그때마다 화면이 노트 전체를 다시 읽어,
   * 노트가 많은 계정을 새 기기에서 받을 때 시간이 노트 수의 제곱으로 늘어난다. fn 안에서는 서버에 요청하지 않는다.
   */
  batch?(fn: () => Promise<void>): Promise<void>;
  /** 되살린 노트의 첨부를 '안 올림'으로 되돌린다. 노트를 영구 삭제할 때 서버가 그 첨부를 지웠을 수 있어, 다음 동기화에서 없는 것만 다시 올린다 */
  recheckFiles?(note: Note): Promise<void>;
}

export interface SyncReport {
  full: boolean;
  received: number;
  sent: number;
  conflicts: number;
}

/** 충돌 시 로컬 노트를 새 노트로 복제 */
export function conflictCopy(local: Note, now: number): Note {
  return {
    ...local,
    guid: newGuid(),
    title: `${local.title || '제목 없음'} (충돌 사본)`,
    usn: 0,
    dirty: true,
    created: now,
    updated: now,
    attributes: { ...local.attributes, conflictSourceNoteGuid: local.guid },
  };
}

/** 올렸다는 표시를 모으는 한도: 개수, 시간 */
const MARK_MAX = 500;
const MARK_MS = 10_000;

export async function runSync(store: SyncStore, server: SyncServer, maxEntries = 100): Promise<SyncReport> {
  const report: SyncReport = { full: false, received: 0, sent: 0, conflicts: 0 };
  const state = await server.getSyncState();
  const lastSync = await store.getLastSyncTime();
  let afterUSN = await store.getLastUsn();
  // 작업·일정이 생기기 전 판으로 받은 기기는 한 번 처음부터 다시 받는다(그때 서버가 그 종류를 건너뛰었으므로)
  const kindsOutdated = store.getKindsVersion ? (await store.getKindsVersion()) < KINDS_VERSION : false;
  if (lastSync < state.fullSyncBefore || (kindsOutdated && afterUSN > 0)) {
    report.full = true;
    afterUSN = 0;
  }

  // 1) 받기
  while (afterUSN < state.updateCount) {
    const chunk = await server.getSyncChunk(afterUSN, maxEntries);
    const apply = async () => {
      for (const { kind, entity } of chunk.items) {
        const local = await store.get(kind, entity.guid);
        // 전체 동기화에서 이미 아는 판을 다시 받은 경우: 아직 안 올린 로컬 수정을 덮지 않는다
        if (local && local.dirty && local.usn === entity.usn) continue;
        if (local && local.dirty && local.usn !== entity.usn) {
          if (kind === 'note' && !sameToReader(local as Note, entity as Note)) {
            await store.addLocal('note', conflictCopy(local as Note, state.currentTime));
            report.conflicts++;
          }
          // 노트 외에는 서버본이 이긴다(이름 변경 등 가벼운 변경).
        }
        const kept = kind === 'note' && local?.dirty ? keepAutofill(local as Note, entity as Note) : null;
        if (kept) await store.addLocal('note', kept);
        else await store.putClean(kind, entity);
        report.received++;
      }
      for (const e of chunk.expunged) {
        const local = e.kind === 'note' ? ((await store.get('note', e.guid)) as Note | undefined) : undefined;
        // 다른 기기에서 영구 삭제했지만 이 기기에 아직 안 올린 글이 있으면 지우지 않고 새 노트처럼 다시 올린다 (서버도 되살리기를 받는다)
        if (local?.dirty && local.active) {
          await store.addLocal('note', { ...local, usn: 0 });
          await store.recheckFiles?.(local);
        } else await store.remove(e.kind, e.guid);
      }
    };
    if (store.batch) await store.batch(apply);
    else await apply();
    if (chunk.chunkHighUSN <= afterUSN) break; // 안전장치
    afterUSN = chunk.chunkHighUSN;
  }
  // 여기까지는 빠짐없이 받았다. 올린 USN이 바로 다음 번호로 이어질 때만 앞당긴다. 번호가 건너뛰면 그사이 다른 기기가 올린 것이 있다는
  // 뜻이라 멈추고, 다음 동기화에서 그 뒤를 받는다. (마지막 번호만 견주던 때는 다른 기기의 변경을 영영 못 받는 일이 있었다)
  let mark = Math.max(afterUSN, state.updateCount);
  const wrote = (usn: number) => { if (usn === mark + 1) mark = usn; };
  await store.afterReceive?.();

  // 2) 영구 삭제 올리기
  for (const e of await store.pendingExpunges()) {
    wrote(await server.expunge(e.kind, e.guid));
    await store.clearExpunge(e.kind, e.guid);
  }

  // 3) 올리기 — 노트북·태그를 먼저 올려야 노트가 가리킬 대상이 서버에 있다.
  const order: EntityKind[] = ['notebook', 'tag', 'search', 'note', 'task', 'event', 'template', 'pref'];
  const errors = new UploadErrors();
  // 노트 하나만 자꾸 끊겨도 뒤의 노트를 막지 않는다. 노트북·태그는 노트가 가리키므로 끊기면 바로 멈춘다
  const noteErrors = new UploadErrors(DROPS);
  const dirty = (await store.dirty()).sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  // 올렸다는 표시는 모아서 한 번에 쓴다. 노트마다 쓰면 그때마다 화면이 노트 전체를 다시 읽는다.
  // 노트가 수천 개면 그 읽기가 몇 초라, 2초마다 쓰던 때는 노트 하나 올릴 때마다 다시 읽는 셈이었다.
  // 표시하기 전에 꺼져도 다음 동기화에서 서버본과 같은 것을 알아보고 넘어간다(사본이 생기지 않음).
  let marks: { kind: EntityKind; entity: AnyEntity; usn: number }[] = [];
  let marked = Date.now();
  const flush = async () => {
    const list = marks;
    marks = [];
    if (list.length) {
      const apply = async () => { for (const m of list) await store.markUploaded(m.kind, m.entity, m.usn); };
      if (store.batch) await store.batch(apply);
      else await apply();
    }
    marked = Date.now();
  };
  try {
    for (const { kind, entity } of dirty) {
      let res!: UploadResult;
      if (!(await (kind === 'note' ? noteErrors : errors).run(async () => { res = await server.upload(kind, { ...entity, dirty: false }, entity.usn); }))) continue;
      if (res.ok) {
        marks.push({ kind, entity, usn: res.usn });
        wrote(res.usn);
        report.sent++;
        if (marks.length >= MARK_MAX || Date.now() - marked >= MARK_MS) await flush();
      } else {
        const theirs = res.server;
        // 보낸 뒤로 사용자가 더 고쳤을 수 있으니 지금 판으로 사본을 만든다
        const cur = ((await store.get(kind, entity.guid)) ?? entity) as Note;
        const copy = kind === 'note' && !sameToReader(cur, theirs as Note) ? conflictCopy(cur, Date.now()) : null;
        const kept = kind === 'note' ? keepAutofill(cur, theirs as Note) : null;
        // 사본 만들기와 서버본 넣기를 함께 끝낸 뒤에 사본을 올린다. 올리다 끊겨도 다음에 사본을 또 만들지 않게
        const settle = async () => {
          if (copy) await store.addLocal('note', copy);
          if (kept) await store.addLocal('note', kept); // 다음 동기화 때 올라간다
          else await store.putClean(kind, theirs);
        };
        if (store.batch) await store.batch(settle);
        else await settle();
        wrote(theirs.usn);
        if (copy) {
          report.conflicts++;
          await noteErrors.run(async () => {
            const up = await server.upload('note', { ...copy, dirty: false }, 0);
            if (!up.ok) return;
            await store.markUploaded('note', copy, up.usn);
            wrote(up.usn);
          });
        }
      }
    }
  } finally {
    await flush();
  }

  const after = await server.getSyncState();
  await store.setSyncMark(mark, after.currentTime);
  if (kindsOutdated) await store.setKindsVersion?.(KINDS_VERSION);
  errors.done();
  noteErrors.done();
  return report;
}

/**
 * 하나씩 올리다 서버가 그것만 거절하면(너무 큼 413, 형식 422) 건너뛰고 나머지를 계속 올린다.
 * 하나 때문에 뒤의 노트·첨부가 모두 이 기기에만 남지 않게. 로그인 만료·용량 부족은 바로 멈춘다.
 * 연결 끊김(status 0)도 바로 멈추지만, 노트·첨부는 큰 것 하나만 끊기는 일이 있어 drops번 잇따라 끊길 때만 멈춘다.
 * 건너뛴 것은 '안 올라감'으로 남고, done()이 오류를 알린다.
 */
export class UploadErrors {
  private first: unknown = null;
  private dropped = 0;
  constructor(private drops = 1) {}
  async run(fn: () => Promise<unknown>): Promise<boolean> {
    try {
      await fn();
      this.dropped = 0;
      return true;
    } catch (e) {
      const status = (e as { status?: unknown } | null)?.status;
      if (status === 0 ? ++this.dropped >= this.drops : status !== 413 && status !== 422) throw e;
      this.first ??= e;
      return false;
    }
  }
  done() {
    if (this.first) throw this.first;
  }
}

/** 노트·첨부가 이만큼 잇따라 끊기면 연결이 안 되는 것으로 보고 멈춘다 */
export const DROPS = 3;

/** 노트보다 먼저 올릴 첨부 수와 시간. 느린 연결에서 첨부가 노트를 오래 막지 않게 한다 */
export const FILES_FIRST = 20;
const FILES_FIRST_MS = 20_000;

/**
 * 첨부를 작은 것부터 올린다. limit이 있으면(노트보다 먼저 올릴 때) 그 개수·시간까지만, 한 번 끊기면 바로 노트로 넘어간다.
 * put은 올렸으면 true, 이 기기에 내용이 없으면 false.
 */
export async function uploadFiles<F extends { hash: string; size: number }>(
  pending: F[],
  limit: number,
  missingOf: (hashes: string[]) => Promise<string[]>,
  put: (f: F) => Promise<boolean>,
  mark: (hash: string) => unknown,
): Promise<number> {
  const first = limit !== Infinity;
  const want = [...pending].sort((a, b) => (a.size || Infinity) - (b.size || Infinity) || 0).slice(0, limit);
  if (!want.length) return 0;
  const start = Date.now();
  const errors = new UploadErrors(first ? 1 : DROPS);
  const missing = new Set(await missingOf(want.map((f) => f.hash)));
  let sent = 0;
  for (const f of want) {
    if (first && Date.now() - start >= FILES_FIRST_MS) break;
    if (missing.has(f.hash)) {
      let had = false;
      if (!(await errors.run(async () => { had = await put(f); })) || !had) continue;
      sent++;
    }
    await mark(f.hash);
  }
  errors.done();
  return sent;
}

/**
 * 첨부와 노트를 함께 동기화한다. 평소에는 첨부가 먼저 올라가 다른 기기가 그림을 바로 받는다.
 * 첨부가 많으면(대량 가져오기) 몇 개만 먼저 올리고 노트를 올린 뒤 나머지를 올린다.
 * 전에는 첨부를 모두 올릴 때까지 노트가 하나도 안 올라가, 중간에 창을 닫거나 첨부 하나가 실패하면 노트가 서버에 없었다.
 */
export async function syncWithFiles(files: (limit?: number) => Promise<unknown>, notes: () => Promise<SyncReport>): Promise<SyncReport> {
  // 먼저 올리다 난 오류로 노트를 막지 않는다. 남은 첨부는 아래에서 다시 올리고, 그때도 안 되면 오류로 알린다
  await files(FILES_FIRST).catch(() => undefined);
  const report = await notes();
  await files();
  return report;
}

/** 메모리 서버: 프로토콜 검증·데모용 */
export class MemorySyncServer implements SyncServer {
  updateCount = 0;
  fullSyncBefore = 0;
  private data = new Map<string, { kind: EntityKind; entity: AnyEntity }>();
  private expunged: { kind: EntityKind; guid: Guid; usn: number }[] = [];
  private key = (k: EntityKind, g: Guid) => `${k}:${g}`;

  async getSyncState(): Promise<SyncState> {
    return { currentTime: Date.now(), fullSyncBefore: this.fullSyncBefore, updateCount: this.updateCount };
  }

  async getSyncChunk(afterUSN: number, maxEntries: number): Promise<SyncChunk> {
    const all = [
      ...[...this.data.values()].map((v) => ({ usn: v.entity.usn, item: v, ex: null })),
      ...this.expunged.map((e) => ({ usn: e.usn, item: null, ex: e })),
    ]
      .filter((x) => x.usn > afterUSN)
      .sort((a, b) => a.usn - b.usn)
      .slice(0, maxEntries);
    return {
      chunkHighUSN: all.length ? all[all.length - 1].usn : afterUSN,
      updateCount: this.updateCount,
      items: all.filter((x) => x.item).map((x) => structuredClone(x.item!)),
      expunged: all.filter((x) => x.ex).map((x) => x.ex!),
    };
  }

  async upload(kind: EntityKind, entity: AnyEntity, expectedUsn: number): Promise<UploadResult> {
    const cur = this.data.get(this.key(kind, entity.guid));
    const curUsn = cur?.entity.usn ?? 0;
    if (cur && curUsn !== expectedUsn) return { ok: false, server: structuredClone(cur.entity) };
    this.expunged = this.expunged.filter((e) => !(e.kind === kind && e.guid === entity.guid));
    const usn = ++this.updateCount;
    this.data.set(this.key(kind, entity.guid), { kind, entity: { ...structuredClone(entity), usn, dirty: false } });
    return { ok: true, usn };
  }

  async expunge(kind: EntityKind, guid: Guid): Promise<number> {
    this.data.delete(this.key(kind, guid));
    const usn = ++this.updateCount;
    this.expunged.push({ kind, guid, usn });
    return usn;
  }
}

/** usn·dirty를 빼고 같은 내용인지 */
export function sameContent(a: AnyEntity, b: AnyEntity): boolean {
  const strip = ({ usn: _u, dirty: _d, ...rest }: AnyEntity) => rest;
  return stableJson(strip(a)) === stableJson(strip(b));
}
/**
 * 읽는 사람에게 같은 노트인가. 두 기기가 같은 일기를 함께 열면 둘 다 사진 촬영 정보·장소 이름·날씨를 저절로 채워 올리는데,
 * 이런 저절로 채운 칸만 다르면 충돌 사본을 만들지 않는다 (서버본을 쓴다).
 */
export function sameToReader(a: Note, b: Note): boolean {
  const place = !!a.diary?.placeName && !!b.diary?.placeName; // 한쪽만 채운 것은 같다고 본다. 서로 다르게 적었으면 다르다
  const seen = (n: Note) => ({
    title: n.title, content: n.content, notebook: n.notebookGuid, tags: [...n.tagGuids].sort(), active: n.active,
    attributes: { ...n.attributes, placeName: undefined, latitude: undefined, longitude: undefined },
    diary: n.diary && { ...n.diary, photos: undefined, seen: undefined, placeName: place ? n.diary.placeName : undefined, weather: n.diary.weather?.source === 'open-meteo' ? undefined : n.diary.weather },
  });
  return stableJson(seen(a)) === stableJson(seen(b));
}
/** 읽는 사람에게 같은 일기인데 서버본에 없는 칸(장소 이름·날씨·사진 정보)이 이 기기에만 있으면 보탠 판. 보탤 것이 없으면 null */
function keepAutofill(local: Note, server: Note): Note | null {
  const l = local.diary;
  const s = server.diary;
  if (!l || !s || !sameToReader(local, server)) return null;
  const diary = { ...s };
  if (!s.placeName && l.placeName) diary.placeName = l.placeName;
  if (s.weather === undefined && l.weather) diary.weather = l.weather;
  if (l.photos) diary.photos = { ...l.photos, ...s.photos };
  if (l.seen) diary.seen = [...new Set([...(s.seen ?? []), ...l.seen])];
  if (stableJson(diary) === stableJson(s)) return null;
  return { ...server, diary, attributes: { ...server.attributes, placeName: diary.placeName }, dirty: true };
}
function stableJson(v: unknown): string {
  return JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))) : x));
}
