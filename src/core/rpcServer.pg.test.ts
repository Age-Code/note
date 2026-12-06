/**
 * 실제 Postgres에 supabase/migrations/0001_sync.sql을 올려 동기화 함수와 보안 규칙을 검사한다.
 * PG_TEST_URL이 있을 때만 돈다. 로컬 Supabase(npx supabase start)면 npm run test:db,
 * 일반 Postgres면 PG_TEST_URL=postgres://사용자:비번@호스트:5432/DB npm test
 */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import pg from 'pg';
import { RpcSyncServer, type Rpc } from './rpcServer';
import { runSync } from './sync';
import { MemorySyncStore } from './memoryStore';
import type { Note, Notebook } from './types';

const url = process.env.PG_TEST_URL;
const root = new URL('../../supabase/', import.meta.url);

const uuid = () => crypto.randomUUID();
const nb = (guid: string): Notebook => ({ guid, name: '노트북', stack: null, isDefault: true, created: 1, updated: 1, usn: 0, dirty: true });
const note = (guid: string, title: string, notebookGuid: string): Note => ({
  guid, notebookGuid, title, content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: title }] }] },
  contentText: title, contentHash: '', contentLength: title.length,
  created: 1, updated: 1, deleted: null, active: true, tagGuids: [], attributes: {},
  hasTodo: false, hasCheckedTodo: false, hasUncheckedTodo: false, usn: 0, dirty: true,
});

describe.skipIf(!url)('Supabase 동기화 함수 (Postgres)', () => {
  let pool: pg.Pool;

  /** 로그인한 사용자(또는 anon)로 함수를 부르는 rpc */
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
  const newUser = async () => {
    const id = uuid();
    await pool.query('insert into auth.users (id) values ($1)', [id]);
    return id;
  };

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    // 일반 Postgres면 Supabase의 auth 스키마를 흉내 낸다 (로컬 Supabase에는 이미 있음)
    const { rows } = await pool.query("select to_regprocedure('auth.uid()') is not null as ok");
    if (!rows[0].ok) await pool.query(readFileSync(new URL('test/auth_stub.sql', root), 'utf8'));
    await pool.query(readFileSync(new URL('migrations/0001_sync.sql', root), 'utf8'));
    await pool.query(readFileSync(new URL('migrations/0001_sync.sql', root), 'utf8')); // 다시 실행해도 안전
  });
  afterAll(async () => pool?.end());

  it('두 기기가 같은 계정으로 노트를 주고받는다', async () => {
    const server = new RpcSyncServer(as(await newUser()));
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
    expect(got.content).toEqual(note(ng, '첫 노트', nbg).content);

    b.edit('note', ng, { title: '고친 제목' });
    await runSync(b, server);
    const ra = await runSync(a, server);
    expect(ra.received).toBe(1);
    expect(((await a.get('note', ng)) as Note).title).toBe('고친 제목');
  });

  it('양쪽에서 고치면 서버본을 두고 로컬본은 충돌 사본으로 남긴다', async () => {
    const server = new RpcSyncServer(as(await newUser()));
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
    const server = new RpcSyncServer(as(await newUser()));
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
    const server = new RpcSyncServer(as(await newUser()));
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
    await runSync(a, new RpcSyncServer(as(u1)));

    const other = new MemorySyncStore();
    expect((await runSync(other, new RpcSyncServer(as(u2)))).received).toBe(0);
    // 같은 guid로 올려도 u1의 노트는 그대로
    await new RpcSyncServer(as(u2)).upload('note', note(ng, '덮어쓰기', nbg), 0);
    const check = new MemorySyncStore();
    await runSync(check, new RpcSyncServer(as(u1)));
    expect(((await check.get('note', ng)) as Note).title).toBe('비밀');
    // u2가 지워도 u1의 노트는 남는다
    await new RpcSyncServer(as(u2)).expunge('note', ng);
    const check2 = new MemorySyncStore();
    await runSync(check2, new RpcSyncServer(as(u1)));
    expect(await check2.get('note', ng)).toBeDefined();

    // 테이블 직접 읽기는 자기 행만, 직접 쓰기는 거부
    const c = await pool.connect();
    try {
      await c.query('begin');
      await c.query("select set_config('request.jwt.claim.sub', $1, true)", [u1]);
      await c.query('set local role authenticated');
      const rows = await c.query('select user_id from public.sync_entities');
      expect(rows.rows.length).toBe(2);
      expect(rows.rows.every((r) => r.user_id === u1)).toBe(true);
      await expect(c.query("insert into public.sync_entities values ($1, 'note', $2, 1, '{}')", [u1, uuid()])).rejects.toThrow();
    } finally {
      await c.query('rollback');
      c.release();
    }
  });

  it('로그인하지 않으면 함수를 부를 수 없다', async () => {
    await expect(new RpcSyncServer(as(null)).getSyncState()).rejects.toThrow();
  });

  it('동시에 올려도 USN이 겹치지 않는다', async () => {
    const server = new RpcSyncServer(as(await newUser()));
    const nbg = uuid();
    const results = await Promise.all(Array.from({ length: 10 }, () => server.upload('note', note(uuid(), 'x', nbg), 0)));
    const usns = results.map((r) => (r.ok ? r.usn : -1)).sort((x, y) => x - y);
    expect(usns).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect((await server.getSyncState()).updateCount).toBe(10);
  });
});
