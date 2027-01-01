/** 로컬 저장소 조작. 모든 쓰기는 dirty=true로 표시해 다음 동기화에서 올라간다. */
import type { Table } from 'dexie';
import { db as defaultDb, tableOf, type NoteDB } from './db';
import { withNoteDefaults } from '../core/noteDefaults';
import { copyOfNote, pruneDiaryPhotos } from '../core/diary';
import type { CalEvent, Guid, Note, Notebook, NoteTemplate, Pref, SavedSearch, Shortcut, Tag, Task } from '../core/types';
import { DAILY_SOURCE, builtinById, dailySettings, dayStart, findDaily, instantiate, isBuiltin, makePref, templateFromNote, type DailySettings, type PrefKey, PREF_GUIDS } from '../core/templates';
import { completionPatch, dateLabel, makeEvent, makeTask, normalizeEvent, normalizeTask, stripSync, timeLabel } from '../core/tasks';
import { newGuid } from '../core/id';
import { mergedContent, type MergeOptions } from '../core/merge';
import { EMPTY_DOC, summarize } from '../core/content';
import { assertUniqueName, normalizeNoteTitle, validateName, validateTagName, ValidationError } from '../core/validate';
import { LIMITS } from '../core/limits';
import { sameContent, type AnyEntity, type SyncStore } from '../core/sync';
import { gcLocalFiles, pendingFileCount } from './files';
import { collectResources } from '../core/files';
import { isTagColor, type TagColor } from '../core/tagColors';

