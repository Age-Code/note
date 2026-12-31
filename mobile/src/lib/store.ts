/**
 * 이 기기의 노트 사본. 웹 앱의 Dexie 저장소(src/db/repo.ts)와 같은 규칙을 따른다.
 * - 모든 쓰기는 dirty=true로 표시해 다음 동기화에서 올라간다.
 * - 서버에 있던 것(usn>0)을 지우면 expunge 목록에 남겨 서버에서도 지운다.
 * 데이터는 메모리에 두고 바뀔 때마다 kv(SQLite)에 바로 쓴다. 화면은 version이 바뀌면 다시 그린다.
 */
import { isTagColor, type TagColor } from '@core/tagColors';
import { useSyncExternalStore } from 'react';
import type { CalEvent, EntityKind, Guid, Note, Notebook, NoteTemplate, Pref, SavedSearch, Shortcut, Tag, Task } from '@core/types';
import { DAILY_SOURCE, PREF_GUIDS, builtinById, dailySettings, dayStart, findDaily, instantiate, isBuiltin, makePref, templateFromNote, type PrefKey } from '@core/templates';
import { completionPatch, makeEvent, makeTask, normalizeEvent, normalizeTask, stripSync } from '@core/tasks';
import { newGuid } from '@core/id';
import { mergedContent, type MergeOptions } from '@core/merge';
import { EMPTY_DOC, summarize } from '@core/content';
import { assertUniqueName, normalizeNoteTitle, validateName, validateTagName, ValidationError } from '@core/validate';
import { LIMITS } from '@core/limits';
import { withNoteDefaults } from '@core/noteDefaults';
import { cleanPeople, copyOfNote, DIARY_NOTEBOOK, pruneDiaryPhotos, type DiaryInfo } from '@core/diary';
import { collectResources, md5Bytes } from '@core/files';
import { sameContent, type AnyEntity, type SyncStore } from '@core/sync';
import { kv } from './kv';
import { blobs } from './blobs';

type Row<K extends EntityKind> = K extends 'note' ? Note : K extends 'notebook' ? Notebook : K extends 'tag' ? Tag : K extends 'task' ? Task : K extends 'event' ? CalEvent : K extends 'template' ? NoteTemplate : K extends 'pref' ? Pref : SavedSearch;
export interface FileMeta {
  hash: string;
  mime: string;
  size: number;
  uploaded: 0 | 1;
  created: number;
}

const KINDS: EntityKind[] = ['notebook', 'tag', 'search', 'note', 'task', 'event', 'template', 'pref'];
const data = {
  note: new Map<Guid, Note>(),
  notebook: new Map<Guid, Notebook>(),
  tag: new Map<Guid, Tag>(),
  search: new Map<Guid, SavedSearch>(),
  task: new Map<Guid, Task>(),
  event: new Map<Guid, CalEvent>(),
  template: new Map<Guid, NoteTemplate>(),
  pref: new Map<Guid, Pref>(),
};
const meta = new Map<string, unknown>();
const expunges = new Map<string, { kind: EntityKind; guid: Guid }>();
const files = new Map<string, FileMeta>();
/** 앱 설정(서버 주소 등) — 로그아웃해도 지우지 않는다 */
const settings = new Map<string, unknown>();

let version = 0;
const listeners = new Set<() => void>();
const writeListeners = new Set<() => void>();
let loaded = false;

/** 묶음으로 쓰는 중이면 화면 알림을 끝에 한 번만 보낸다 (null = 묶음 아님) */
let held: { any: boolean; write: boolean } | null = null;

function changed(write = true) {
  if (held) {
    held.any = true;
    held.write ||= write;
    return;
  }
  if (soonTimer) clearTimeout(soonTimer);
  soonTimer = null;
  notify();
  if (write) for (const fn of writeListeners) fn();
}

function notify() {
  version++;
  let failed = false;
  for (const fn of listeners) {
    try {
      fn();
    } catch {
      // 화면을 다시 그리다 난 오류(React 'Maximum update depth' 등)가 저장·동기화를 멈추게 하지 않는다. 잠시 뒤 다시 알린다
      failed = true;
    }
  }
  if (failed) changedSoon();
}

