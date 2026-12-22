/**
 * 실제 서버(server/, FastAPI + SQLite)를 띄워 동기화·공유 API를 클라이언트 코드(HttpSyncServer, ShareApi)로 검사한다.
 * npm run test:server 로 돈다. 파이썬 경로는 NOTE_PYTHON(기본 python3), 서버 의존성은 server/requirements.txt.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ApiError, createBinHttp, createHttp, type Http } from './api';
import { FileApi } from './fileApi';
import { listen } from './live';
import { md5Bytes } from './files';
import { HttpSyncServer } from './httpServer';
import { makePatch, ShareApi } from './sharing';
import { HistoryApi } from './history';
import { runSync } from './sync';
import { MemorySyncStore } from './memoryStore';
import type { Note, Notebook } from './types';

const enabled = !!process.env.NOTE_SERVER_TEST;
const uuid = () => crypto.randomUUID();
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const nb = (guid: string): Notebook => ({ guid, name: '노트북', stack: null, isDefault: true, created: 1, updated: 1, usn: 0, dirty: true });
const note = (guid: string, title: string, notebookGuid: string): Note => ({
  guid, notebookGuid, title, content: doc(title), contentText: title, contentHash: '', contentLength: title.length,
  created: 1, updated: 1, deleted: null, active: true, tagGuids: ['t1'], attributes: {},
  hasTodo: false, hasCheckedTodo: false, hasUncheckedTodo: false, usn: 0, dirty: true,
});

describe.skipIf(!enabled)('자체 서버 (FastAPI + SQLite)', () => {
  let proc: ChildProcess;
  let base = '';
  let dir = '';
  const outbox = () => join(dir, 'outbox.jsonl');

  const httpAs = (token: string | null): Http => createHttp({ baseUrl: base, token: () => token });
  const anonHttp = () => httpAs(null);

  /** 가입(필요하면 메일 링크로 이메일 확인까지) */
  const newUser = async (confirmed = true) => {
    const email = `u${uuid().slice(0, 8)}@Example.com`;
    const s = (await anonHttp()('POST', '/api/auth/signup', { email, password: 'secret123' })) as { token: string; user: { id: string } };
    if (confirmed) {
      const lines = readFileSync(outbox(), 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { to: string; body: string });
      const mail = lines.reverse().find((m) => m.to === email.toLowerCase())!;
      const token = mail.body.split('?confirm=')[1].split(/\s/)[0];
      await anonHttp()('POST', '/api/auth/confirm', { token });
    }
    const http = httpAs(s.token);
    return { id: s.user.id, email, token: s.token, http, api: new ShareApi(http), sync: new HttpSyncServer(http) };
  };
  const ownerWithNote = async (title = '공유할 노트') => {
    const owner = await newUser();
    const store = new MemorySyncStore();
    const nbg = uuid(), guid = uuid();
    await store.addLocal('notebook', nb(nbg));
    await store.addLocal('note', note(guid, title, nbg));
    await runSync(store, owner.sync);
    return { owner, store, guid, nbg };
  };

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'note-server-'));
    const port = 18000 + Math.floor(Math.random() * 2000);
    base = `http://127.0.0.1:${port}`;
    proc = spawn(process.env.NOTE_PYTHON ?? 'python3', ['-m', 'uvicorn', '--factory', 'app.main:get_app', '--port', String(port), '--log-level', 'warning'], {
      cwd: fileURLToPath(new URL('../../server/', import.meta.url)),
      env: { ...process.env, NOTE_DB: join(dir, 'note.db'), NOTE_MAIL_OUTBOX: outbox(), NOTE_RATE_LIMIT: 'off', NOTE_AUTO_CONFIRM_EMAIL: 'false', NOTE_VERSION_MINUTES: '0' },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let log = '';
    proc.stderr?.on('data', (d) => (log += String(d)));
    for (let i = 0; i < 100; i++) {
      try {
        if ((await fetch(`${base}/api/health`)).ok) return;
      } catch {
        // 아직 뜨는 중
      }
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error(`서버가 뜨지 않았습니다\n${log}`);
  }, 20_000);
  afterAll(() => {
    proc?.kill();
    if (dir && existsSync(dir)) rmSync(dir, { recursive: true, force: true });
  });

  // ───── 동기화 ─────

  it('두 기기가 같은 계정으로 노트를 주고받는다', async () => {
    const { sync: server } = await newUser();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    const nbg = uuid(), ng = uuid();
    await a.addLocal('notebook', nb(nbg));
    await a.addLocal('note', note(ng, '첫 노트', nbg));
    expect((await runSync(a, server)).sent).toBe(2);
    expect(a.lastUsn).toBe(2);

    const rb = await runSync(b, server);
    expect(rb.received).toBe(2);
    const got = (await b.get('note', ng)) as Note;
    expect(got).toMatchObject({ title: '첫 노트', usn: 2, dirty: false, notebookGuid: nbg });
    expect(got.content).toEqual(doc('첫 노트'));

    b.edit('note', ng, { title: '고친 제목' });
    await runSync(b, server);
    const ra = await runSync(a, server);
    expect(ra.received).toBe(1);
    expect(((await a.get('note', ng)) as Note).title).toBe('고친 제목');
  });

  it('양쪽에서 고치면 서버본을 두고 로컬본은 충돌 사본으로 남긴다', async () => {
    const { sync: server } = await newUser();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    const nbg = uuid(), ng = uuid();
    await a.addLocal('notebook', nb(nbg));
    await a.addLocal('note', note(ng, '원본', nbg));
    await runSync(a, server);
    await runSync(b, server);
    a.edit('note', ng, { title: 'A가 고침' });
    b.edit('note', ng, { title: 'B가 고침' });
    await runSync(a, server);
    const rb = await runSync(b, server);
    expect(rb.conflicts).toBe(1);
    const titles = b.all('note').map((n) => (n as Note).title).sort();
    expect(titles).toEqual(['A가 고침', 'B가 고침 (충돌 사본)']);
    await runSync(b, server);
    await runSync(a, server);
    expect(a.all('note').map((n) => (n as Note).title).sort()).toEqual(titles);
  });

  it('영구 삭제가 다른 기기에 전달된다', async () => {
    const { sync: server } = await newUser();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    const nbg = uuid(), ng = uuid();
    await a.addLocal('notebook', nb(nbg));
    await a.addLocal('note', note(ng, '지울 노트', nbg));
    await runSync(a, server);
    await runSync(b, server);
    await a.remove('note', ng);
    a.expunges.push({ kind: 'note', guid: ng });
    await runSync(a, server);
    await runSync(b, server);
    expect(await b.get('note', ng)).toBeUndefined();
  });

  it('작은 청크로 나눠 받아도 빠짐없이 받는다', async () => {
    const { sync: server } = await newUser();
    const a = new MemorySyncStore();
    const b = new MemorySyncStore();
    const nbg = uuid();
    await a.addLocal('notebook', nb(nbg));
    for (let i = 0; i < 7; i++) await a.addLocal('note', note(uuid(), `노트 ${i}`, nbg));
    await runSync(a, server);
    const rb = await runSync(b, server, 2);
    expect(rb.received).toBe(8);
    expect(b.lastUsn).toBe(8);
  });

  it('다른 사용자의 데이터는 보이지도 고쳐지지도 않는다', async () => {
    const u1 = await newUser(), u2 = await newUser();
    const a = new MemorySyncStore();
    const nbg = uuid(), ng = uuid();
    await a.addLocal('notebook', nb(nbg));
    await a.addLocal('note', note(ng, '비밀', nbg));
    await runSync(a, u1.sync);

    expect((await runSync(new MemorySyncStore(), u2.sync)).received).toBe(0);
    // 같은 guid로 올려도 u1의 노트는 그대로
    await u2.sync.upload('note', note(ng, '덮어쓰기', nbg), 0);
    const check = new MemorySyncStore();
    await runSync(check, u1.sync);
    expect(((await check.get('note', ng)) as Note).title).toBe('비밀');
    // u2가 지워도 u1의 노트는 남는다
    await u2.sync.expunge('note', ng);
    const check2 = new MemorySyncStore();
    await runSync(check2, u1.sync);
    expect(await check2.get('note', ng)).toBeDefined();
  });

  it('로그인하지 않거나 로그아웃한 토큰으로는 부를 수 없다', async () => {
    await expect(new HttpSyncServer(anonHttp()).getSyncState()).rejects.toMatchObject({ status: 401 });
    const u = await newUser();
    let expired = false;
    const http = createHttp({ baseUrl: base, token: () => u.token, onUnauthorized: () => (expired = true) });
    await http('POST', '/api/auth/logout');
    await expect(new HttpSyncServer(http).getSyncState()).rejects.toBeInstanceOf(ApiError);
    expect(expired).toBe(true);
  });

  it('동시에 올려도 USN이 겹치지 않는다', async () => {
    const { sync: server } = await newUser();
    const nbg = uuid();
    const results = await Promise.all(Array.from({ length: 10 }, () => server.upload('note', note(uuid(), 'x', nbg), 0)));
    const usns = results.map((r) => (r.ok ? r.usn : -1)).sort((x, y) => x - y);
    expect(usns).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect((await server.getSyncState()).updateCount).toBe(10);
  });

  // ───── 공유 ─────

  it('편집 권한으로 초대받은 사람이 고치면 소유자 기기에 동기화된다', async () => {
    const { owner, store, guid } = await ownerWithNote();
    const bob = await newUser();
    await owner.api.invite(owner.id, guid, bob.email.toUpperCase(), 'modify');

    const info = await owner.api.info(owner.id, guid);
    expect(info.role).toBe('owner');
    expect(info.people).toEqual([{ email: bob.email.toLowerCase(), permission: 'modify' }]);
    expect(await owner.api.myShared()).toEqual([guid]);

    const list = await bob.api.sharedWithMe();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ owner: owner.id, guid, permission: 'modify', title: '공유할 노트', ownerEmail: owner.email.toLowerCase() });

    const got = await bob.api.get(owner.id, guid);
    expect(got.permission).toBe('modify');
    expect(got.note.content).toEqual(doc('공유할 노트'));
    const r = await bob.api.save(owner.id, guid, makePatch({ title: '밥이 고침', content: doc('새 본문') }), got.note.usn);
    expect(r.ok).toBe(true);

    expect((await runSync(store, owner.sync)).received).toBe(1);
    const n = (await store.get('note', guid)) as Note;
    expect(n).toMatchObject({ title: '밥이 고침', contentText: '새 본문', tagGuids: ['t1'], attributes: { lastEditedBy: bob.email.toLowerCase() } });
    expect(n.content).toEqual(doc('새 본문'));
  });

  it('보기 권한은 고칠 수 없고, 초대받지 않은 사람은 열 수도 없다', async () => {
    const { owner, guid } = await ownerWithNote();
    const viewer = await newUser();
    const stranger = await newUser();
    await owner.api.invite(owner.id, guid, viewer.email, 'read');
    const got = await viewer.api.get(owner.id, guid);
    await expect(viewer.api.save(owner.id, guid, makePatch({ title: 'x' }), got.note.usn)).rejects.toThrow(/권한/);
    await expect(viewer.api.invite(owner.id, guid, stranger.email, 'full')).rejects.toThrow(/권한/);
    await expect(stranger.api.get(owner.id, guid)).rejects.toThrow(/권한/);
    expect(await stranger.api.sharedWithMe()).toEqual([]);
  });

  it('이메일을 확인하지 않은 계정은 공유를 받지 못한다', async () => {
    const { owner, guid } = await ownerWithNote();
    const fake = await newUser(false);
    await owner.api.invite(owner.id, guid, fake.email, 'full');
    await expect(fake.api.get(owner.id, guid)).rejects.toThrow(/권한/);
    expect(await fake.api.sharedWithMe()).toEqual([]);
  });

  it('편집·초대 권한은 다른 사람을 초대할 수 있다. 받은 사람은 스스로 나갈 수 있다', async () => {
    const { owner, guid } = await ownerWithNote();
    const full = await newUser();
    const carol = await newUser();
    await owner.api.invite(owner.id, guid, full.email, 'full');
    await full.api.invite(owner.id, guid, carol.email, 'read');
    expect((await full.api.info(owner.id, guid)).role).toBe('full');
    await expect(full.api.invite(owner.id, guid, owner.email, 'read')).rejects.toThrow(/주인/);
    expect(await carol.api.sharedWithMe()).toHaveLength(1);
    await carol.api.remove(owner.id, guid, carol.email);
    expect(await carol.api.sharedWithMe()).toEqual([]);
    // 보기 권한은 남을 빼지 못한다
    await owner.api.invite(owner.id, guid, carol.email, 'read');
    await expect(carol.api.remove(owner.id, guid, full.email)).rejects.toThrow(/권한/);
  });

  it('남의 노트 guid로 공유를 만들 수 없다', async () => {
    const { owner, guid } = await ownerWithNote();
    const mallory = await newUser();
    await expect(mallory.api.invite(owner.id, guid, mallory.email, 'full')).rejects.toThrow(/권한/);
    await expect(mallory.api.setLink(owner.id, guid, 'edit')).rejects.toThrow(/권한/);
    await expect(mallory.api.info(mallory.id, guid)).rejects.toThrow(/권한/); // 자기 계정엔 그 노트가 없음
  });

  it('링크 공유: 로그인 없이 보기, 편집 링크면 고치기. 권한을 바꿔도 링크는 그대로', async () => {
    const { owner, store, guid } = await ownerWithNote();
    const anon = new ShareApi(anonHttp());
    const t1 = await owner.api.setLink(owner.id, guid, 'view');
    expect(t1).toMatch(/^[0-9a-f]{64}$/);
    const pub = await anon.publicGet(t1!);
    expect(pub).toMatchObject({ permission: 'view', note: { title: '공유할 노트', active: true } });
    await expect(anon.publicSave(t1!, makePatch({ title: 'x' }), pub!.note.usn)).rejects.toThrow(/보기만/);

    const t2 = await owner.api.setLink(owner.id, guid, 'edit');
    expect(t2).toBe(t1);
    const r = await anon.publicSave(t1!, makePatch({ content: doc('링크로 고침') }), pub!.note.usn);
    expect(r.ok).toBe(true);
    await runSync(store, owner.sync);
    expect(((await store.get('note', guid)) as Note).attributes.lastEditedBy).toBe('링크로 연 사람');
    expect((await anon.publicGet(t1!))!.note.lastEditedBy).toBeUndefined(); // 방문자에게 편집자 이메일을 숨김

    // 끄면 열리지 않고, 다시 켜면 새 링크
    await owner.api.setLink(owner.id, guid, 'none');
    expect(await anon.publicGet(t1!)).toBeNull();
    const t3 = await owner.api.setLink(owner.id, guid, 'view');
    expect(t3).not.toBe(t1);
    expect(await anon.publicGet('x'.repeat(64))).toBeNull();
  });

  it('로그인하지 않으면 링크 말고는 부를 수 없다', async () => {
    const anon = new ShareApi(anonHttp());
    await expect(anon.sharedWithMe()).rejects.toMatchObject({ status: 401 });
    await expect(anon.myShared()).rejects.toMatchObject({ status: 401 });
  });

  it('동시에 고치면 늦게 온 쪽은 서버본을 돌려받는다', async () => {
    const { owner, guid } = await ownerWithNote();
    const bob = await newUser();
    await owner.api.invite(owner.id, guid, bob.email, 'modify');
    const { note: n } = await bob.api.get(owner.id, guid);
    expect((await owner.api.save(owner.id, guid, makePatch({ title: '주인이 먼저' }), n.usn)).ok).toBe(true);
    const late = await bob.api.save(owner.id, guid, makePatch({ title: '밥이 늦게' }), n.usn);
    expect(late.ok).toBe(false);
    if (!late.ok) expect(late.note.title).toBe('주인이 먼저');
  });

  it('제목·본문 말고 다른 필드는 바꾸지 못한다', async () => {
    const { owner, store, guid } = await ownerWithNote();
    const bob = await newUser();
    await owner.api.invite(owner.id, guid, bob.email, 'modify');
    const { note: n } = await bob.api.get(owner.id, guid);
    await bob.api.save(owner.id, guid, { title: '바꿈', notebookGuid: uuid(), active: false, tagGuids: [] }, n.usn);
    await runSync(store, owner.sync);
    expect((await store.get('note', guid)) as Note).toMatchObject({ title: '바꿈', active: true, tagGuids: ['t1'] });
    await expect(bob.api.save(owner.id, guid, { title: 'x'.repeat(300) }, n.usn + 1)).rejects.toThrow(/제목/);
  });

  it('휴지통에 넣으면 공유 목록과 링크에서 빠지고, 영구 삭제하면 공유도 지워진다', async () => {
    const { owner, store, guid } = await ownerWithNote();
    const bob = await newUser();
    const anon = new ShareApi(anonHttp());
    await owner.api.invite(owner.id, guid, bob.email, 'modify');
    const token = (await owner.api.setLink(owner.id, guid, 'view'))!;
    store.edit('note', guid, { active: false, deleted: 5 });
    await runSync(store, owner.sync);
    expect(await bob.api.sharedWithMe()).toEqual([]);
    expect(await anon.publicGet(token)).toBeNull();
    const { note: n } = await bob.api.get(owner.id, guid);
    expect(n.active).toBe(false);
    await expect(bob.api.save(owner.id, guid, makePatch({ title: 'x' }), n.usn)).rejects.toThrow(/휴지통/);

    await owner.sync.expunge('note', guid);
    expect(await owner.api.myShared()).toEqual([]);
    await expect(bob.api.get(owner.id, guid)).rejects.toThrow(/권한/);
  });
  it('첨부: 올리고 받기, 공유받은 사람·링크 방문자는 그 노트에 든 것만', async () => {
    const owner = await newUser();
    const files = new FileApi(owner.http, createBinHttp({ baseUrl: base, token: () => owner.token }));
    const pic = new TextEncoder().encode('그림 내용');
    const h = md5Bytes(pic);
    expect(await files.missing([h])).toEqual([h]);
    await files.put(h, pic, 'image/png');
    expect(await files.missing([h])).toEqual([]);
    const got = await files.get(h);
    expect(new TextDecoder().decode(got!.data)).toBe('그림 내용');
    expect(got!.mime).toBe('image/png');
    await expect(files.put(md5Bytes(new Uint8Array([1])), pic, 'image/png')).rejects.toThrow(/해시/);

    const store = new MemorySyncStore();
    const nbg = uuid(), guid = uuid();
    await store.addLocal('notebook', nb(nbg));
    await store.addLocal('note', { ...note(guid, '그림 노트', nbg), content: { type: 'doc', content: [{ type: 'image', attrs: { hash: h, mime: 'image/png' } }] } });
    await runSync(store, owner.sync);

    const bob = await newUser();
    const bobFiles = new FileApi(bob.http, createBinHttp({ baseUrl: base, token: () => bob.token }));
    const scope = { kind: 'shared', owner: owner.id, guid } as const;
    await expect(bobFiles.get(h, scope)).rejects.toThrow(/권한/);
    expect(await bobFiles.get(h)).toBeNull(); // 밥의 공간에는 없음
    await owner.api.invite(owner.id, guid, bob.email, 'read');
    expect((await bobFiles.get(h, scope))!.data.byteLength).toBe(pic.byteLength);
    const token = (await owner.api.setLink(owner.id, guid, 'view'))!;
    const anon = new FileApi(anonHttp(), createBinHttp({ baseUrl: base }));
    expect((await anon.get(h, { kind: 'public', token }))!.data.byteLength).toBe(pic.byteLength);
    expect(await anon.get(md5Bytes(new Uint8Array([9])), { kind: 'public', token })).toBeNull();
  });
  it('노트북 공유: 안의 노트를 같은 권한으로 열고, 편집 권한이면 새 노트를 만든다', async () => {
    const { owner, store, guid, nbg } = await ownerWithNote('노트북 안 노트');
    const bob = await newUser();
    await expect(bob.api.notebook(owner.id, nbg)).rejects.toMatchObject({ status: 403 });
    await owner.api.notebookInvite(owner.id, nbg, bob.email, 'read');
    expect(await owner.api.mySharedNotebooks()).toEqual([nbg]);
    expect((await owner.api.notebookInfo(owner.id, nbg)).people).toEqual([{ email: bob.email.toLowerCase(), permission: 'read' }]);
    expect(await bob.api.notebooksWithMe()).toMatchObject([{ owner: owner.id, guid: nbg, permission: 'read' }]);
    const v = await bob.api.notebook(owner.id, nbg);
    expect(v.notes.map((n) => n.guid)).toEqual([guid]);
    const got = await bob.api.get(owner.id, guid);
    expect(got.permission).toBe('read');
    await expect(bob.api.save(owner.id, guid, makePatch({ title: 'x' }), got.note.usn)).rejects.toMatchObject({ status: 403 });
    await expect(bob.api.createInNotebook(owner.id, nbg, uuid())).rejects.toMatchObject({ status: 403 });

    await owner.api.notebookInvite(owner.id, nbg, bob.email, 'modify');
    const fresh = uuid();
    await bob.api.createInNotebook(owner.id, nbg, fresh);
    const opened = await bob.api.get(owner.id, fresh);
    expect((await bob.api.save(owner.id, fresh, makePatch({ title: '밥의 새 노트', content: doc('함께 쓰기') }), opened.note.usn)).ok).toBe(true);
    // 소유자 기기는 평소 동기화로 받는다 (클라이언트 검사도 통과해야 한다)
    await runSync(store, owner.sync);
    const n = (await store.get('note', fresh)) as Note;
    expect(n).toMatchObject({ title: '밥의 새 노트', notebookGuid: nbg, contentText: '함께 쓰기', active: true });
    // 스스로 나가면 더 못 연다
    await bob.api.notebookRemove(owner.id, nbg, bob.email);
    expect(await bob.api.notebooksWithMe()).toEqual([]);
    await expect(bob.api.get(owner.id, fresh)).rejects.toMatchObject({ status: 403 });
  });

  it('노트 기록: 고치면 이전 버전이 남고, 그 내용으로 되돌리면 동기화된다', async () => {
    const { owner, store, guid } = await ownerWithNote('기록 노트');
    const hist = new HistoryApi(owner.http);
    store.edit('note', guid, { title: '고친 제목', content: doc('새 본문'), contentText: '새 본문' });
    await runSync(store, owner.sync);
    const list = await hist.list(owner.id, guid);
    expect(list).toHaveLength(1);
    expect(list[0].title).toBe('기록 노트');
    const v = await hist.get(owner.id, guid, list[0].id);
    expect(v.content).toEqual(doc('기록 노트'));
    // 되돌리기 = 그 내용으로 평소처럼 저장
    store.edit('note', guid, { title: v.title, content: v.content });
    await runSync(store, owner.sync);
    expect((await hist.list(owner.id, guid)).map((x) => x.title)).toEqual(['고친 제목', '기록 노트']);
    // 공유받은 사람은 공유받은 뒤의 기록만 본다 (공유 전에 무엇이 적혀 있었는지는 주인만)
    const bob = await newUser();
    await expect(new HistoryApi(bob.http).list(owner.id, guid)).rejects.toMatchObject({ status: 403 });
    await owner.api.invite(owner.id, guid, bob.email, 'read');
    expect(await new HistoryApi(bob.http).list(owner.id, guid)).toEqual([]);
    expect(await hist.list(owner.id, guid)).toHaveLength(2);
  });

  it('실시간 알림: 내 계정 USN, 공유받은 노트 USN, 권한이 없으면 끝남', async () => {
    const { owner, store, guid } = await ownerWithNote('실시간');
    const got: Record<string, unknown>[] = [];
    const stop = listen({ url: `${base}/api/sync/events`, token: () => owner.token, onData: (d) => got.push(d) });
    const until = async (f: () => boolean) => { for (let i = 0; i < 60 && !f(); i++) await new Promise((r) => setTimeout(r, 100)); expect(f()).toBe(true); };
    await until(() => got.length > 0);
    const first = got[0].updateCount as number;
    store.edit('note', guid, { title: '바뀜' });
    await runSync(store, owner.sync);
    await until(() => got.some((d) => (d.updateCount as number) > first));
    stop();

    const bob = await newUser();
    const denied: Record<string, unknown>[] = [];
    listen({ url: `${base}/api/notes/${owner.id}/${guid}/events`, token: () => bob.token, onData: (d) => denied.push(d) });
    await until(() => denied.length > 0);
    expect(denied[0]).toMatchObject({ gone: true, status: 403 });

    await owner.api.invite(owner.id, guid, bob.email, 'modify');
    const seen: Record<string, unknown>[] = [];
    const stop2 = listen({ url: `${base}/api/notes/${owner.id}/${guid}/events`, token: () => bob.token, onData: (d) => seen.push(d) });
    await until(() => seen.length > 0);
    const u0 = seen[0].usn as number;
    await owner.api.save(owner.id, guid, makePatch({ title: '주인이 고침' }), u0);
    await until(() => seen.some((d) => (d.usn as number) > u0));
    stop2();
  });
});
