// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { NoteDB } from './db';
import { createRepo, clearLocalData, pendingChanges } from './repo';
import { fetchMyFile, gcLocalFiles, storeFile, uploadPendingFiles } from './files';
import { importEnex, notesToEnex } from './enexIO';
import { FileApi } from '../core/fileApi';
import { md5Bytes } from '../core/files';
import { bytesToBase64, parseEnex } from '../core/enex';
import type { BinHttp, Http } from '../core/api';

/** 서버 흉내: 해시 → 내용 */
function fakeApi() {
  const store = new Map<string, { data: ArrayBuffer; mime: string }>();
  const puts: string[] = [];
  const http: Http = async (_m, path, body) => {
    if (path === '/api/files/missing') return { missing: (body as { hashes: string[] }).hashes.filter((h) => !store.has(h)) };
    throw new Error(`unexpected ${path}`);
  };
  const bin: BinHttp = {
    async put(path, data, mime) {
      const h = path.split('/').pop()!;
      const buf = data instanceof Uint8Array ? data.slice().buffer : data;
      if (md5Bytes(buf) !== h) throw new Error('hash mismatch');
      puts.push(h);
      store.set(h, { data: buf, mime });
    },
    async get(path) {
      return store.get(path.split('/').pop()!) ?? null;
    },
  };
  return { api: new FileApi(http, bin), store, puts };
}

const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer;
const imageDoc = (hash: string) => ({ type: 'doc', content: [{ type: 'image', attrs: { hash, mime: 'image/png', fileName: 'a.png', size: 3 } }] });

let db: NoteDB;
let repo: ReturnType<typeof createRepo>;
beforeEach(() => {
  db = new NoteDB(`f-${Math.random()}`);
  repo = createRepo(db);
});

describe('첨부 파일 (이 기기)', () => {
  it('같은 내용은 한 번만 저장하고, 노트에 든 것만 올린다', async () => {
    const a = await storeFile(bytes('aaa'), 'image/png', 0, db);
    expect(await storeFile(bytes('aaa'), 'image/png', 0, db)).toBe(a);
    const orphan = await storeFile(bytes('not used'), 'text/plain', 0, db);
    expect(await db.files.count()).toBe(2);

    const n = await repo.createNote(undefined, { content: imageDoc(a) });
    expect(n.resources?.map((r) => r.hash)).toEqual([a]);
    // 노트 + 노트북 + 아직 안 올린 첨부 1개
    expect(await pendingChanges(db)).toBe(3);

    const { api, puts } = fakeApi();
    expect(await uploadPendingFiles(api, db)).toBe(1);
    expect(puts).toEqual([a]);
    expect((await db.files.get(a))!.uploaded).toBe(1);
    expect((await db.files.get(orphan))!.uploaded).toBe(0);
    expect(await uploadPendingFiles(api, db)).toBe(0);
  });

  it('다른 기기의 첨부는 서버에서 받아 저장한다', async () => {
    const { api, store } = fakeApi();
    const h = md5Bytes(bytes('remote'));
    store.set(h, { data: bytes('remote'), mime: 'image/png' });
    expect(await fetchMyFile(h, null, db)).toBeNull();
    const f = await fetchMyFile(h, api, db);
    expect(new TextDecoder().decode(f!.data)).toBe('remote');
    expect((await db.files.get(h))!.uploaded).toBe(1);
    expect(await fetchMyFile('0'.repeat(32), api, db)).toBeNull();
  });

  it('어느 노트에도 없는 오래된 파일은 정리, 로그아웃하면 비운다', async () => {
    const used = await storeFile(bytes('used'), 'image/png', 0, db);
    const orphan = await storeFile(bytes('orphan'), 'image/png', 0, db);
    const n = await repo.createNote(undefined, { content: imageDoc(used) });
    expect(await gcLocalFiles(db)).toBe(0); // 막 넣은 것은 남긴다
    expect(await gcLocalFiles(db, -1)).toBe(1);
    expect(await db.files.get(orphan)).toBeUndefined();
    await repo.trashNote(n.guid);
    expect(await gcLocalFiles(db, -1)).toBe(0); // 휴지통 노트의 첨부는 남긴다
    await clearLocalData(db);
    expect(await db.files.count()).toBe(0);
  });
});

describe('ENEX 가져오기·내보내기 (저장소)', () => {
  const pic = new Uint8Array([1, 2, 3, 4]);
  const hash = md5Bytes(pic);
  const enex = `<?xml version="1.0" encoding="UTF-8"?><en-export>
    <note><title>첫 노트</title><created>20260101T000000Z</created><tag>여행</tag><tag>사진,모음</tag>
      <content><![CDATA[<en-note><div>본문</div><en-media hash="${hash}" type="image/png"/></en-note>]]></content>
      <resource><data encoding="base64">${bytesToBase64(pic)}</data><mime>image/png</mime><resource-attributes><file-name>p.png</file-name></resource-attributes></resource>
    </note>
    <note><title>둘째</title><tag>여행</tag><content><![CDATA[<en-note>두 번째</en-note>]]></content></note>
  </en-export>`;

  it('새 노트북에 노트·태그·첨부를 넣고, 다시 내보낼 수 있다', async () => {
    await repo.createTag('여행');
    const r = await importEnex(enex, '내 여행.enex', db);
    expect(r).toMatchObject({ notebookName: '내 여행', notes: 2, files: 1 });
    const again = await importEnex(enex, '내 여행.enex', db);
    expect(again.notebookName).toBe('내 여행 (2)');

    const notes = await db.notes.where('notebookGuid').equals(r.notebookGuid).toArray();
    expect(notes.map((n) => n.title).sort()).toEqual(['둘째', '첫 노트']);
    const first = notes.find((n) => n.title === '첫 노트')!;
    expect(first.created).toBe(Date.UTC(2026, 0, 1));
    expect(first.attributes.source).toBe('enex.import');
    expect(first.resources?.[0]).toMatchObject({ hash, fileName: 'p.png' });
    const tagNames = (await db.tags.toArray()).map((t) => t.name).sort();
    expect(tagNames).toEqual(['사진 모음', '여행']); // 쉼표는 태그 이름에 못 쓰므로 공백으로, 기존 태그는 다시 씀
    expect(new Uint8Array((await db.files.get(hash))!.data)).toEqual(pic);

    const back = parseEnex(await notesToEnex([first.guid], db));
    expect(back[0].title).toBe('첫 노트');
    expect(back[0].tags.sort()).toEqual(['사진 모음', '여행']);
    expect(back[0].resources[0].hash).toBe(hash);
  });
});