/**
 * 동기화가 쓴 것은 모아서 알린다. 올린 노트마다 알리면 노트가 많을 때 온 화면을 수백 번 다시 그리고,
 * 그리는 일이 밀리면 React가 'Maximum update depth' 오류를 던져 동기화가 중간에 끊겼다.
 */
const SOON_MS = 300;
let soonTimer: ReturnType<typeof setTimeout> | null = null;
function changedSoon() {
  soonTimer ??= setTimeout(() => {
    soonTimer = null;
    notify();
  }, SOON_MS);
}

export function loadStore() {
  if (loaded) return;
  loaded = true;
  for (const { t, k, v } of kv.loadAll()) {
    if (t in data) (data as Record<string, Map<string, unknown>>)[t].set(k, v);
    else if (t === 'meta') meta.set(k, v);
    else if (t === 'expunge') expunges.set(k, v as { kind: EntityKind; guid: Guid });
    else if (t === 'file') files.set(k, v as FileMeta);
    else if (t === 'setting') settings.set(k, v);
  }
  version++;
}

export const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => void listeners.delete(fn);
};
/** 사용자가 고친 것(동기화 대상)이 생기면 */
export const onWrite = (fn: () => void) => {
  writeListeners.add(fn);
  return () => void writeListeners.delete(fn);
};
export const useVersion = () => useSyncExternalStore(subscribe, () => version);

// ── 읽기 ────────────────────────────────────────────
export const all = <K extends EntityKind>(kind: K) => [...data[kind].values()] as Row<K>[];
export const get = <K extends EntityKind>(kind: K, guid: Guid) => data[kind].get(guid) as Row<K> | undefined;
export const activeNotes = () => all('note').filter((n) => n.active);
export const trashedNotes = () => all('note').filter((n) => !n.active);
export const getMeta = <T>(key: string) => meta.get(key) as T | undefined;
export const getSetting = <T>(key: string) => settings.get(key) as T | undefined;
export const fileMeta = (hash: string) => files.get(hash);

// ── 쓰기(내부) ──────────────────────────────────────
function put<K extends EntityKind>(kind: K, e: Row<K>) {
  (data[kind] as Map<Guid, Row<K>>).set(e.guid, e);
  kv.put(kind, e.guid, e);
}
function patch<K extends EntityKind>(kind: K, guid: Guid, p: Partial<Row<K>>) {
  const cur = data[kind].get(guid);
  if (!cur) return;
  put(kind, { ...cur, ...p } as Row<K>);
}
function del(kind: EntityKind, guid: Guid) {
  data[kind].delete(guid);
  kv.del(kind, guid);
}
function addExpunge(kind: EntityKind, guid: Guid) {
  const id = `${kind}:${guid}`;
  expunges.set(id, { kind, guid });
  kv.put('expunge', id, { kind, guid });
}
export function setMeta(key: string, value: unknown) {
  meta.set(key, value);
  kv.put('meta', key, value);
}
export function setSetting(key: string, value: unknown) {
  if (value === undefined || value === null) {
    settings.delete(key);
    kv.del('setting', key);
  } else {
    settings.set(key, value);
    kv.put('setting', key, value);
  }
  changed(false);
}

const now = () => Date.now();

// ── 노트북 ──────────────────────────────────────────
export function ensureDefaultNotebook(): Notebook {
  const nbs = all('notebook');
  const def = nbs.find((n) => n.isDefault) ?? nbs[0];
  if (def) {
    if (!def.isDefault) {
      patch('notebook', def.guid, { isDefault: true, dirty: true });
      changed();
    }
    return def;
  }
  const nb: Notebook = { guid: newGuid(), name: '내 노트북', stack: null, isDefault: true, created: now(), updated: now(), usn: 0, dirty: true };
  put('notebook', nb);
  changed();
  return nb;
}

export function createNotebook(name: string): Notebook {
  const n = validateName(name, '노트북');
  assertUniqueName(n, all('notebook'), undefined, '노트북 이름');
  const nb: Notebook = { guid: newGuid(), name: n, stack: null, isDefault: false, created: now(), updated: now(), usn: 0, dirty: true };
  put('notebook', nb);
  changed();
  return nb;
}

