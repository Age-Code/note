/**
 * 실제 Postgres에 0001_sync.sql과 0002_sharing.sql을 올려 공유 함수와 권한 규칙을 검사한다.
 * PG_TEST_URL이 있을 때만 돈다 (npm run test:db).
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { RpcSyncServer, type Rpc } from './rpcServer';
import { runSync } from './sync';
import { MemorySyncStore } from './memoryStore';
import { makePatch, ShareApi } from './sharing';
import type { Note, Notebook } from './types';

const url = process.env.PG_TEST_URL;
const root = new URL('../../supabase/', import.meta.url);
const uuid = () => crypto.randomUUID();
const doc = (text: string) => ({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] });
const nb = (guid: string): Notebook => ({ guid, name: '노트북', stack: null, isDefault: true, created: 1, updated: 1, usn: 0, dirty: true });
const note = (guid: string, title: string, notebookGuid: string): Note => ({
  guid, notebookGuid, title, content: doc(title), contentText: title, contentHash: '', contentLength: title.length,
  created: 1, updated: 1, deleted: null, active: true, tagGuids: ['t1'], attributes: {},
  hasTodo: false, hasCheckedTodo: false, hasUncheckedTodo: false, usn: 0, dirty: true,
});

describe.skipIf(!url)('노트 공유 함수 (Postgres)', () => {
  let pool: pg.Pool;

  const as = (uid: string | null): Rpc => async (fn, args) => {
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [uid ?? '']);
      await c.query(`set local role ${uid ? 'authenticated' : 'anon'}`);
      const keys = Object.keys(args);
      const sql = `select public.${fn}(${keys.map((k, i) => `${k} => $${i + 1}`).join(', ')}) as r`;
      const vals = keys.map((k) => (typeof args[k] === 'object' && args[k] !== null ? JSON.stringify(args[k]) : args[k]));
      const res = await c.query(sql, vals);
      await c.query('commit');
      return res.rows[0].r;
    } catch (e) {
      await c.query('rollback');
      throw e;
    } finally {
      c.release();
    }
  };
  const newUser = async (confirmed = true) => {
    const id = uuid();
    const email = `u${id.slice(0, 8)}@Example.com`;
    await pool.query('insert into auth.users (id, email, email_confirmed_at) values ($1, $2, $3)', [id, email, confirmed ? new Date() : null]);
    return { id, email, api: new ShareApi(as(id)), sync: new RpcSyncServer(as(id)) };
  };
  /** 소유자가 노트 하나를 서버에 올린다 */
  const ownerWithNote = async (title = '공유할 노트') => {
    const owner = await newUser();
    const store = new MemorySyncStore();
    const nbg = uuid(), guid = uuid();
    await store.addLocal('notebook', nb(nbg));
    await store.addLocal('note', note(guid, title, nbg));
    await runSync(store, owner.sync);
    return { owner, store, guid };
  };

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    const { rows } = await pool.query("select to_regprocedure('auth.uid()') is not null as ok");
    if (!rows[0].ok) await pool.query(readFileSync(new URL('test/auth_stub.sql', root), 'utf8'));
    await pool.query(readFileSync(new URL('migrations/0001_sync.sql', root), 'utf8'));
    await pool.query(readFileSync(new URL('migrations/0002_sharing.sql', root), 'utf8'));
    await pool.query(readFileSync(new URL('migrations/0002_sharing.sql', root), 'utf8')); // 다시 실행해도 안전
  });
  afterAll(async () => pool?.end());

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
    const anon = new ShareApi(as(null));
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

  it('로그인하지 않으면 링크 함수 말고는 부를 수 없고, 테이블도 못 읽는다', async () => {
    const anon = new ShareApi(as(null));
    await expect(anon.sharedWithMe()).rejects.toThrow();
    const u = await newUser();
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [u.id]);
      await c.query('set local role authenticated');
      await expect(c.query('select * from public.note_links')).rejects.toThrow();
    } finally {
      await c.query('rollback');
      c.release();
    }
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
    const anon = new ShareApi(as(null));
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
    const { rows } = await pool.query('select count(*)::int as c from public.note_shares where note_guid = $1', [guid]);
    expect(rows[0].c).toBe(0);
    await expect(bob.api.get(owner.id, guid)).rejects.toThrow(/권한/);
  });
});
