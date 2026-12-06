import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { NoteDB } from './db';
import { claimLocalData, createRepo, dexieSyncStore, pendingChanges } from './repo';
import { MemorySyncServer, runSync } from '../core/sync';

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