export function renameNotebook(guid: Guid, name: string) {
  const n = validateName(name, '노트북');
  assertUniqueName(n, all('notebook'), guid, '노트북 이름');
  patch('notebook', guid, { name: n, updated: now(), dirty: true });
  changed();
}

export function setNotebookStack(guid: Guid, stack: string | null) {
  patch('notebook', guid, { stack: stack?.trim() ? validateName(stack, '스택') : null, updated: now(), dirty: true });
  changed();
}

export function setDefaultNotebook(guid: Guid) {
  kv.batch(() => {
    for (const nb of all('notebook')) if (nb.isDefault !== (nb.guid === guid)) patch('notebook', nb.guid, { isDefault: nb.guid === guid, dirty: true });
  });
  changed();
}

/** 노트북 삭제: 안의 노트는 기본 노트북으로 옮겨 휴지통에. 기본 노트북은 지울 수 없다. */
export function deleteNotebook(guid: Guid) {
  const nb = get('notebook', guid);
  if (!nb) return;
  if (nb.isDefault) throw new ValidationError('기본 노트북은 삭제할 수 없습니다. 다른 노트북을 기본으로 지정한 뒤 삭제하세요.');
  const def = ensureDefaultNotebook();
  kv.batch(() => {
    for (const n of all('note').filter((x) => x.notebookGuid === guid)) {
      patch('note', n.guid, { notebookGuid: def.guid, active: false, deleted: n.deleted ?? now(), dirty: true });
    }
    del('notebook', guid);
    if (nb.usn > 0) addExpunge('notebook', guid);
  });
  changed();
}

// ── 노트 ────────────────────────────────────────────
export function createNote(notebookGuid?: Guid, init: Partial<Note> = {}): Note {
  const nbGuid = notebookGuid && get('notebook', notebookGuid) ? notebookGuid : ensureDefaultNotebook().guid;
  const content = init.content ?? EMPTY_DOC;
  const note: Note = {
    guid: newGuid(), notebookGuid: nbGuid, title: '', content, ...summarize(content),
    created: now(), updated: now(), deleted: null, active: true, tagGuids: [], attributes: { source: 'mobile.note' }, usn: 0, dirty: true,
    ...init,
  };
  put('note', note);
  changed();
  return note;
}

export function updateNoteContent(guid: Guid, content: unknown) {
  const s = summarize(content);
  if (s.contentLength > LIMITS.NOTE_CONTENT_MAX) throw new ValidationError('노트가 너무 깁니다.');
  // 일기: 본문에서 지운 사진의 촬영 정보는 같이 지운다 (웹 repo와 같은 규칙)
  const old = get('note', guid)?.diary;
  const diary = old ? pruneDiaryPhotos(old, content) : null;
  patch('note', guid, { content, ...s, ...(diary ? { diary } : {}), updated: now(), dirty: true });
  changed();
}

// ── 일기 (웹 db/diary.ts와 같은 규칙) ─────────────────
export function ensureDiaryNotebook(): Notebook {
  return all('notebook').find((n) => n.name === DIARY_NOTEBOOK) ?? createNotebook(DIARY_NOTEBOOK);
}

export function createDiary(init: Partial<DiaryInfo> = {}): Note {
  const nb = ensureDiaryNotebook();
  return createNote(nb.guid, { diary: { occurredAt: now(), ...init }, attributes: { source: 'diary' } });
}

/** 일기 칸 고치기 (넘긴 칸만 바뀐다. undefined는 지움) */
export function updateDiary(guid: Guid, p: Partial<DiaryInfo>) {
  const n = get('note', guid);
  if (!n?.diary) return;
  const next: DiaryInfo = { ...n.diary, ...p };
  for (const k of Object.keys(next) as (keyof DiaryInfo)[]) if (next[k] === undefined) delete next[k];
  if (next.people) next.people = cleanPeople(next.people);
  const attributes = { ...n.attributes, placeName: next.placeName || undefined, subjectDate: next.occurredAt };
  patch('note', guid, { diary: next, attributes, updated: now(), dirty: true });
  changed();
}

export function updateNoteTitle(guid: Guid, title: string) {
  const t = normalizeNoteTitle(title);
  if (get('note', guid)?.title === t) return;
  patch('note', guid, { title: t, updated: now(), dirty: true });
  changed();
}

