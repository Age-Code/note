// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { NoteDB } from './db';
import { createRepo, clearLocalData, pendingChanges } from './repo';
import { fetchMyFile, gcLocalFiles, storeFile, uploadPendingFiles } from './files';
import { enexNoteChunks, enexPartBase, importEnex, importEnexChunks, notesToEnex } from './enexIO';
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

  it('첨부 하나를 서버가 거절해도 나머지는 올리고, 개수를 정해 올릴 수 있다', async () => {
    const hs = await Promise.all(['a1', 'b2', 'c3'].map((x) => storeFile(bytes(x), 'image/png', 0, db)));
    for (const h of hs) await repo.createNote(undefined, { content: imageDoc(h) });
    const { api, puts } = fakeApi();
    const put = api.put.bind(api);
    const [bad] = [...hs].sort();
    api.put = async (h, ...x) => { if (h === bad) throw Object.assign(new Error('너무 큼'), { status: 413 }); return put(h, ...x); };
    await expect(uploadPendingFiles(api, db)).rejects.toThrow('너무 큼');
    expect(puts).toHaveLength(2);
    expect((await db.files.get(bad))!.uploaded).toBe(0);
    const d = fakeApi();
    expect(await uploadPendingFiles(d.api, db, 0)).toBe(0);
    expect(await uploadPendingFiles(d.api, db, 1)).toBe(1);
  });

  it('첨부 하나만 자꾸 끊겨도 뒤의 것은 올리고, 잇따라 끊기면 멈춘다', async () => {
    const hs = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((x) => storeFile(bytes(x), 'image/png', 0, db)));
    for (const h of hs) await repo.createNote(undefined, { content: imageDoc(h) });
    const { api, puts } = fakeApi();
    const put = api.put.bind(api);
    const drop = () => Object.assign(new Error('연결 끊김'), { status: 0 });
    const [first] = [...hs].sort();
    api.put = async (h, ...x) => { if (h === first) throw drop(); return put(h, ...x); };
    await expect(uploadPendingFiles(api, db)).rejects.toThrow('연결 끊김');
    expect(puts).toHaveLength(4);
    let tries = 0;
    await db.files.toCollection().modify({ uploaded: 0 });
    const off = fakeApi().api;
    off.put = async () => { tries++; throw drop(); };
    await expect(uploadPendingFiles(off, db)).rejects.toThrow('연결 끊김');
    expect(tries).toBe(3);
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
    expect(r).toMatchObject({ notebookName: '내 여행', notes: 2, files: 1, tasks: 0, skippedFiles: 0 });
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

  it('조금씩 읽어도 같고, 작업을 노트에 이어 만든다', async () => {
    const withTask = `<?xml version="1.0"?><en-export><note><title>할 일 노트</title>
      <content><![CDATA[<en-note><div>위</div><div style="--en-task-group:true;--en-id:g1;"></div></en-note>]]></content>
      <task><title>장보기</title><taskStatus>open</taskStatus><sortWeight>B</sortWeight><taskGroupNoteLevelID>g1</taskGroupNoteLevelID><taskFlag>true</taskFlag></task>
      <task><title>청소</title><taskStatus>completed</taskStatus><statusUpdated>20260101T000000Z</statusUpdated><sortWeight>A</sortWeight><taskGroupNoteLevelID>g1</taskGroupNoteLevelID></task>
    </note>` + enex.slice(enex.indexOf('<note>'));
    // 일부러 아주 잘게(7글자씩) 나눠 '</note>' 경계가 조각 사이에 걸리게 한다
    const pieces = withTask.match(/[\s\S]{1,7}/g)!;
    const r = await importEnexChunks(pieces, '조각.enex', db);
    expect(r).toMatchObject({ notebookName: '조각', notes: 3, files: 1, tasks: 2 });
    const note = (await db.notes.where('notebookGuid').equals(r.notebookGuid).toArray()).find((n) => n.title === '할 일 노트')!;
    const tasks = await db.tasks.where('noteGuid').equals(note.guid).sortBy('order');
    expect(tasks.map((t) => [t.title, !!t.completed, t.flagged])).toEqual([['청소', true, false], ['장보기', false, true]]);
    const lines = (note.content as { content: { type: string; attrs?: { guid: string } }[] }).content.filter((b) => b.type === 'noteTask');
    expect(lines.map((l) => l.attrs!.guid)).toEqual(tasks.map((t) => t.guid));
  });

  it('어떤 크기로 나눠 읽어도 노트를 똑같이 자른다', async () => {
    const xml = '<?xml version="1.0"?>\n<en-export a="1">\n<note><title>가</title></note>\n<note><title>나</title><content><![CDATA[<en-note>x</en-note>]]></content></note><note><title>다</title></note>\n</en-export>';
    const want = ['<note><title>가</title></note>', '<note><title>나</title><content><![CDATA[<en-note>x</en-note>]]></content></note>', '<note><title>다</title></note>'];
    for (let size = 1; size <= 12; size++) {
      const got: string[] = [];
      for await (const n of enexNoteChunks(xml.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g'))!)) got.push(n);
      expect(got, `${size}글자씩`).toEqual(want);
    }
  });

  it('큰 첨부가 든 노트도 조각 수에 비례한 시간에 자른다', async () => {
    // 예전에는 조각마다 앞부분 전체를 다시 훑어 40 MB 노트에 수 초~수십 초 걸렸다
    const big = 'A'.repeat(40 * 1024 * 1024);
    const xml = `<en-export><note><title>큰</title><resource><data>${big}</data></resource></note><note><title>작은</title></note></en-export>`;
    function* pieces() { for (let i = 0; i < xml.length; i += 65536) yield xml.slice(i, i + 65536); }
    const t = performance.now();
    const sizes: number[] = [];
    for await (const n of enexNoteChunks(pieces())) sizes.push(n.length);
    expect(sizes).toEqual([big.length + '<note><title>큰</title><resource><data></data></resource></note>'.length, '<note><title>작은</title></note>'.length]);
    expect(performance.now() - t).toBeLessThan(3000);
  });

  it('ENEX가 아니면 노트북을 만들지 않는다', async () => {
    const before = await db.notebooks.count();
    await expect(importEnex('<html><body>x</body></html>', 'x.enex', db)).rejects.toThrow(/ENEX/);
    expect(await db.notebooks.count()).toBe(before);
  });

  it('깨진 노트 하나는 건너뛰고 나머지를 가져온다', async () => {
    const r2 = await importEnex(enex.replace('<note><title>둘째</title>', '<note><title>깨짐</title><x y=></note><note><title>둘째</title>'), '깨짐2.enex', db);
    expect(r2).toMatchObject({ notes: 2, skippedNotes: 1 });
  });

  it('나눠 내보낸 파일 이름', () => {
    expect(enexPartBase('업무 (2).enex')).toBe('업무');
    expect(enexPartBase('업무_3.enex')).toBe('업무');
    expect(enexPartBase('업무.enex')).toBe('업무');
  });
});