export function createRepo(db: NoteDB = defaultDb) {
  const now = () => Date.now();

  /** 트랜잭션으로 감싸 동시에 불려도 기본 노트북이 하나만 생긴다. */
  function ensureDefaultNotebook(): Promise<Notebook> {
    return db.transaction('rw', db.notebooks, ensureDefaultNotebookTx);
  }
  async function ensureDefaultNotebookTx(): Promise<Notebook> {
    const all = await db.notebooks.toArray();
    const def = all.find((n) => n.isDefault) ?? all[0];
    if (def) {
      if (!def.isDefault) await db.notebooks.update(def.guid, { isDefault: true, dirty: true });
      return def;
    }
    const nb: Notebook = { guid: newGuid(), name: '내 노트북', stack: null, isDefault: true, created: now(), updated: now(), usn: 0, dirty: true };
    await db.notebooks.add(nb);
    return nb;
  }

  async function createNotebook(name: string, stack: string | null = null): Promise<Notebook> {
    const n = validateName(name, '노트북');
    assertUniqueName(n, await db.notebooks.toArray(), undefined, '노트북 이름');
    const nb: Notebook = { guid: newGuid(), name: n, stack: stack ? validateName(stack, '스택') : null, isDefault: false, created: now(), updated: now(), usn: 0, dirty: true };
    await db.notebooks.add(nb);
    return nb;
  }

  async function renameNotebook(guid: Guid, name: string) {
    const n = validateName(name, '노트북');
    assertUniqueName(n, await db.notebooks.toArray(), guid, '노트북 이름');
    await db.notebooks.update(guid, { name: n, updated: now(), dirty: true });
  }

  async function setNotebookStack(guid: Guid, stack: string | null) {
    await db.notebooks.update(guid, { stack: stack?.trim() ? validateName(stack, '스택') : null, updated: now(), dirty: true });
  }

  async function setDefaultNotebook(guid: Guid) {
    await db.transaction('rw', db.notebooks, async () => {
      for (const nb of await db.notebooks.toArray()) {
        if (nb.isDefault !== (nb.guid === guid)) await db.notebooks.update(nb.guid, { isDefault: nb.guid === guid, dirty: true });
      }
    });
  }

  /** 노트북 삭제: 안의 노트는 휴지통으로. 기본 노트북은 지울 수 없다. */
  async function deleteNotebook(guid: Guid) {
    const nb = await db.notebooks.get(guid);
    if (!nb) return;
    if (nb.isDefault) throw new ValidationError('기본 노트북은 삭제할 수 없습니다. 다른 노트북을 기본으로 지정한 뒤 삭제하세요.');
    const def = await ensureDefaultNotebook();
    await db.transaction('rw', db.notes, db.notebooks, db.expunges, async () => {
      const notes = await db.notes.where('notebookGuid').equals(guid).toArray();
      for (const n of notes) {
        // 휴지통 노트도 노트북이 필요하므로 기본 노트북으로 옮긴 뒤 휴지통에 둔다.
        await db.notes.update(n.guid, { notebookGuid: def.guid, active: false, deleted: n.deleted ?? now(), dirty: true });
      }
      await db.notebooks.delete(guid);
      if (nb.usn > 0) await db.expunges.put({ id: `notebook:${guid}`, kind: 'notebook', guid });
    });
  }

  async function createNote(notebookGuid?: Guid, init: Partial<Note> = {}): Promise<Note> {
    const nbGuid = notebookGuid ?? (await ensureDefaultNotebook()).guid;
    const content = init.content ?? EMPTY_DOC;
    const note: Note = {
      guid: newGuid(), notebookGuid: nbGuid, title: '', content, ...summarize(content),
      created: now(), updated: now(), deleted: null, active: true, tagGuids: [], attributes: {}, usn: 0, dirty: true,
      ...init,
    };
    await db.notes.add(note);
    return note;
  }

  async function updateNoteContent(guid: Guid, content: unknown) {
    const s = summarize(content);
    if (s.contentLength > LIMITS.NOTE_CONTENT_MAX) throw new ValidationError('노트가 너무 깁니다.');
    // 일기: 본문에서 지운 사진의 촬영 정보(시각·좌표)는 같이 지운다 (공유·동기화에 남지 않게)
    await db.transaction('rw', db.notes, async () => {
      const old = await db.notes.get(guid);
      const diary = old?.diary ? pruneDiaryPhotos(old.diary, content) : null;
      await db.notes.update(guid, { content, ...s, ...(diary ? { diary } : {}), updated: now(), dirty: true });
    });
  }

  async function updateNoteTitle(guid: Guid, title: string) {
    await db.notes.update(guid, { title: normalizeNoteTitle(title), updated: now(), dirty: true });
  }

  async function moveNote(guid: Guid, notebookGuid: Guid) {
    await db.notes.update(guid, { notebookGuid, updated: now(), dirty: true });
  }

  async function duplicateNote(guid: Guid): Promise<Note | undefined> {
    const n = await db.notes.get(guid);
    if (!n) return;
    return createNote(n.notebookGuid, copyOfNote(n));
  }

  async function trashNote(guid: Guid) {
    await db.notes.update(guid, { active: false, deleted: now(), dirty: true });
  }

  async function restoreNote(guid: Guid) {
    const n = await db.notes.get(guid);
    if (!n) return;
    const nbExists = await db.notebooks.get(n.notebookGuid);
    await db.notes.update(guid, { active: true, deleted: null, notebookGuid: nbExists ? n.notebookGuid : (await ensureDefaultNotebook()).guid, dirty: true });
  }

  /** 영구 삭제: 휴지통에 있는 노트만 */
  const expungeNote = (guid: Guid) => expungeTrashed(() => db.notes.where('guid').equals(guid).toArray());

  /** 휴지통에 노트가 많아도 한 번에 지운다. 하나씩 지우면 그때마다 첨부 정리와 화면이 노트 전체를 다시 읽는다 */
  const emptyTrash = () => expungeTrashed(() => db.notes.filter((n) => !n.active).toArray());

  async function expungeTrashed(find: () => Promise<Note[]>) {
    const done = await db.transaction('rw', [db.notes, db.expunges, db.tasks, db.events], async () => {
      const trashed = (await find()).filter((n) => !n.active);
      if (!trashed.length) return false;
      const guids = trashed.map((n) => n.guid);
      // 노트의 작업은 함께 지우고, 연결된 일정은 연결만 끊는다
      const tasks = await db.tasks.where('noteGuid').anyOf(guids).toArray();
      await db.notes.bulkDelete(guids);
      await db.tasks.bulkDelete(tasks.map((t) => t.guid));
      await db.expunges.bulkPut([
        ...trashed.filter((n) => n.usn > 0).map((n) => ({ id: `note:${n.guid}`, kind: 'note' as const, guid: n.guid })),
        ...tasks.filter((t) => t.usn > 0).map((t) => ({ id: `task:${t.guid}`, kind: 'task' as const, guid: t.guid })),
      ]);
      for (const e of await db.events.where('noteGuid').anyOf(guids).toArray()) await db.events.update(e.guid, { noteGuid: null, updated: now(), dirty: true });
      return true;
    });
    if (done) await gcLocalFiles(db).catch(() => 0);
  }

  async function createTag(name: string, parentGuid: Guid | null = null): Promise<Tag> {
    const n = validateTagName(name);
    assertUniqueName(n, await db.tags.toArray(), undefined, '태그');
    const tag: Tag = { guid: newGuid(), name: n, parentGuid, usn: 0, dirty: true };
    await db.tags.add(tag);
    return tag;
  }

  async function renameTag(guid: Guid, name: string) {
    const n = validateTagName(name);
    assertUniqueName(n, await db.tags.toArray(), guid, '태그');
    await db.tags.update(guid, { name: n, dirty: true });
  }

  async function setTagColor(guid: Guid, color: TagColor | null) {
    if (color != null && !isTagColor(color)) throw new ValidationError('없는 색입니다.');
    await db.tags.update(guid, { color, dirty: true });
  }

  async function setTagParent(guid: Guid, parentGuid: Guid | null) {
    // 순환 방지
    let p = parentGuid;
    while (p) {
      if (p === guid) throw new ValidationError('태그를 자기 하위로 옮길 수 없습니다.');
      p = (await db.tags.get(p))?.parentGuid ?? null;
    }
    await db.tags.update(guid, { parentGuid, dirty: true });
  }

  /** 태그 삭제: 노트에서 떼고, 하위 태그는 한 단계 위로 올린다. */
  async function deleteTag(guid: Guid) {
    const tag = await db.tags.get(guid);
    if (!tag) return;
    await db.transaction('rw', db.tags, db.notes, db.expunges, async () => {
      for (const n of await db.notes.where('tagGuids').equals(guid).toArray()) {
        await db.notes.update(n.guid, { tagGuids: n.tagGuids.filter((t) => t !== guid), dirty: true });
      }
      for (const child of await db.tags.where('parentGuid').equals(guid).toArray()) {
        await db.tags.update(child.guid, { parentGuid: tag.parentGuid, dirty: true });
      }
      await db.tags.delete(guid);
      if (tag.usn > 0) await db.expunges.put({ id: `tag:${guid}`, kind: 'tag', guid });
    });
  }

  /** 이름으로 태그를 붙인다(없으면 만든다). */
  async function addTagToNote(noteGuid: Guid, tagName: string) {
    const n = validateTagName(tagName);
    const tags = await db.tags.toArray();
    const tag = tags.find((t) => t.name.toLocaleLowerCase() === n.toLocaleLowerCase()) ?? (await createTag(n));
    const note = await db.notes.get(noteGuid);
    if (!note || note.tagGuids.includes(tag.guid)) return;
    if (note.tagGuids.length >= LIMITS.NOTE_TAGS_MAX) throw new ValidationError(`노트당 태그는 ${LIMITS.NOTE_TAGS_MAX}개까지입니다.`);
    await db.notes.update(noteGuid, { tagGuids: [...note.tagGuids, tag.guid], dirty: true });
  }

  async function removeTagFromNote(noteGuid: Guid, tagGuid: Guid) {
    const note = await db.notes.get(noteGuid);
    if (!note) return;
    await db.notes.update(noteGuid, { tagGuids: note.tagGuids.filter((t) => t !== tagGuid), dirty: true });
  }

  async function saveSearch(name: string, query: string): Promise<SavedSearch> {
    const n = validateName(name, '저장된 검색');
    const all = await db.searches.toArray();
    assertUniqueName(n, all, undefined, '검색 이름');
    if (all.length >= LIMITS.USER_SAVED_SEARCHES_MAX) throw new ValidationError('저장된 검색은 100개까지입니다.');
    const s: SavedSearch = { guid: newGuid(), name: n, query: query.slice(0, LIMITS.SEARCH_QUERY_MAX), usn: 0, dirty: true };
    await db.searches.add(s);
    return s;
  }

  async function deleteSearch(guid: Guid) {
    const s = await db.searches.get(guid);
    await db.searches.delete(guid);
    if (s && s.usn > 0) await db.expunges.put({ id: `search:${guid}`, kind: 'search', guid });
  }

  /** 검색 저장 = 바로가기에 넣기 (Evernote 'Save search'는 저장한 검색을 바로가기에 둔다) */
  async function saveSearchToShortcuts(name: string, query: string): Promise<SavedSearch> {
    const s = await saveSearch(name, query);
    const list = await getShortcuts();
    if (list.length < LIMITS.SHORTCUTS_MAX) await db.meta.put({ key: 'shortcuts', value: [...list, { kind: 'search', id: s.guid }] });
    return s;
  }

  /**
   * 노트 합치기 (Evernote 'Merge notes'): 첫 노트에 나머지 본문을 차례로 붙인다.
   * 태그는 모두 모으고, 나머지 노트의 작업은 첫 노트로 옮긴다. keepOriginals가 아니면 나머지는 휴지통으로.
   * keepOriginals면 첫 노트도 그대로 두고 새 노트를 만든다.
   */
  async function mergeNotes(guids: Guid[], opts: MergeOptions = {}): Promise<Note | undefined> {
    const notes = (await db.notes.bulkGet(guids)).filter((n): n is Note => !!n && n.active);
    if (notes.length < 2) return notes[0];
    const { content, tagGuids } = mergedContent(notes, opts);
    const s = summarize(content);
    if (s.contentLength > LIMITS.NOTE_CONTENT_MAX) throw new ValidationError('합친 노트가 너무 깁니다.');
    const first = notes[0];
    if (opts.keepOriginals) {
      return createNote(first.notebookGuid, { title: first.title, content, tagGuids, attributes: { ...first.attributes, pinned: undefined } });
    }
    await db.transaction('rw', [db.notes, db.tasks], async () => {
      await db.notes.update(first.guid, { content, ...s, tagGuids, updated: now(), dirty: true });
      for (const n of notes.slice(1)) {
        for (const t of await db.tasks.where('noteGuid').equals(n.guid).toArray()) await db.tasks.update(t.guid, { noteGuid: first.guid, updated: now(), dirty: true });
        await db.notes.update(n.guid, { active: false, deleted: now(), dirty: true });
      }
    });
    return db.notes.get(first.guid);
  }

  async function getShortcuts(): Promise<Shortcut[]> {
    return ((await db.meta.get('shortcuts'))?.value as Shortcut[]) ?? [];
  }

  async function toggleShortcut(sc: Shortcut) {
    const list = await getShortcuts();
    const has = list.some((s) => s.kind === sc.kind && s.id === sc.id);
    if (!has && list.length >= LIMITS.SHORTCUTS_MAX) throw new ValidationError('바로가기는 250개까지입니다.');
    await db.meta.put({ key: 'shortcuts', value: has ? list.filter((s) => !(s.kind === sc.kind && s.id === sc.id)) : [...list, sc] });
  }

  /**
   * 기본 노트북이 둘 이상이면 하나로 정리한다. 로그인 전에 만든 '내 노트북'과 서버에서 받은 기본 노트북이
   * 겹칠 때 생긴다. 서버에 먼저 있던 것(USN이 작은 것)을 남기고, 이름이 같으면 노트를 옮긴 뒤 지운다.
   */
  /**
   * 없는 노트북을 가리키는 노트를 기본 노트북으로 옮긴다. 한 기기에서 노트북을 지우는 사이 다른 기기가 그 노트북의 노트를 올리면
   * 노트만 남아 노트북 화면 어디에도 안 보였다. 지우지 않고 보이게만 하고, 수정한 날짜는 그대로 둔다.
   */
  async function rescueOrphans() {
    await db.transaction('rw', db.notebooks, db.notes, async () => {
      const nbs = await db.notebooks.toArray();
      const def = nbs.find((n) => n.isDefault);
      if (!def) return;
      const have = new Set(nbs.map((n) => n.guid));
      const gone = ((await db.notes.orderBy('notebookGuid').uniqueKeys()) as Guid[]).filter((g) => !have.has(g));
      if (gone.length) await db.notes.where('notebookGuid').anyOf(gone).modify({ notebookGuid: def.guid, dirty: true });
    });
  }

  async function reconcileDefaults() {
    await db.transaction('rw', db.notebooks, db.notes, db.expunges, async () => {
      const defs = (await db.notebooks.toArray()).filter((n) => n.isDefault);
      if (defs.length <= 1) return;
      defs.sort((a, b) => (a.usn || Infinity) - (b.usn || Infinity) || a.created - b.created);
      const keep = defs[0];
      for (const d of defs.slice(1)) {
        const empty = (await db.notes.where('notebookGuid').equals(d.guid).count()) === 0;
        // 이름이 같거나, 아직 올리지 않은 빈 노트북(새 기기에서 자동으로 만든 것)이면 합친다.
        if (d.name.toLocaleLowerCase() === keep.name.toLocaleLowerCase() || (empty && d.usn === 0)) {
          for (const n of await db.notes.where('notebookGuid').equals(d.guid).toArray()) {
            await db.notes.update(n.guid, { notebookGuid: keep.guid, dirty: true });
          }
          await db.notebooks.delete(d.guid);
          if (d.usn > 0) await db.expunges.put({ id: `notebook:${d.guid}`, kind: 'notebook', guid: d.guid });
        } else {
          await db.notebooks.update(d.guid, { isDefault: false, dirty: true });
        }
      }
    });
  }

  // ── 작업 ──
  /** 환경설정 '작업 → 기본 알림': 마감이 처음 생겼는데 알림이 비어 있으면 기본 알림을 채운다 */
  async function defaultReminders(prevDue: number | null, t: Partial<Task>): Promise<Partial<Task>> {
    if (prevDue != null || t.due == null || (t.reminders && t.reminders.length)) return t;
    const st = (await db.prefs.get(PREF_GUIDS.settings))?.value as { tasks?: { autoReminders?: boolean; reminders?: number[] } } | undefined;
    const r = st?.tasks;
    return r?.autoReminders && Array.isArray(r.reminders) && r.reminders.length ? { ...t, reminders: r.reminders } : t;
  }
  async function createTask(init: Partial<Task> = {}): Promise<Task> {
    const t = makeTask(await defaultReminders(null, init), now());
    await db.tasks.add(t);
    return t;
  }
  async function updateTask(guid: Guid, patch: Partial<Task>) {
    const cur = await db.tasks.get(guid);
    if (!cur) return;
    const p = 'due' in patch && !('reminders' in patch && patch.reminders?.length) && !cur.reminders.length ? await defaultReminders(cur.due, { ...patch, reminders: [] }) : patch;
    const next = normalizeTask({ ...cur, ...stripSync(p), updated: now(), dirty: true });
    await db.tasks.put(next);
  }
  async function setTaskDone(guid: Guid, done: boolean) {
    const cur = await db.tasks.get(guid);
    if (!cur) return;
    await db.tasks.update(guid, { ...completionPatch(cur, done, now()), dirty: true });
  }
  async function deleteTask(guid: Guid) {
    const t = await db.tasks.get(guid);
    if (!t) return;
    await db.transaction('rw', db.tasks, db.expunges, async () => {
      await db.tasks.delete(guid);
      if (t.usn > 0) await db.expunges.put({ id: `task:${guid}`, kind: 'task', guid });
    });
  }

  // ── 일정 ──
  async function createEvent(init: Partial<CalEvent> & { start: number }): Promise<CalEvent> {
    const e = makeEvent(init, now());
    await db.events.add(e);
    return e;
  }
  async function updateEvent(guid: Guid, patch: Partial<CalEvent>) {
    const cur = await db.events.get(guid);
    if (!cur) return;
    await db.events.put(normalizeEvent({ ...cur, ...stripSync(patch), updated: now(), dirty: true }));
  }
  async function deleteEvent(guid: Guid) {
    const e = await db.events.get(guid);
    if (!e) return;
    await db.transaction('rw', db.events, db.expunges, async () => {
      await db.events.delete(guid);
      if (e.usn > 0) await db.expunges.put({ id: `event:${guid}`, kind: 'event', guid });
    });
  }
  /** 일정에 연결할 회의 노트를 만든다 (제목·날짜를 넣어서) */
  async function createNoteForEvent(guid: Guid): Promise<Note | undefined> {
    const e = await db.events.get(guid);
    if (!e) return;
    const when = e.allDay ? dateLabel(e.start) : `${dateLabel(e.start)} ${timeLabel(e.start)}`;
    const content = { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: `일정: ${when}${e.location ? ` · ${e.location}` : ''}` }] }, { type: 'paragraph' }] };
    const n = await createNote(undefined, { title: e.title || '회의 노트', content });
    await db.events.update(guid, { noteGuid: n.guid, updated: now(), dirty: true });
    return n;
  }

  // ── 노트 리마인더 (NoteAttributes) ──
  async function setNoteReminder(guid: Guid, time: number | null) {
    const n = await db.notes.get(guid);
    if (!n) return;
    const a = { ...n.attributes, reminderOrder: n.attributes.reminderOrder ?? now(), reminderTime: time ?? undefined, reminderDoneTime: undefined };
    if (time == null) delete a.reminderTime;
    delete a.reminderDoneTime;
    await db.notes.update(guid, { attributes: a, updated: now(), dirty: true });
  }
  async function setNoteReminderDone(guid: Guid, done: boolean) {
    const n = await db.notes.get(guid);
    if (!n || n.attributes.reminderOrder == null) return;
    const a = { ...n.attributes };
    if (done) a.reminderDoneTime = now();
    else delete a.reminderDoneTime;
    await db.notes.update(guid, { attributes: a, updated: now(), dirty: true });
  }
  /** 편집 보호 켜기·끄기 — 내용이 바뀐 게 아니므로 수정 날짜는 그대로 둔다 */
  async function setNoteProtected(guid: Guid, on: boolean) {
    const n = await db.notes.get(guid);
    if (!n) return;
    const a = { ...n.attributes };
    if (on) a.editProtected = true;
    else delete a.editProtected;
    await db.notes.update(guid, { attributes: a, dirty: true });
  }
  /** 노트 정보 창에서 고친 값 (제목·만든 날짜·작성자·원본 주소) */
  async function updateNoteInfo(guid: Guid, p: { title?: string; created?: number; author?: string; sourceURL?: string }) {
    const n = await db.notes.get(guid);
    if (!n) return;
    const a = { ...n.attributes };
    for (const k of ['author', 'sourceURL'] as const) {
      if (p[k] === undefined) continue;
      const v = p[k]!.trim();
      if (v) a[k] = v;
      else delete a[k];
    }
    const patch: Partial<Note> = { attributes: a, dirty: true, updated: now() };
    if (p.title !== undefined) patch.title = normalizeNoteTitle(p.title);
    if (p.created !== undefined && Number.isFinite(p.created) && p.created > 0) patch.created = p.created;
    await db.notes.update(guid, patch);
  }
  /** 노트를 목록 맨 위에 고정·풀기 — 수정 날짜는 그대로 */
  async function setNotePinned(guid: Guid, on: boolean) {
    const n = await db.notes.get(guid);
    if (!n) return;
    const a = { ...n.attributes };
    if (on) a.pinned = now();
    else delete a.pinned;
    await db.notes.update(guid, { attributes: a, dirty: true });
  }
  async function clearNoteReminder(guid: Guid) {
    const n = await db.notes.get(guid);
    if (!n) return;
    const { reminderOrder: _o, reminderTime: _t, reminderDoneTime: _d, ...rest } = n.attributes;
    await db.notes.update(guid, { attributes: rest, updated: now(), dirty: true });
  }

  // ── 템플릿 ──
  /** 기본 갤러리 id 또는 내 템플릿 guid → 제목·본문 틀 */
  async function templateSource(id: string): Promise<{ title: string; content: unknown } | undefined> {
    if (id === 'blank') return { title: '', content: EMPTY_DOC };
    if (isBuiltin(id)) return builtinById(id);
    return db.templates.get(id);
  }
  /** 템플릿을 오늘 값으로 채운 제목·본문 (열려 있는 에디터에 넣을 때) */
  async function filledTemplate(id: string): Promise<{ title: string; content: unknown } | undefined> {
    const src = await templateSource(id);
    return src && instantiate(src);
  }
  /** 템플릿으로 새 노트 */
  async function createNoteFromTemplate(id: string, notebookGuid?: Guid, at = new Date()): Promise<Note> {
    const src = await templateSource(id);
    if (!src) throw new ValidationError('템플릿을 찾을 수 없습니다.');
    const { title, content } = instantiate(src, at);
    return createNote(notebookGuid, { title, content });
  }
  /** 이미 있는 (빈) 노트에 템플릿을 채운다 */
  async function applyTemplateToNote(noteGuid: Guid, id: string) {
    const src = await templateSource(id);
    const n = await db.notes.get(noteGuid);
    if (!src || !n) return;
    const { title, content } = instantiate(src);
    await db.notes.update(noteGuid, { title: n.title.trim() ? n.title : normalizeNoteTitle(title), content, ...summarize(content), updated: now(), dirty: true });
  }
  async function saveNoteAsTemplate(noteGuid: Guid, name: string): Promise<NoteTemplate | undefined> {
    const n = await db.notes.get(noteGuid);
    if (!n) return;
    const tpl = templateFromNote(n, newGuid(), validateName(name || n.title || '이름 없는 템플릿', '템플릿'), now());
    await db.templates.add(tpl);
    return tpl;
  }
  /** 기본 갤러리 템플릿을 내 템플릿으로 복사 (고쳐 쓰려고) */
  async function copyBuiltinTemplate(id: string): Promise<NoteTemplate | undefined> {
    const b = builtinById(id);
    if (!b) return;
    const tpl = templateFromNote({ title: b.title, content: b.content }, newGuid(), `${b.name} (내 템플릿)`, now());
    await db.templates.add(tpl);
    return tpl;
  }
  async function createTemplate(name = '새 템플릿'): Promise<NoteTemplate> {
    const tpl = templateFromNote({ title: '', content: EMPTY_DOC }, newGuid(), name, now());
    await db.templates.add(tpl);
    return tpl;
  }
  async function updateTemplate(guid: Guid, patch: Partial<Pick<NoteTemplate, 'name' | 'title' | 'content'>>) {
    const cur = await db.templates.get(guid);
    if (!cur) return;
    const next: Partial<NoteTemplate> = { ...patch, updated: now(), dirty: true };
    if (patch.name !== undefined) next.name = validateName(patch.name, '템플릿');
    if (patch.title !== undefined) next.title = patch.title.replace(/\n/g, '').slice(0, 255);
    if (patch.content !== undefined) next.contentText = summarize(patch.content).contentText;
    await db.templates.update(guid, next);
  }
  async function deleteTemplate(guid: Guid) {
    const tpl = await db.templates.get(guid);
    if (!tpl) return;
    await db.transaction('rw', db.templates, db.expunges, async () => {
      await db.templates.delete(guid);
      if (tpl.usn > 0) await db.expunges.put({ id: `template:${guid}`, kind: 'template', guid });
    });
    await gcLocalFiles(db).catch(() => 0);
  }

  // ── 공용 설정 (홈·스크래치 패드·데일리 노트) ──
  async function getPref<T>(key: PrefKey): Promise<T | undefined> {
    return (await db.prefs.get(PREF_GUIDS[key]))?.value as T | undefined;
  }
  async function setPref(key: PrefKey, value: unknown) {
    const cur = await db.prefs.get(PREF_GUIDS[key]);
    const next: Pref = cur ? { ...cur, value, updated: now(), dirty: true } : makePref(key, value, now());
    await db.prefs.put(next);
  }

  // ── 데일리 노트 ──
  async function getDailySettings(): Promise<DailySettings> {
    return dailySettings(await db.prefs.get(PREF_GUIDS.daily));
  }
  /** 그날의 데일리 노트를 찾고, 없으면 설정의 템플릿·노트북으로 만든다 */
  async function openDailyNote(at = new Date()): Promise<{ note: Note; created: boolean }> {
    const day = dayStart(at);
    const found = findDaily(await db.notes.filter((n) => n.active && n.attributes.source === DAILY_SOURCE).toArray(), day);
    if (found) return { note: found, created: false };
    const cfg = await getDailySettings();
    const nb = cfg.notebookGuid && (await db.notebooks.get(cfg.notebookGuid)) ? cfg.notebookGuid : undefined;
    const src = (await templateSource(cfg.templateId)) ?? builtinById('builtin:daily')!;
    // 지난 날짜의 노트를 만들 때도 그날 값으로 채운다 (시각은 지금)
    const when = new Date(day);
    const nowD = new Date();
    when.setHours(nowD.getHours(), nowD.getMinutes());
    const { title, content } = instantiate(src, when);
    const note = await createNote(nb, { title: normalizeNoteTitle(title), content, attributes: { source: DAILY_SOURCE, subjectDate: day } });
    return { note, created: true };
  }

  return {
    filledTemplate, createNoteFromTemplate, applyTemplateToNote, saveNoteAsTemplate, copyBuiltinTemplate, createTemplate, updateTemplate, deleteTemplate,
    getPref, setPref, getDailySettings, openDailyNote,
    createTask, updateTask, setTaskDone, deleteTask, createEvent, updateEvent, deleteEvent, createNoteForEvent,
    setNoteReminder, setNoteReminderDone, clearNoteReminder, setNoteProtected, setNotePinned,
    reconcileDefaults, rescueOrphans, ensureDefaultNotebook, createNotebook, renameNotebook, setNotebookStack, setDefaultNotebook, deleteNotebook,
    createNote, updateNoteContent, updateNoteTitle, updateNoteInfo, moveNote, duplicateNote, trashNote, restoreNote, expungeNote, emptyTrash,
    createTag, renameTag, setTagColor, setTagParent, deleteTag, addTagToNote, removeTagFromNote,
    saveSearch, saveSearchToShortcuts, mergeNotes, deleteSearch, getShortcuts, toggleShortcut,
  };
}