export function moveNote(guid: Guid, notebookGuid: Guid) {
  patch('note', guid, { notebookGuid, updated: now(), dirty: true });
  changed();
}

export function duplicateNote(guid: Guid): Note | undefined {
  const n = get('note', guid);
  if (!n) return;
  return createNote(n.notebookGuid, copyOfNote(n));
}

/** 노트를 목록 맨 위에 고정·풀기 (웹 repo.setNotePinned과 같은 규칙 — 수정 날짜는 그대로) */
export function setNotePinned(guid: Guid, on: boolean) {
  const n = get('note', guid);
  if (!n) return;
  const a = { ...n.attributes };
  if (on) a.pinned = now();
  else delete a.pinned;
  patch('note', guid, { attributes: a, dirty: true });
  changed();
}

/** 노트를 내 템플릿으로 저장 (웹 repo.saveNoteAsTemplate) */
export function saveNoteAsTemplate(guid: Guid, name?: string): NoteTemplate | undefined {
  const n = get('note', guid);
  if (!n) return;
  const tpl = templateFromNote(n, newGuid(), validateName(name || n.title || '이름 없는 템플릿', '템플릿'), now());
  put('template', tpl);
  changed();
  return tpl;
}

export function trashNote(guid: Guid) {
  patch('note', guid, { active: false, deleted: now(), dirty: true });
  changed();
}

export function restoreNote(guid: Guid) {
  const n = get('note', guid);
  if (!n) return;
  patch('note', guid, { active: true, deleted: null, notebookGuid: get('notebook', n.notebookGuid) ? n.notebookGuid : ensureDefaultNotebook().guid, dirty: true });
  changed();
}

/** 영구 삭제: 휴지통에 있는 노트만 */
export function expungeNote(guid: Guid) {
  const n = get('note', guid);
  if (!n || n.active) return;
  kv.batch(() => expungeNoteInner(n));
  changed();
}
/** 노트를 지우면 그 노트의 작업도 지우고, 연결된 일정은 연결만 끊는다 (웹 repo.expungeNote와 같음) */
function expungeNoteInner(n: Note) {
  del('note', n.guid);
  if (n.usn > 0) addExpunge('note', n.guid);
  for (const t of all('task').filter((x) => x.noteGuid === n.guid)) {
    del('task', t.guid);
    if (t.usn > 0) addExpunge('task', t.guid);
  }
  for (const e of all('event').filter((x) => x.noteGuid === n.guid)) patch('event', e.guid, { noteGuid: null, updated: now(), dirty: true });
}

/** 새로 만들고 비워 둔 노트(아직 서버에 없음)는 조용히 지운다 */
export function discardIfEmpty(guid: Guid) {
  const n = get('note', guid);
  if (!n || n.usn > 0 || n.title.trim() || n.contentText.trim() || (n.resources?.length ?? 0) > 0) return;
  const d = n.diary;
  if (d && (d.placeName || d.people?.length || d.mood || d.lat != null)) return; // 일기 칸만 채운 일기도 남긴다
  del('note', guid);
  changed(false);
}

export function emptyTrash() {
  kv.batch(() => {
    for (const n of trashedNotes()) expungeNoteInner(n);
  });
  changed();
}

// ── 태그 ────────────────────────────────────────────
export function createTag(name: string, parentGuid: Guid | null = null): Tag {
  const n = validateTagName(name);
  assertUniqueName(n, all('tag'), undefined, '태그');
  const tag: Tag = { guid: newGuid(), name: n, parentGuid, usn: 0, dirty: true };
  put('tag', tag);
  changed();
  return tag;
}

export function renameTag(guid: Guid, name: string) {
  const n = validateTagName(name);
  assertUniqueName(n, all('tag'), guid, '태그');
  patch('tag', guid, { name: n, dirty: true });
  changed();
}

export function setTagColor(guid: Guid, color: TagColor | null) {
  if (color != null && !isTagColor(color)) throw new Error('없는 색입니다.');
  patch('tag', guid, { color, dirty: true });
  changed();
}

