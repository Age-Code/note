import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { ShellDB } from './db';
import { createRepo, dexieSyncStore } from './repo';
import { MemorySyncServer, runSync } from '../core/sync';

let db: ShellDB;
let repo: ReturnType<typeof createRepo>;
beforeEach(async () => {
  db = new ShellDB(`t-${Math.random()}`);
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
    const other = new ShellDB(`t-${Math.random()}`);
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
