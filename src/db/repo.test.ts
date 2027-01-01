import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NoteDB } from './db';
import { claimLocalData, createRepo, dexieSyncStore, pendingChanges } from './repo';
import { MemorySyncServer, runSync } from '../core/sync';
import { editPatch } from '../core/tasks';

let db: NoteDB;
let repo: ReturnType<typeof createRepo>;
beforeEach(async () => {
  db = new NoteDB(`t-${Math.random()}`);
  repo = createRepo(db);
});

describe('로컬 저장소', () => {
  it('기본 노트북을 한 번만 만든다', async () => {
    const a = await repo.ensureDefaultNotebook();
    const b = await repo.ensureDefaultNotebook();
    expect(a.guid).toBe(b.guid);
    expect(await db.notebooks.count()).toBe(1);
  });

  it('노트북 이름은 대소문자 무시 고유', async () => {
    await repo.createNotebook('Work');
    await expect(repo.createNotebook('work')).rejects.toThrow();
  });

  it('태그 이름에 쉼표 금지, 이름으로 붙이면 없을 때 만든다', async () => {
    const n = await repo.createNote();
    await expect(repo.addTagToNote(n.guid, 'a,b')).rejects.toThrow();
    await repo.addTagToNote(n.guid, '여행');
    await repo.addTagToNote(n.guid, '여행');
    expect((await db.notes.get(n.guid))!.tagGuids).toHaveLength(1);
    expect(await db.tags.count()).toBe(1);
  });

  it('노트 합치기: 첫 노트에 차례로 붙이고 나머지는 휴지통, 작업·태그도 모은다', async () => {
    const p = (t: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: t }] }] });
    const a = await repo.createNote(undefined, { title: 'A', content: p('하나') });
    const b = await repo.createNote(undefined, { title: 'B', content: p('둘') });
    await repo.addTagToNote(b.guid, '여행');
    const t = await repo.createTask({ title: '할 일', noteGuid: b.guid });
    const m = await repo.mergeNotes([a.guid, b.guid], { titles: true });
    expect(m!.guid).toBe(a.guid);
    const types = (m!.content as { content: { type: string }[] }).content.map((x) => x.type);
    expect(types).toEqual(['heading', 'paragraph', 'horizontalRule', 'heading', 'paragraph']);
    expect(m!.contentText).toContain('둘');
    expect(m!.tagGuids).toHaveLength(1);
    expect((await db.notes.get(b.guid))!.active).toBe(false);
    expect((await db.tasks.get(t.guid))!.noteGuid).toBe(a.guid);
    // 원본 남기기: 새 노트
    const c = await repo.createNote(undefined, { title: 'C', content: p('셋') });
    const n = await repo.mergeNotes([a.guid, c.guid], { keepOriginals: true, dividers: false });
    expect(n!.guid).not.toBe(a.guid);
    expect((await db.notes.get(c.guid))!.active).toBe(true);
  });

  it('검색 저장은 바로가기에 들어간다', async () => {
    const s = await repo.saveSearchToShortcuts('여행', 'tag:여행');
    expect(await repo.getShortcuts()).toEqual([{ kind: 'search', id: s.guid }]);
  });

  it('휴지통 → 복원 → 영구 삭제', async () => {
    const n = await repo.createNote();
    await repo.trashNote(n.guid);
    expect((await db.notes.get(n.guid))!.active).toBe(false);
    await repo.restoreNote(n.guid);
    expect((await db.notes.get(n.guid))!.active).toBe(true);
    await repo.expungeNote(n.guid); // 휴지통이 아니면 무시
    expect(await db.notes.get(n.guid)).toBeDefined();
    await repo.trashNote(n.guid);
    await repo.emptyTrash();
    expect(await db.notes.get(n.guid)).toBeUndefined();
  });

  it('휴지통 비우기는 한꺼번에 지우고 첨부 정리는 한 번만 한다', async () => {
    const keep = await repo.createNote();
    const synced = [await repo.createNote(), await repo.createNote(), await repo.createNote()];
    const local = await repo.createNote(); // 서버에 올린 적 없는 노트
    for (const [i, n] of synced.entries()) await db.notes.update(n.guid, { usn: i + 1 });
    const task = await repo.createTask({ noteGuid: synced[0].guid });
    await db.tasks.update(task.guid, { usn: 9 });
    const event = await repo.createEvent({ start: 1, noteGuid: synced[1].guid });
    await db.files.add({ hash: 'a'.repeat(32), data: new ArrayBuffer(1), mime: 'image/png', size: 1, uploaded: 1, created: 0 });
    // 쓰고 있는 오래된 첨부가 하나라도 있으면 정리할 때마다 노트를 모두 읽는다
    const used = 'b'.repeat(32);
    await db.files.add({ hash: used, data: new ArrayBuffer(1), mime: 'image/png', size: 1, uploaded: 1, created: 0 });
    await db.notes.update(keep.guid, { resources: [{ hash: used, mime: 'image/png', size: 1 }] } as never);
    for (const n of [...synced, local]) await repo.trashNote(n.guid);

    const scans = vi.spyOn(db.notes, 'each');
    await repo.emptyTrash();
    expect(scans).toHaveBeenCalledTimes(1);
    expect((await db.notes.toArray()).map((n) => n.guid)).toEqual([keep.guid]);
    expect((await db.expunges.toArray()).map((e) => e.id).sort()).toEqual([...synced.map((n) => `note:${n.guid}`), `task:${task.guid}`].sort());
    expect(await db.tasks.count()).toBe(0);
    expect((await db.events.get(event.guid))!.noteGuid).toBeNull();
    expect((await db.files.toArray()).map((f) => f.hash)).toEqual([used]);
  });

  it('노트북을 지우면 노트는 휴지통으로 간다', async () => {
    await repo.ensureDefaultNotebook();
    const nb = await repo.createNotebook('임시');
    const n = await repo.createNote(nb.guid);
    await repo.deleteNotebook(nb.guid);
    const after = (await db.notes.get(n.guid))!;
    expect(after.active).toBe(false);
  });

  it('본문 저장 시 평문과 체크리스트 상태를 계산한다', async () => {
    const n = await repo.createNote();
    await repo.updateNoteContent(n.guid, {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: '장보기' }] },
        { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: false }, content: [{ type: 'paragraph', content: [{ type: 'text', text: '우유' }] }] }] },
      ],
    });
    const after = (await db.notes.get(n.guid))!;
    expect(after.contentText).toBe('장보기\n우유');
    expect(after.hasUncheckedTodo).toBe(true);
  });

  it('두 브라우저 DB가 메모리 서버를 통해 동기화된다', async () => {
    const server = new MemorySyncServer();
    const other = new NoteDB(`t-${Math.random()}`);
    const n = await repo.createNote(undefined, { title: '동기화 테스트' });
    await runSync(dexieSyncStore(db), server);
    await runSync(dexieSyncStore(other), server);
    expect((await other.notes.get(n.guid))!.title).toBe('동기화 테스트');

    await repo.trashNote(n.guid);
    await repo.expungeNote(n.guid);
    await runSync(dexieSyncStore(db), server);
    await runSync(dexieSyncStore(other), server);
    expect(await other.notes.get(n.guid)).toBeUndefined();
  });
});