export const repo = createRepo();

/** Dexie를 동기화 저장소로 */
export { withNoteDefaults };

export function dexieSyncStore(d: NoteDB = defaultDb): SyncStore {
  const r = d === defaultDb ? repo : createRepo(d);
  return {
    async afterReceive() {
      await r.reconcileDefaults();
      await r.rescueOrphans();
    },
    batch: (fn) => d.transaction('rw', [d.notes, d.notebooks, d.tags, d.searches, d.tasks, d.events, d.templates, d.prefs, d.files], fn),
    async getLastUsn() { return ((await d.meta.get('lastUsn'))?.value as number) ?? 0; },
    async getLastSyncTime() { return ((await d.meta.get('lastSync'))?.value as number) ?? 0; },
    // 처음 받는 기기(lastUsn 0)는 어차피 전부 받으므로 판을 따지지 않는다
    async getKindsVersion() { return ((await d.meta.get('kindsVersion'))?.value as number) ?? 1; },
    async setKindsVersion(v) { await d.meta.put({ key: 'kindsVersion', value: v }); },
    async setSyncMark(usn, time) { await d.meta.bulkPut([{ key: 'lastUsn', value: usn }, { key: 'lastSync', value: time }]); },
    async get(kind, guid) { return tableOf(d, kind).get(guid); },
    async dirty() {
      const kinds = ['notebook', 'tag', 'search', 'note', 'task', 'event', 'template', 'pref'] as const;
      const out: { kind: (typeof kinds)[number]; entity: AnyEntity }[] = [];
      for (const k of kinds) for (const e of await tableOf(d, k).filter((x: AnyEntity) => x.dirty).toArray()) out.push({ kind: k, entity: e });
      return out;
    },
    async putClean(kind, entity) {
      const e = kind === 'note' ? withNoteDefaults(entity as Note) : entity;
      await tableOf(d, kind).put({ ...e, dirty: false });
    },
    async markUploaded(kind, sent, usn) {
      const t = tableOf(d, kind);
      await d.transaction('rw', t, async () => {
        const cur = await t.get(sent.guid);
        if (cur && !sameContent(cur, sent)) await t.update(sent.guid, { usn });
        else if (cur) await t.put({ ...sent, usn, dirty: false });
        // 올리는 사이 로컬에서 지워졌으면 다시 만들지 않는다
      });
    },
    async addLocal(kind, entity) { await tableOf(d, kind).put({ ...entity, dirty: true }); },
    async remove(kind, guid) { await tableOf(d, kind).delete(guid); },
    async recheckFiles(note) {
      const hashes = (note.resources ?? collectResources(note.content)).map((r) => r.hash);
      if (hashes.length) await d.files.where('hash').anyOf(hashes).modify({ uploaded: 0 });
    },
    async pendingExpunges() { return (await d.expunges.toArray()).map(({ kind, guid }) => ({ kind, guid })); },
    async clearExpunge(kind, guid) { await d.expunges.delete(`${kind}:${guid}`); },
  };
}

