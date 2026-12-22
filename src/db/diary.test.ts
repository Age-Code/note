// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { NoteDB } from './db';
import { convertToDiary, createDiary, importJourneyZip, listDiaries, newPhotoMetas, updateDiary, clearDiary } from './diary';
import { createRepo } from './repo';
import { parseJourneyEntry } from '../core/journey';
import { autoTitle, noteTitle, parseInterimNote, suggestFromPhotos, throwbacks, weatherLine, type DiaryNote } from '../core/diary';
import { md5Bytes } from '../core/files';

let d: NoteDB;
beforeEach(async () => {
  d = new NoteDB(`diary-${Math.random()}`);
  await d.open();
});

const chunksOf = (bytes: Uint8Array, size = 1000) => async function* () {
  for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size);
};

/** 촬영 시각·GPS가 든 아주 작은 JPEG (EXIF만) */
function jpegWithGps(lat: number, lng: number, dt: string): Uint8Array {
  const b: number[] = [];
  const u16 = (v: number) => b.push((v >> 8) & 255, v & 255);
  const u32 = (v: number) => b.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  const rat = (v: number) => { u32(Math.round(v * 10000)); u32(10000); };
  // TIFF: IFD0(2) @8 → Exif @38 (1) → GPS @56 (4) → 값 @110
  b.push(0x4d, 0x4d, 0, 0x2a); u32(8);
  u16(2); u16(0x8769); u16(4); u32(1); u32(38); u16(0x8825); u16(4); u32(1); u32(56); u32(0);
  u16(1); u16(0x9003); u16(2); u32(20); u32(110); u32(0);
  u16(4);
  u16(1); u16(2); u32(2); b.push(78, 0, 0, 0);
  u16(2); u16(5); u32(3); u32(130);
  u16(3); u16(2); u32(2); b.push(69, 0, 0, 0);
  u16(4); u16(5); u32(3); u32(154);
  u32(0);
  b.push(...[...dt].map((c) => c.charCodeAt(0)), 0);
  rat(lat); rat(0); rat(0);
  rat(lng); rat(0); rat(0);
  const app1 = [0x45, 0x78, 0x69, 0x66, 0, 0, ...b];
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1, 0xff, 0xd9]);
}