describe('동시 호출', () => {
  it('기본 노트북을 동시에 요청해도 하나만 만든다', async () => {
    await Promise.all([repo.ensureDefaultNotebook(), repo.ensureDefaultNotebook(), repo.createNote()]);
    expect(await db.notebooks.count()).toBe(1);
  });
});

describe('로그인과 기기 사이 동기화', () => {
  const device = () => {
    const d = new NoteDB(`t-${Math.random()}`);
    return { d, r: createRepo(d), store: dexieSyncStore(d) };
  };

  it('새 기기에서 자동으로 만든 기본 노트북은 서버의 기본 노트북과 합쳐진다', async () => {
    const server = new MemorySyncServer();
    const a = device();
    const nbA = await a.r.ensureDefaultNotebook();
    await a.r.createNote(nbA.guid, { title: '첫 기기 노트' });
    await runSync(a.store, server);

    const b = device();
    await b.r.ensureDefaultNotebook(); // 앱을 열면 바로 생김
    await runSync(b.store, server);
    const nbs = await b.d.notebooks.toArray();
    expect(nbs).toHaveLength(1);
    expect(nbs[0].guid).toBe(nbA.guid);
    expect(server.updateCount).toBe(2); // 빈 노트북은 서버에 올라가지 않음
  });

  it('로그인 전에 쓴 노트는 기존 계정의 기본 노트북으로 합쳐진다', async () => {
    const server = new MemorySyncServer();
    const a = device();
    const nbA = await a.r.ensureDefaultNotebook();
    await runSync(a.store, server);

    const guest = device();
    const g = await guest.r.ensureDefaultNotebook();
    const n = await guest.r.createNote(g.guid, { title: '로그인 전 노트' });
    expect(await claimLocalData('user-1', guest.d)).toBe(false);
    await runSync(guest.store, server);
    expect(await guest.d.notebooks.count()).toBe(1);
    expect((await guest.d.notes.get(n.guid))!.notebookGuid).toBe(nbA.guid);
    expect(await pendingChanges(guest.d)).toBe(0);

    await runSync(a.store, server);
    expect((await a.d.notes.get(n.guid))!.title).toBe('로그인 전 노트');
  });

  it('작업·일정 편집 창을 연 사이 동기화돼도 저장한 내용이 서버에 올라간다 (usn을 옛 값으로 되돌리지 않음)', async () => {
    const server = new MemorySyncServer();
    const a = device();
    const task = await a.r.createTask({ title: '시안 검토' });
    const ev = await a.r.createEvent({ title: '회의', start: 1000 });
    const openedTask = { ...(await a.d.tasks.get(task.guid))! }; // 편집 창을 연 순간 (usn 0)
    const openedEv = { ...(await a.d.events.get(ev.guid))! };
    await runSync(a.store, server); // 그 사이 첫 동기화 → usn N
    expect((await a.d.tasks.get(task.guid))!.usn).toBeGreaterThan(0);
    await a.r.updateTask(task.guid, editPatch(openedTask, { ...openedTask, description: '두 안 비교', assignee: { email: 'b@example.com' } }));
    await a.r.updateEvent(ev.guid, editPatch(openedEv, { ...openedEv, location: '3층' }));
    // 편집 창이 사본을 통째로 넘겨도(usn 0) 동기화 표시는 덮지 않는다
    await a.r.updateTask(task.guid, { ...openedTask, title: '시안 검토 (최종)', description: '두 안 비교', assignee: { email: 'b@example.com' } });
    await runSync(a.store, server);
    const b = device();
    await runSync(b.store, server);
    const bt = (await b.d.tasks.get(task.guid))!;
    expect(bt.title).toBe('시안 검토 (최종)');
    expect(bt.description).toBe('두 안 비교');
    expect(bt.assignee).toEqual({ email: 'b@example.com' });
    expect((await b.d.events.get(ev.guid))!.location).toBe('3층');
    expect(await pendingChanges(a.d)).toBe(0);
  });

  it('설정에서 작업 기본 알림을 켜면 처음 마감일을 정할 때 알림이 달린다', async () => {
    const a = device();
    const t0 = await a.r.createTask({ title: '알림 없음', due: Date.now() + 86_400_000 });
    expect(t0.reminders).toEqual([]);
    await a.r.setPref('settings', { tasks: { autoReminders: true, reminders: [10, 1440] } });
    const t1 = await a.r.createTask({ title: '마감 있음', due: Date.now() + 86_400_000 });
    expect(t1.reminders).toEqual([10, 1440]);
    const t2 = await a.r.createTask({ title: '나중에 마감' });
    await a.r.updateTask(t2.guid, { due: Date.now() + 86_400_000 });
    expect((await a.d.tasks.get(t2.guid))!.reminders).toEqual([10, 1440]);
    await a.r.updateTask(t2.guid, { reminders: [] });
    await a.r.updateTask(t2.guid, { due: Date.now() + 2 * 86_400_000 });
    expect((await a.d.tasks.get(t2.guid))!.reminders).toEqual([]); // 이미 마감이 있던 작업은 건드리지 않음
  });

  it('다른 기기에서 지운 노트북에 노트를 올리면 기본 노트북에서 보인다', async () => {
    const server = new MemorySyncServer();
    const a = device();
    const b = device();
    const sync = (x: typeof a) => runSync(dexieSyncStore(x.d), server);
    const def = await a.r.ensureDefaultNotebook();
    const nb = await a.r.createNotebook('책');
    await sync(a);
    await sync(b);
    const n = await b.r.createNote(nb.guid, { title: '늦게 올린 노트', updated: 5 });
    await a.r.deleteNotebook(nb.guid);
    await sync(a);
    await sync(b);
    await sync(a);
    for (const x of [a, b]) expect(await x.d.notes.get(n.guid)).toMatchObject({ notebookGuid: def.guid, active: true, updated: 5, dirty: false });
    expect(await a.d.notes.count()).toBe(1);
  });

  it('editPatch는 바뀐 칸만, 동기화 표시는 빼고', () => {
    const o = { guid: 'g', usn: 0, dirty: true, title: 'a', completed: null as number | null, assignee: null as { email: string } | null };
    expect(editPatch(o, { ...o, usn: 5, title: 'b', assignee: { email: 'x@y.z' } })).toEqual({ title: 'b', assignee: { email: 'x@y.z' } });
    expect(editPatch(o, { ...o })).toEqual({});
  });

  it('다른 계정으로 로그인하면 이전 계정의 사본을 지운다', async () => {
    const x = device();
    await claimLocalData('user-1', x.d);
    await x.r.createNote(undefined, { title: '1번 계정 노트' });
    expect(await claimLocalData('user-1', x.d)).toBe(false);
    expect(await x.d.notes.count()).toBe(1);
    expect(await claimLocalData('user-2', x.d)).toBe(true);
    expect(await x.d.notes.count()).toBe(0);
    expect((await x.d.meta.get('owner'))?.value).toBe('user-2');
  });
});
