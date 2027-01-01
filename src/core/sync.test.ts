import { describe, expect, it } from 'vitest';
import { KINDS_VERSION, MemorySyncServer, runSync, FILES_FIRST, syncWithFiles, uploadFiles, type SyncStore } from './sync';
import { makeEvent, makeTask } from './tasks';
import { MemorySyncStore } from './memoryStore';
import type { CalEvent, Note, Notebook, Task } from './types';

const nb = (guid: string): Notebook => ({ guid, name: '노트북', stack: null, isDefault: true, created: 1, updated: 1, usn: 0, dirty: true });
const note = (guid: string, title: string, notebookGuid = 'nb1'): Note => ({
  guid, notebookGuid, title, content: null, contentText: '', contentHash: '', contentLength: 0,
  created: 1, updated: 1, deleted: null, active: true, tagGuids: [], attributes: {},
  hasTodo: false, hasCheckedTodo: false, hasUncheckedTodo: false, usn: 0, dirty: true,
});

describe('USN 동기화', () => {
  it('한 기기에서 만든 노트가 다른 기기로 내려온다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await a.addLocal('note', note('n1', '첫 노트'));
    const ra = await runSync(a, server);
    expect(ra.sent).toBe(2);
    expect(server.updateCount).toBe(2);
    expect(a.lastUsn).toBe(2);

    const rb = await runSync(b, server);
    expect(rb.received).toBe(2);
    expect((await b.get('note', 'n1')) as Note).toMatchObject({ title: '첫 노트', usn: 2, dirty: false });
  });

  it('증분 동기화는 마지막 USN 이후만 받는다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await runSync(a, server);
    await runSync(b, server);
    await a.addLocal('note', note('n2', '둘째'));
    await runSync(a, server);
    const rb = await runSync(b, server);
    expect(rb.received).toBe(1);
    expect(rb.full).toBe(false);
  });

  it('같은 노트를 두 기기에서 고치면 충돌 사본을 만들고 아무것도 잃지 않는다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await a.addLocal('note', note('n1', '원본'));
    await runSync(a, server);
    await runSync(b, server);

    a.edit('note', 'n1', { title: 'A가 고침' });
    b.edit('note', 'n1', { title: 'B가 고침' });
    await runSync(a, server);
    const rb = await runSync(b, server);
    expect(rb.conflicts).toBe(1);

    const titles = b.all('note').map((n) => (n as Note).title).sort();
    expect(titles).toEqual(['A가 고침', 'B가 고침 (충돌 사본)']);
    const copy = b.all('note').find((n) => (n as Note).title.includes('충돌')) as Note;
    expect(copy.attributes.conflictSourceNoteGuid).toBe('n1');

    // A도 다음 동기화에서 사본을 받는다
    await runSync(a, server);
    expect(a.all('note')).toHaveLength(2);
  });

  it('영구 삭제는 다른 기기에서도 지워진다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await a.addLocal('note', note('n1', '지울 노트'));
    await runSync(a, server);
    await runSync(b, server);
    await server.expunge('note', 'n1');
    await runSync(b, server);
    expect(await b.get('note', 'n1')).toBeUndefined();
  });

  it('fullSyncBefore 이후면 전체 동기화를 다시 한다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await runSync(a, server);
    server.fullSyncBefore = Date.now() + 1000;
    const r = await runSync(a, server);
    expect(r.full).toBe(true);
    expect(r.received).toBe(1);
  });

  it('올리는 사이에 로컬에서 또 고친 내용은 덮어쓰지 않는다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await a.addLocal('note', note('n1', '처음'));
    const upload = server.upload.bind(server);
    server.upload = async (kind, entity, expected) => {
      const r = await upload(kind, entity, expected);
      if (kind === 'note') a.edit('note', 'n1', { title: '올리는 중에 고침' });
      return r;
    };
    await runSync(a, server);
    const local = (await a.get('note', 'n1')) as Note;
    expect(local).toMatchObject({ title: '올리는 중에 고침', dirty: true, usn: 2 });
    server.upload = upload;
    const r = await runSync(a, server);
    expect(r.conflicts).toBe(0);
    expect((await a.get('note', 'n1')) as Note).toMatchObject({ title: '올리는 중에 고침', dirty: false, usn: 3 });
  });

  it('작업·일정도 오가고, 예전 판으로 받은 기기는 한 번 처음부터 다시 받는다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await a.addLocal('task', makeTask({ guid: 't1', title: '우유' }, 1));
    await a.addLocal('event', makeEvent({ guid: 'e1', title: '회의', start: 10 }, 1));
    await runSync(a, server);
    // b: 예전 앱이 노트북까지만 받았다고 가정 (작업·일정은 서버가 건너뜀)
    b.kindsVersion = 1;
    b.lastUsn = server.updateCount;
    b.lastSync = Date.now();
    await b.addLocal('note', note('n1', '안 올린 메모'));
    const r = await runSync(b, server);
    expect(r.full).toBe(true);
    expect(b.kindsVersion).toBe(KINDS_VERSION);
    expect(((await b.get('task', 't1')) as Task).title).toBe('우유');
    expect(((await b.get('event', 'e1')) as CalEvent).title).toBe('회의');
    expect(server.updateCount).toBe(4); // 안 올린 노트도 올라감
    // 다음부터는 증분
    expect((await runSync(b, server)).full).toBe(false);
  });

  it('같은 판을 다시 받아도 아직 안 올린 로컬 수정은 지키고 올린다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await a.addLocal('note', note('n1', '처음'));
    await runSync(a, server);
    a.edit('note', 'n1', { title: '고침' } as Partial<Note>);
    a.lastUsn = 0; // 처음부터 다시 받는 상황
    const r = await runSync(a, server);
    expect(r.conflicts).toBe(0);
    expect(((await a.get('note', 'n1')) as Note).title).toBe('고침');
    const c = new MemorySyncStore();
    await runSync(c, server);
    expect(((await c.get('note', 'n1')) as Note).title).toBe('고침');
  });

  it('받은 묶음은 한 번에 쓴다 (묶음 안에서 서버에 묻지 않는다)', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    for (let i = 0; i < 24; i++) await a.addLocal('note', note(`n${i}`, `노트 ${i}`));
    await runSync(a, server);
    const b = new MemorySyncStore() as MemorySyncStore & { batch(fn: () => Promise<void>): Promise<void> };
    let inside = false;
    let batches = 0;
    b.batch = async (fn) => { inside = true; batches++; await fn(); inside = false; };
    const chunk = server.getSyncChunk.bind(server);
    server.getSyncChunk = (...x) => { expect(inside).toBe(false); return chunk(...x); };
    const r = await runSync(b, server, 10);
    expect(r.received).toBe(25);
    expect(batches).toBe(3);
    expect(b.all('note')).toHaveLength(24);
  });

  it('저절로 채운 칸(사진 정보·장소·날씨)만 다른 일기는 충돌 사본을 만들지 않는다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await a.addLocal('note', { ...note('n1', '여행'), diary: { occurredAt: 1000, lat: 36, lng: 129 } });
    await runSync(a, server);
    await runSync(b, server);
    const auto = { occurredAt: 1000, lat: 36, lng: 129, placeName: '포항', seen: ['x'] };
    a.edit('note', 'n1', { diary: { ...auto, weather: { code: 0, tempC: 3, source: 'open-meteo' } } });
    b.edit('note', 'n1', { diary: { ...auto, placeName: undefined } });
    await runSync(a, server);
    expect((await runSync(b, server)).conflicts).toBe(0);
    expect(b.all('note')).toHaveLength(1);
    expect(((await b.get('note', 'n1')) as Note).diary!.placeName).toBe('포항');
    // 한 기기에만 있는 칸은 잃지 않고 보탠다 (손으로 적은 장소일 수도 있다)
    a.edit('note', 'n1', { diary: { ...auto, placeName: undefined, seen: ['x', 'y'] } });
    b.edit('note', 'n1', { diary: { ...auto, placeName: '우리 집' } });
    await runSync(a, server);
    expect((await runSync(b, server)).conflicts).toBe(0);
    await runSync(b, server);
    await runSync(a, server);
    expect(((await a.get('note', 'n1')) as Note).diary).toMatchObject({ placeName: '우리 집', seen: ['x', 'y'] });
    // 서로 다르게 직접 적은 것은 지금처럼 사본으로 남긴다
    a.edit('note', 'n1', { diary: { ...auto, placeName: '포항 앞바다' } });
    b.edit('note', 'n1', { diary: { ...auto, placeName: '영일대' } });
    await runSync(a, server);
    expect((await runSync(b, server)).conflicts).toBe(1);
  });

  it('서버가 노트 하나를 거절해도(너무 큼) 나머지는 올리고, 오류는 알린다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    for (const g of ['n1', 'n2', 'n3']) await a.addLocal('note', note(g, g));
    const upload = server.upload.bind(server);
    server.upload = async (k, e, u) => { if (e.guid === 'n1') throw Object.assign(new Error('노트가 너무 큽니다.'), { status: 413 }); return upload(k, e, u); };
    await expect(runSync(a, server)).rejects.toThrow('너무 큽니다');
    expect((await a.dirty()).map((x) => x.entity.guid)).toEqual(['n1']);
    expect(server.updateCount).toBe(3);
  });

  it('노트 하나만 자꾸 끊겨도 뒤의 노트는 올리고, 잇따라 끊기면 멈춘다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    for (let i = 0; i < 8; i++) await a.addLocal('note', note(`n${i}`, `노트 ${i}`));
    const drop = () => Object.assign(new Error('연결 끊김'), { status: 0 });
    const upload = server.upload.bind(server);
    server.upload = async (k, e, u) => { if (e.guid === 'n0') throw drop(); return upload(k, e, u); };
    await expect(runSync(a, server)).rejects.toThrow('연결 끊김');
    expect((await a.dirty()).map((x) => x.entity.guid)).toEqual(['n0']);
    let tries = 0;
    const b = new MemorySyncStore();
    for (let i = 0; i < 8; i++) await b.addLocal('note', note(`m${i}`, `노트 ${i}`));
    server.upload = async () => { tries++; throw drop(); };
    await expect(runSync(b, server)).rejects.toThrow('연결 끊김');
    expect(tries).toBe(3);
    // 노트북이 끊기면 그것을 가리키는 노트를 먼저 올리지 않는다
    tries = 0;
    await b.addLocal('notebook', nb('nb2'));
    await expect(runSync(b, server)).rejects.toThrow('연결 끊김');
    expect(tries).toBe(1);
  });

  it('노트보다 먼저 올리는 첨부는 작은 것부터, 한 번 끊기면 노트로 넘어간다', async () => {
    const list = [{ hash: '큰', size: 9 }, { hash: '모름', size: 0 }, { hash: '작은', size: 1 }, { hash: '중간', size: 5 }];
    const tried: string[] = [];
    const marked: string[] = [];
    const put = async (f: { hash: string }) => { tried.push(f.hash); if (f.hash === '중간') throw Object.assign(new Error('연결 끊김'), { status: 0 }); return true; };
    const run = (limit: number) => uploadFiles(list, limit, async (h) => h, put, (h) => marked.push(h));
    await expect(run(3)).rejects.toThrow('연결 끊김');
    expect(tried).toEqual(['작은', '중간']);
    tried.length = marked.length = 0;
    await expect(run(Infinity)).rejects.toThrow('연결 끊김');
    expect(tried).toEqual(['작은', '중간', '큰', '모름']);
    expect(marked).toEqual(['작은', '큰', '모름']);
  });

  it('첨부가 다 올라가기 전에 노트부터 올리고, 첨부 오류가 노트를 막지 않는다', async () => {
    const order: string[] = [];
    const report = { full: false, received: 0, sent: 0, conflicts: 0 };
    const files = async (limit?: number) => { order.push(`files:${limit ?? '전부'}`); throw new Error('첨부 실패'); };
    await expect(syncWithFiles(files, async () => { order.push('notes'); return report; })).rejects.toThrow('첨부 실패');
    expect(order).toEqual([`files:${FILES_FIRST}`, 'notes', 'files:전부']);
  });

  it('올렸다는 표시는 모아 쓰고, 올리다 끊겨도 올린 것은 표시한다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    let batches = 0;
    (a as SyncStore).batch = async (fn) => { batches++; await fn(); };
    await a.addLocal('notebook', nb('nb1'));
    for (let i = 0; i < 30; i++) await a.addLocal('note', note(`n${i}`, `노트 ${i}`));
    const upload = server.upload.bind(server);
    let n = 0;
    server.upload = async (...x) => { if (++n > 11) throw new Error('끊김'); return upload(...x); };
    await expect(runSync(a, server)).rejects.toThrow('끊김');
    expect(batches).toBe(1);
    expect(await a.dirty()).toHaveLength(20);
    server.upload = upload;
    expect((await runSync(a, server)).conflicts).toBe(0);
    expect(await a.dirty()).toHaveLength(0);
    expect(a.all('note')).toHaveLength(30);
  });

  it('올렸지만 표시하기 전에 꺼진 노트는 다음에 사본을 만들지 않는다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('note', note('n1', '노트'));
    await server.upload('note', { ...note('n1', '노트'), dirty: false }, 0);
    expect((await runSync(a, server)).conflicts).toBe(0);
    expect(a.all('note')).toHaveLength(1);
    expect(await a.dirty()).toHaveLength(0);
  });

  it('올리는 사이 다른 기기가 올린 것을 건너뛰지 않는다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('notebook', nb('nb1'));
    await a.addLocal('note', note('mine', '내 노트'));
    const upload = server.upload.bind(server);
    server.upload = async (kind, entity, usn) => {
      if (kind === 'note' && entity.guid === 'mine') await upload('note', note('theirs', '다른 기기 노트'), 0);
      return upload(kind, entity, usn);
    };
    await runSync(a, server);
    await runSync(a, server);
    expect(a.all('note').map((n) => n.guid).sort()).toEqual(['mine', 'theirs']);
    expect(a.lastUsn).toBe(server.updateCount);
  });

  it('다른 기기에서 영구 삭제한 노트도 안 올린 글이 있으면 되살리고, 없으면 지운다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    for (const g of ['edited', 'plain']) await a.addLocal('note', note(g, g));
    await runSync(a, server);
    a.edit('note', 'edited', { title: '오프라인에서 고침' });
    for (const g of ['edited', 'plain']) await server.expunge('note', g);
    await runSync(a, server);
    const b = new MemorySyncStore();
    await runSync(b, server);
    for (const s of [a, b]) expect(s.all('note').map((n) => (n as Note).title)).toEqual(['오프라인에서 고침']);
  });

  it('충돌 사본을 올리다 끊겨도 사본은 하나만 생긴다', async () => {
    const server = new MemorySyncServer();
    const a = new MemorySyncStore();
    await a.addLocal('note', note('n1', '원본'));
    await runSync(a, server);
    a.edit('note', 'n1', { title: '내가 고침' });
    const upload = server.upload.bind(server);
    let drop = true;
    server.upload = async (kind, entity, usn) => {
      if (entity.guid === 'n1' && drop) await upload('note', { ...note('n1', '남이 고침') }, 1);
      else if (drop) { drop = false; throw Object.assign(new Error('끊김'), { status: 0 }); }
      return upload(kind, entity, usn);
    };
    await runSync(a, server).catch(() => undefined);
    await runSync(a, server);
    await runSync(a, server);
    expect(a.all('note').map((n) => (n as Note).title).sort()).toEqual(['남이 고침', '내가 고침 (충돌 사본)']);
  });
});