/** 태그 삭제: 노트에서 떼고, 하위 태그는 한 단계 위로 올린다. */
export function deleteTag(guid: Guid) {
  const tag = get('tag', guid);
  if (!tag) return;
  kv.batch(() => {
    for (const n of all('note').filter((x) => x.tagGuids.includes(guid))) patch('note', n.guid, { tagGuids: n.tagGuids.filter((t) => t !== guid), dirty: true });
    for (const c of all('tag').filter((t) => t.parentGuid === guid)) patch('tag', c.guid, { parentGuid: tag.parentGuid, dirty: true });
    del('tag', guid);
    if (tag.usn > 0) addExpunge('tag', guid);
  });
  changed();
}

/** 이름으로 태그를 붙인다(없으면 만든다). */
export function addTagToNote(noteGuid: Guid, tagName: string) {
  const n = validateTagName(tagName);
  const tag = all('tag').find((t) => t.name.toLocaleLowerCase() === n.toLocaleLowerCase()) ?? createTag(n);
  const note = get('note', noteGuid);
  if (!note || note.tagGuids.includes(tag.guid)) return;
  if (note.tagGuids.length >= LIMITS.NOTE_TAGS_MAX) throw new ValidationError(`노트당 태그는 ${LIMITS.NOTE_TAGS_MAX}개까지입니다.`);
  patch('note', noteGuid, { tagGuids: [...note.tagGuids, tag.guid], dirty: true });
  changed();
}

export function removeTagFromNote(noteGuid: Guid, tagGuid: Guid) {
  const note = get('note', noteGuid);
  if (!note) return;
  patch('note', noteGuid, { tagGuids: note.tagGuids.filter((t) => t !== tagGuid), dirty: true });
  changed();
}

// ── 작업·일정·노트 리마인더 (웹 repo.ts와 같은 규칙, @core/tasks) ──
export function createTask(init: Partial<Task> = {}): Task {
  const t = makeTask(init, now());
  put('task', t);
  changed();
  return t;
}
export function updateTask(guid: Guid, p: Partial<Task>) {
  const cur = get('task', guid);
  if (!cur) return;
  put('task', normalizeTask({ ...cur, ...stripSync(p), updated: now(), dirty: true }));
  changed();
}
export function setTaskDone(guid: Guid, done: boolean) {
  const cur = get('task', guid);
  if (!cur) return;
  patch('task', guid, { ...completionPatch(cur, done, now()), dirty: true });
  changed();
}
export function deleteTask(guid: Guid) {
  const t = get('task', guid);
  if (!t) return;
  del('task', guid);
  if (t.usn > 0) addExpunge('task', guid);
  changed();
}
export function createEvent(init: Partial<CalEvent> & { start: number }): CalEvent {
  const e = makeEvent(init, now());
  put('event', e);
  changed();
  return e;
}
export function updateEvent(guid: Guid, p: Partial<CalEvent>) {
  const cur = get('event', guid);
  if (!cur) return;
  put('event', normalizeEvent({ ...cur, ...stripSync(p), updated: now(), dirty: true }));
  changed();
}
export function deleteEvent(guid: Guid) {
  const e = get('event', guid);
  if (!e) return;
  del('event', guid);
  if (e.usn > 0) addExpunge('event', guid);
  changed();
}
export function setNoteReminder(guid: Guid, time: number | null) {
  const n = get('note', guid);
  if (!n) return;
  const { reminderDoneTime: _d, reminderTime: _t, ...rest } = n.attributes;
  patch('note', guid, { attributes: { ...rest, reminderOrder: n.attributes.reminderOrder ?? now(), ...(time != null ? { reminderTime: time } : {}) }, updated: now(), dirty: true });
  changed();
}
export function setNoteReminderDone(guid: Guid, done: boolean) {
  const n = get('note', guid);
  if (!n || n.attributes.reminderOrder == null) return;
  const { reminderDoneTime: _d, ...rest } = n.attributes;
  patch('note', guid, { attributes: done ? { ...rest, reminderDoneTime: now() } : rest, updated: now(), dirty: true });
  changed();
}
export function clearNoteReminder(guid: Guid) {
  const n = get('note', guid);
  if (!n) return;
  const { reminderOrder: _o, reminderTime: _t, reminderDoneTime: _d, ...rest } = n.attributes;
  patch('note', guid, { attributes: rest, updated: now(), dirty: true });
  changed();
}