describe('일기', () => {
  it('만들기·고치기·목록·되돌리기', async () => {
    const n = await createDiary({ occurredAt: Date.UTC(2026, 11, 21, 3) }, d);
    const nb = await d.notebooks.get(n.notebookGuid);
    expect(nb?.name).toBe('일기');
    await updateDiary(n.guid, { placeName: '포항 장성동', lat: 36.07, lng: 129.36, people: ['아내', ' 아내', '@아들'] }, d);
    const [got] = await listDiaries(d);
    expect(got.diary).toMatchObject({ placeName: '포항 장성동', people: ['아내', '아들'] });
    expect(got.attributes.placeName).toBe('포항 장성동');
    expect(got.dirty).toBe(true);
    await updateDiary(n.guid, { placeName: undefined }, d);
    expect('placeName' in (await d.notes.get(n.guid))!.diary!).toBe(false);
    // 같은 노트북을 다시 쓴다
    const m = await createDiary({}, d);
    expect(m.notebookGuid).toBe(n.notebookGuid);
    await clearDiary(m.guid, d);
    expect((await d.notes.get(m.guid))!.diary).toBeUndefined();
  });

  it('본문에서 지운 사진의 촬영 정보는 같이 지운다', async () => {
    const n = await createDiary({ occurredAt: 1 }, d);
    const img = (h: string) => ({ type: 'image', attrs: { hash: h, mime: 'image/jpeg' } });
    const a = 'a'.repeat(32), b = 'b'.repeat(32);
    await createRepo(d).updateNoteContent(n.guid, { type: 'doc', content: [img(a), img(b)] });
    await updateDiary(n.guid, { photos: { [a]: { lat: 36, lng: 129 }, [b]: { t: 5 } }, seen: [a, b] }, d);
    await createRepo(d).updateNoteContent(n.guid, { type: 'doc', content: [img(b)] });
    expect((await d.notes.get(n.guid))!.diary).toEqual({ occurredAt: 1, photos: { [b]: { t: 5 } }, seen: [b] });
    await createRepo(d).updateNoteContent(n.guid, { type: 'doc', content: [] });
    expect((await d.notes.get(n.guid))!.diary).toEqual({ occurredAt: 1 });
  });

  it('임시 양식 노트를 일기로', async () => {
    const r = parseInterimNote('2026-12-21 포항', '장소: 포항 장성동 / 날씨: 맑음 3°C / 동행: 아내, 아들', 0);
    expect(r.dropFirstLine).toBe(true);
    expect(r.diary).toMatchObject({ placeName: '포항 장성동', people: ['아내', '아들'], weather: { code: 0, tempC: 3, text: '맑음' } });
    expect(new Date(r.diary.occurredAt).getDate()).toBe(21);
    expect(weatherLine(r.diary.weather)).toBe('☀️ 맑음 3°C');
    expect(parseInterimNote('제주 여행', '그냥 본문', 5).diary).toEqual({ occurredAt: 5 });
    expect(parseInterimNote('x', '날씨: 대체로 맑음', 5).diary.weather?.code).toBe(1);

    const nbGuid = (await d.notebooks.add({ guid: 'nb', name: '노트', stack: null, isDefault: true, created: 0, updated: 0, usn: 0, dirty: true })) as string;
    await d.notes.add({
      guid: 'n1', notebookGuid: nbGuid, title: '2026-12-21 포항', content: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: '장소: 포항 장성동 / 동행: 아내' }] }, { type: 'paragraph', content: [{ type: 'text', text: '바다를 봤다' }] }] },
      contentText: '', contentHash: '', contentLength: 0, created: 1, updated: 1, deleted: null, active: true, tagGuids: [], attributes: {}, hasTodo: false, hasCheckedTodo: false, hasUncheckedTodo: false, usn: 0, dirty: false,
    });
    await convertToDiary('n1', d);
    const n = (await d.notes.get('n1'))!;
    expect(n.diary).toMatchObject({ placeName: '포항 장성동', people: ['아내'] });
    expect(n.contentText).toContain('바다를 봤다');
    expect(n.contentText).not.toContain('장소:');
    expect(autoTitle(n.diary!)).toMatch(/^2026-12-21 포항 장성동$/);
  });

  it('묻는 사이 사용자가 바꾼 값은 덮지 않는다', async () => {
    const n = await createDiary({ lat: 36, lng: 129 }, d);
    await updateDiary(n.guid, { placeName: '직접 쓴 곳' }, d);
    await updateDiary(n.guid, { placeName: '늦게 온 답' }, d, (x) => !x.placeName);
    expect((await d.notes.get(n.guid))!.diary!.placeName).toBe('직접 쓴 곳');
  });

  it('일기를 복제하면 일기로 남는다 (가져온 표시만 뺀다)', async () => {
    const n = await createDiary({ occurredAt: 1000, placeName: '포항', importKey: 'journey:z' }, d);
    const c = (await createRepo(d).duplicateNote(n.guid))!;
    expect(c.diary).toMatchObject({ occurredAt: 1000, placeName: '포항' });
    expect(c.diary!.importKey).toBeUndefined();
  });

  it('노트 이름: 제목 없는 일기는 날짜와 장소', () => {
    expect(noteTitle({ title: '제목', diary: { occurredAt: 0 } })).toBe('제목');
    expect(noteTitle({ title: '', diary: { occurredAt: new Date(2026, 11, 21, 9).getTime(), placeName: '포항' } })).toBe('2026-12-21 포항');
    expect(noteTitle({ title: '' })).toBe('제목 없음');
  });

  it('사진 촬영 정보로 제안', async () => {
    const jpg = jpegWithGps(36.5, 127.25, '2026:12:20 10:00:00');
    const hash = md5Bytes(jpg.slice().buffer);
    await d.files.add({ hash, data: jpg.slice().buffer, mime: 'image/jpeg', size: jpg.length, uploaded: 0, created: 0 });
    const n = await createDiary({ occurredAt: Date.now() }, d);
    const note = { ...n, content: { type: 'doc', content: [{ type: 'image', attrs: { hash } }] } } as DiaryNote;
    const { hashes, metas } = await newPhotoMetas(note, d);
    expect(hashes).toEqual([hash]);
    expect(metas[hash]).toMatchObject({ lat: 36.5, lng: 127.25, t: new Date(2026, 11, 20, 10).getTime() });
    const s = suggestFromPhotos(note.diary, Object.values(metas));
    expect(s).toEqual({ occurredAt: new Date(2026, 11, 20, 10).getTime(), lat: 36.5, lng: 127.25 });
    expect(suggestFromPhotos({ occurredAt: new Date(2026, 11, 20, 10, 5).getTime(), lat: 1, lng: 2 }, Object.values(metas))).toBeNull();
    expect((await newPhotoMetas({ ...note, diary: { ...note.diary, seen: [hash] } }, d)).hashes).toEqual([]);
  });

  it('몇 년 전 오늘', () => {
    const mk = (y: number, m: number, day: number) => ({ diary: { occurredAt: new Date(y, m, day, 9).getTime() } });
    const now = new Date(2026, 11, 21, 12).getTime();
    const list = [mk(2024, 11, 21), mk(2025, 11, 21), mk(2026, 11, 21), mk(2025, 11, 20)];
    expect(throwbacks(list, now).map((x) => x.years)).toEqual([1, 2]);
  });
});