/** 올리지 않은 변경 수 (로그아웃 전 경고용) */
export async function pendingChanges(d: NoteDB = defaultDb): Promise<number> {
  let n = (await d.expunges.count()) + (await pendingFileCount(d));
  for (const t of [d.notes, d.notebooks, d.tags, d.searches, d.tasks, d.events, d.templates, d.prefs] as Table<AnyEntity, Guid>[]) n += await t.filter((x) => x.dirty).count();
  return n;
}

/**
 * 로그인한 계정과 로컬 사본을 맞춘다.
 * - 처음 로그인(로컬 주인 없음): 로그인 전에 쓴 노트를 이 계정으로 가져가 올린다.
 * - 다른 계정의 사본이 남아 있으면 지우고 새로 받는다.
 * 반환값: 로컬을 비웠는지
 */
export async function claimLocalData(userId: string, d: NoteDB = defaultDb): Promise<boolean> {
  const owner = (await d.meta.get('owner'))?.value as string | undefined;
  if (owner === userId) return false;
  if (owner) {
    await clearLocalData(d);
    await d.meta.put({ key: 'owner', value: userId });
    return true;
  }
  await d.meta.put({ key: 'owner', value: userId });
  return false;
}

/** 로그아웃: 이 기기의 사본을 지운다 (서버에는 남아 있음) */
export async function clearLocalData(d: NoteDB = defaultDb) {
  await d.transaction('rw', [d.notes, d.notebooks, d.tags, d.searches, d.meta, d.expunges, d.files, d.tasks, d.events, d.templates, d.prefs], async () => {
    await Promise.all([d.notes.clear(), d.notebooks.clear(), d.tags.clear(), d.searches.clear(), d.meta.clear(), d.expunges.clear(), d.files.clear(), d.tasks.clear(), d.events.clear(), d.templates.clear(), d.prefs.clear()]);
  });
}