// ── 저장된 검색·바로가기 ─────────────────────────────
export function saveSearch(name: string, query: string): SavedSearch {
  const n = validateName(name, '저장된 검색');
  assertUniqueName(n, all('search'), undefined, '검색 이름');
  if (all('search').length >= LIMITS.USER_SAVED_SEARCHES_MAX) throw new ValidationError('저장된 검색은 100개까지입니다.');
  const s: SavedSearch = { guid: newGuid(), name: n, query: query.slice(0, LIMITS.SEARCH_QUERY_MAX), usn: 0, dirty: true };
  put('search', s);
  // 저장한 검색은 바로가기에 둔다 (Evernote 'Save search', 웹 saveSearchToShortcuts와 같음)
  const sc = getShortcuts();
  if (sc.length < LIMITS.SHORTCUTS_MAX) setMeta('shortcuts', [...sc, { kind: 'search', id: s.guid }]);
  changed();
  return s;
}

/** 노트 합치기 (웹 repo.mergeNotes와 같음): 첫 노트에 차례로 붙이고 나머지는 휴지통, 작업은 첫 노트로 */
export function mergeNotes(guids: Guid[], opts: MergeOptions = {}): Note | undefined {
  const notes = guids.map((g) => get('note', g)).filter((n): n is Note => !!n && n.active);
  if (notes.length < 2) return notes[0];
  const { content, tagGuids } = mergedContent(notes, opts);
  const sum = summarize(content);
  if (sum.contentLength > LIMITS.NOTE_CONTENT_MAX) throw new ValidationError('합친 노트가 너무 깁니다.');
  const first = notes[0];
  if (opts.keepOriginals) return createNote(first.notebookGuid, { title: first.title, content, tagGuids, attributes: { ...first.attributes, pinned: undefined } });
  kv.batch(() => {
    patch('note', first.guid, { content, ...sum, tagGuids, updated: now(), dirty: true });
    for (const n of notes.slice(1)) {
      for (const t of all('task').filter((x) => x.noteGuid === n.guid)) patch('task', t.guid, { noteGuid: first.guid, updated: now(), dirty: true });
      patch('note', n.guid, { active: false, deleted: now(), dirty: true });
    }
  });
  changed();
  return get('note', first.guid);
}

export function deleteSearch(guid: Guid) {
  const s = get('search', guid);
  del('search', guid);
  if (s && s.usn > 0) addExpunge('search', guid);
  changed();
}

export const getShortcuts = () => getMeta<Shortcut[]>('shortcuts') ?? [];
export function toggleShortcut(sc: Shortcut) {
  const list = getShortcuts();
  const has = list.some((s) => s.kind === sc.kind && s.id === sc.id);
  if (!has && list.length >= LIMITS.SHORTCUTS_MAX) throw new ValidationError('바로가기는 250개까지입니다.');
  setMeta('shortcuts', has ? list.filter((s) => !(s.kind === sc.kind && s.id === sc.id)) : [...list, sc]);
  changed(false);
}
export const isShortcut = (kind: Shortcut['kind'], id: string) => getShortcuts().some((s) => s.kind === kind && s.id === id);

/** 없는 노트북을 가리키는 노트를 기본 노트북으로 (웹 repo.rescueOrphans와 같음) */
function rescueOrphans() {
  const def = all('notebook').find((n) => n.isDefault);
  if (!def) return;
  const lost = all('note').filter((n) => !get('notebook', n.notebookGuid));
  if (!lost.length) return;
  kv.batch(() => {
    for (const n of lost) patch('note', n.guid, { notebookGuid: def.guid, dirty: true });
  });
  changed();
}

/** 기본 노트북이 둘 이상이면 하나로 (웹 repo.reconcileDefaults와 같음) */
export function reconcileDefaults() {
  const defs = all('notebook').filter((n) => n.isDefault);
  if (defs.length <= 1) return;
  defs.sort((a, b) => (a.usn || Infinity) - (b.usn || Infinity) || a.created - b.created);
  const keep = defs[0];
  kv.batch(() => {
    for (const d of defs.slice(1)) {
      const inside = all('note').filter((n) => n.notebookGuid === d.guid);
      if (d.name.toLocaleLowerCase() === keep.name.toLocaleLowerCase() || (!inside.length && d.usn === 0)) {
        for (const n of inside) patch('note', n.guid, { notebookGuid: keep.guid, dirty: true });
        del('notebook', d.guid);
        if (d.usn > 0) addExpunge('notebook', d.guid);
      } else {
        patch('notebook', d.guid, { isDefault: false, dirty: true });
      }
    }
  });
  changed();
}