describe('Journey 가져오기', () => {
  const entry = (id: string, extra: Record<string, unknown> = {}) => ({
    id, date_journal: Date.UTC(2023, 6, 1, 2), date_modified: Date.UTC(2023, 6, 2), timezone: 'Asia/Seoul',
    text: '<p>성산일출봉에 올랐다.</p><p><b>바람</b>이 셌다.</p>', type: 'html', address: '제주 성산읍',
    lat: 33.458, lon: 126.942, weather: { id: 800, degree_c: 27.4, description: 'clear sky', icon: '01d', place: 'Seongsan' },
    photos: [`${id}-a.jpg`], tags: ['여행', '@엄마'], mood: 4, ...extra,
  });

  it('항목 읽기: 위치 없음 표시·날씨 없음 표시는 버린다', () => {
    const e = parseJourneyEntry(entry('x1'))!;
    expect(e.diary).toMatchObject({ importKey: 'journey:x1', lat: 33.458, lng: 126.942, placeName: '제주 성산읍', weather: { code: 0, tempC: 27.4, source: 'journey' }, mood: 4, people: ['엄마'] });
    expect(e.tags).toEqual(['여행']);
    expect(e.doc.content?.length).toBe(2);
    const none = parseJourneyEntry(entry('x2', { lat: 1.7976931348623157e308, lon: 1.7976931348623157e308, weather: { id: -1, degree_c: 1.7976931348623157e308 }, text: '그냥 글\n둘째 줄', type: 'markdown', address: '' }))!;
    expect(none.diary.lat).toBeUndefined();
    expect(none.diary.weather).toBeUndefined();
    expect(none.doc.content?.length).toBe(2);
    expect(parseJourneyEntry({ date_journal: 'x', text: '' })).toBeNull();
  });

  it('ZIP: 사진까지 옮기고, 두 번 가져와도 겹치지 않는다', async () => {
    const photo = jpegWithGps(33.5, 126.5, '2023:07:01 11:00:00');
    const zip = zipSync({
      'j1.json': strToU8(JSON.stringify(entry('j1'))),
      'j2.json': strToU8(JSON.stringify(entry('j2', { lat: 1.7976931348623157e308, lon: 1.7976931348623157e308, photos: ['j2-a.jpg', 'gone.jpg'], tags: ['여행'] }))),
      'j1-a.jpg': photo,
      'media/j2-a.jpg': photo,
      'readme.txt': strToU8('hi'),
    });
    const r = await importJourneyZip(chunksOf(zip, 777), d);
    expect(r).toEqual({ entries: 2, photos: 2, skippedDuplicates: 0, missingPhotos: 1, skippedFiles: 0 });
    const list = await listDiaries(d);
    expect(list).toHaveLength(2);
    const j2 = list.find((n) => n.diary.importKey === 'journey:j2')!;
    // 위치 없는 항목은 사진 GPS로
    expect(j2.diary).toMatchObject({ lat: 33.5, lng: 126.5 });
    expect(j2.resources?.length).toBe(1);
    expect(await d.files.count()).toBe(1); // 같은 사진은 한 번만 저장
    const tags = await d.tags.toArray();
    expect(tags.map((t) => t.name)).toEqual(['여행']);
    expect(list.every((n) => n.tagGuids.length === 1)).toBe(true);
    expect(list[0].created).toBe(Date.UTC(2023, 6, 1, 2));

    const again = await importJourneyZip(chunksOf(zip), d);
    expect(again).toMatchObject({ entries: 0, skippedDuplicates: 2 });
    expect(await d.notes.count()).toBe(2);
  });

  it('사진이 많고 커도 멈추지 않는다 (앞 파일의 뒷부분이 아직 안 왔을 때)', async () => {
    const files: Record<string, Uint8Array> = {};
    for (let i = 0; i < 12; i++) {
      const p = new Uint8Array(300_000);
      for (let k = 0; k < p.length; k++) p[k] = (k * 31 + i * 7 + (k >> 8)) & 255;
      files[`k${i}-a.jpg`] = p;
      files[`k${i}.json`] = strToU8(JSON.stringify(entry(`k${i}`)));
    }
    const r = await importJourneyZip(chunksOf(zipSync(files, { level: 0 }), 64 * 1024), d);
    expect(r).toMatchObject({ entries: 12, photos: 12, missingPhotos: 0 });
  }, 15_000);

  it('대소문자만 다른 태그는 하나로, 같은 항목이 ZIP에 두 번 있어도 한 번만', async () => {
    const r = await importJourneyZip(chunksOf(zipSync({
      'a.json': strToU8(JSON.stringify(entry('a', { photos: [], tags: ['Trip', 'trip'] }))),
      'b/a.json': strToU8(JSON.stringify(entry('a', { photos: [], tags: ['TRIP'] }))),
    })), d);
    expect(r).toMatchObject({ entries: 1, skippedDuplicates: 1 });
    expect(await d.tags.count()).toBe(1);
  });

  it('Journey ZIP이 아니면 알려 준다', async () => {
    await expect(importJourneyZip(chunksOf(zipSync({ 'a.txt': strToU8('x') })), d)).rejects.toThrow(/Journey 항목을 찾지 못했습니다/);
    await expect(importJourneyZip(chunksOf(strToU8('not a zip at all')), d)).rejects.toThrow();
  });
});