// ── 첨부 파일 ───────────────────────────────────────
/** 파일을 이 기기에 저장하고 해시를 돌려준다 */
export function storeFile(bytes: Uint8Array, mime: string, uploaded: 0 | 1 = 0): string {
  const hash = md5Bytes(bytes);
  if (!blobs.has(hash)) blobs.write(hash, bytes);
  const cur = files.get(hash);
  const row: FileMeta = cur ? { ...cur, uploaded: (cur.uploaded || uploaded) as 0 | 1 } : { hash, mime, size: bytes.byteLength, uploaded, created: now() };
  files.set(hash, row);
  kv.put('file', hash, row);
  return hash;
}

export function markFileUploaded(hash: string) {
  const cur = files.get(hash);
  if (!cur) return;
  files.set(hash, { ...cur, uploaded: 1 });
  kv.put('file', hash, { ...cur, uploaded: 1 });
}

export function referencedHashes(): Set<string> {
  const out = new Set<string>();
  for (const n of all('note')) for (const r of n.resources ?? collectResources(n.content)) out.add(r.hash);
  for (const t of all('template')) for (const r of collectResources(t.content)) out.add(r.hash);
  return out;
}

/** 노트에 들어 있지만 아직 서버에 없는 파일 */
export function pendingFiles(): FileMeta[] {
  const refs = referencedHashes();
  return [...files.values()].filter((f) => !f.uploaded && refs.has(f.hash));
}

/** 어느 노트에도 없는 한 시간 지난 파일을 지운다 */
export function gcFiles(graceMs = 3_600_000) {
  const refs = referencedHashes();
  const cutoff = now() - graceMs;
  for (const f of [...files.values()]) {
    if (f.created < cutoff && !refs.has(f.hash)) {
      blobs.remove(f.hash);
      files.delete(f.hash);
      kv.del('file', f.hash);
    }
  }
}

// ── 템플릿·데일리 노트 (웹 repo와 같은 규칙, src/core/templates) ──
function templateSource(id: string): { title: string; content: unknown } | undefined {
  if (id === 'blank') return { title: '', content: EMPTY_DOC };
  return isBuiltin(id) ? builtinById(id) : get('template', id);
}
export function createNoteFromTemplate(id: string, notebookGuid?: Guid): Note {
  const src = templateSource(id);
  if (!src) throw new ValidationError('템플릿을 찾을 수 없습니다.');
  const { title, content } = instantiate(src);
  return createNote(notebookGuid, { title: normalizeNoteTitle(title), content });
}
export const getPref = <T>(key: PrefKey) => get('pref', PREF_GUIDS[key])?.value as T | undefined;
export function setPref(key: PrefKey, value: unknown) {
  const cur = get('pref', PREF_GUIDS[key]);
  put('pref', cur ? { ...cur, value, updated: now(), dirty: true } : makePref(key, value, now()));
  changed();
}
/** 오늘(또는 그날) 데일리 노트: 있으면 그것, 없으면 설정의 템플릿·노트북으로 만든다 */
export function openDailyNote(at = new Date()): { note: Note; created: boolean } {
  const day = dayStart(at);
  const found = findDaily(activeNotes().filter((n) => n.attributes.source === DAILY_SOURCE), day);
  if (found) return { note: found, created: false };
  const cfg = dailySettings(get('pref', PREF_GUIDS.daily));
  const src = templateSource(cfg.templateId) ?? builtinById('builtin:daily')!;
  const when = new Date(day);
  when.setHours(new Date().getHours(), new Date().getMinutes());
  const { title, content } = instantiate(src, when);
  const nb = cfg.notebookGuid && get('notebook', cfg.notebookGuid) ? cfg.notebookGuid : undefined;
  return { note: createNote(nb, { title: normalizeNoteTitle(title), content, attributes: { source: DAILY_SOURCE, subjectDate: day } }), created: true };
}

// ── 동기화 ──────────────────────────────────────────
export function pendingChanges(): number {
  let n = expunges.size + pendingFiles().length;
  for (const k of KINDS) for (const e of data[k].values()) if (e.dirty) n++;
  return n;
}

/** fn이 쓰는 동안 화면 알림을 모아 끝에 한 번만 보낸다. 노트마다 온 화면을 다시 그리면 많이 받을 때 휴대폰이 멈춘 듯 느려진다 */
export async function batchWrites(fn: () => Promise<void>): Promise<void> {
  if (held) return fn();
  held = { any: false, write: false };
  try {
    await fn();
  } finally {
    const h = held;
    held = null;
    if (h.write) changed();
    else if (h.any) changedSoon();
  }
}

/** 동기화가 쓴 뒤: 묶음 안이면 묶음 끝에, 아니면 모아서 알린다 */
const syncWrote = () => (held ? changed(false) : changedSoon());

export const syncStore: SyncStore = {
  async afterReceive() {
    reconcileDefaults();
    rescueOrphans();
  },
  batch: batchWrites,
  getLastUsn: async () => getMeta<number>('lastUsn') ?? 0,
  getLastSyncTime: async () => getMeta<number>('lastSync') ?? 0,
  getKindsVersion: async () => getMeta<number>('kindsVersion') ?? 1,
  async setKindsVersion(v) {
    setMeta('kindsVersion', v);
  },
  async setSyncMark(usn, time) {
    setMeta('lastUsn', usn);
    setMeta('lastSync', time);
    syncWrote();
  },
  get: async (kind, guid) => get(kind, guid),
  async dirty() {
    const out: { kind: EntityKind; entity: AnyEntity }[] = [];
    for (const k of KINDS) for (const e of data[k].values()) if (e.dirty) out.push({ kind: k, entity: e });
    return out;
  },
  async putClean(kind, entity) {
    // 칸이 빠진 노트(API·외부 도구로 만든 것)가 오면 휴대폰 화면 전체가 하얗게 멈췄다 — 웹과 같은 기본값을 채운다
    const e = kind === 'note' ? withNoteDefaults(entity as Note) : entity;
    put(kind, { ...e, dirty: false } as never);
    syncWrote();
  },
  async markUploaded(kind, sent, usn) {
    const cur = get(kind, sent.guid);
    if (!cur) return; // 올리는 사이 지워졌으면 다시 만들지 않는다
    if (!sameContent(cur, sent)) patch(kind, sent.guid, { usn } as never);
    else put(kind, { ...sent, usn, dirty: false } as never);
    syncWrote();
  },
  async addLocal(kind, entity) {
    put(kind, { ...entity, dirty: true } as never);
    syncWrote();
  },
  async remove(kind, guid) {
    del(kind, guid);
    syncWrote();
  },
  async recheckFiles(note) {
    for (const { hash } of note.resources ?? collectResources(note.content)) {
      const cur = files.get(hash);
      if (!cur?.uploaded) continue;
      files.set(hash, { ...cur, uploaded: 0 });
      kv.put('file', hash, { ...cur, uploaded: 0 });
    }
  },
  pendingExpunges: async () => [...expunges.values()],
  async clearExpunge(kind, guid) {
    expunges.delete(`${kind}:${guid}`);
    kv.del('expunge', `${kind}:${guid}`);
  },
};

/**
 * 로그인한 계정과 로컬 사본을 맞춘다 (웹 claimLocalData와 같음).
 * 처음 로그인: 로그인 전에 쓴 노트를 이 계정으로 올린다. 다른 계정의 사본이면 지우고 새로 받는다.
 */
export function claimLocalData(userId: string) {
  const owner = getMeta<string>('owner');
  if (owner === userId) return;
  if (owner) clearLocalData();
  setMeta('owner', userId);
}

/** 로그아웃: 이 기기의 사본을 지운다 (서버에는 남고, 설정은 남긴다) */
export function clearLocalData() {
  for (const k of KINDS) data[k].clear();
  meta.clear();
  expunges.clear();
  files.clear();
  kv.clear(['setting']);
  blobs.clear();
  changed(false);
}
