/**
 * 일기 저장 (이 기기 IndexedDB). 일기도 노트라 동기화는 노트와 같이 된다:
 * 서버가 꺼져 있어도 여기 먼저 저장하고, 연결되면 올린다.
 */
import type { UnzipFile } from 'fflate';
import { db as defaultDb, type NoteDB } from './db';
import { createRepo, repo as defaultRepo } from './repo';
import { storeFile } from './files';
import { DIARY_NOTEBOOK, cleanPeople, hasCoords, imageHashes, parseInterimNote, type DiaryInfo, type DiaryNote, type PhotoMeta } from '../core/diary';
import { readPhotoMeta } from '../core/exif';
import { photoMetaOf } from './photoMeta';
import { guessMime, IMAGE_NODE, isImageMime } from '../core/files';
import { isJourneyEntry, parseJourneyEntry, photoLookup, type JourneyEntry } from '../core/journey';
import { LIMITS } from '../core/limits';
import type { PMNode } from '../core/enex';
import type { Guid, Note } from '../core/types';

const repoOf = (d: NoteDB) => (d === defaultDb ? defaultRepo : createRepo(d));

/** '일기' 노트북 (없으면 만든다). 동행에게 노트북째 공유하면 공유 저널이 된다 */
export async function ensureDiaryNotebook(d: NoteDB = defaultDb): Promise<Guid> {
  const all = await d.notebooks.toArray();
  const hit = all.find((n) => n.name === DIARY_NOTEBOOK);
  if (hit) return hit.guid;
  return (await repoOf(d).createNotebook(DIARY_NOTEBOOK)).guid;
}

export async function createDiary(init: Partial<DiaryInfo> = {}, d: NoteDB = defaultDb): Promise<Note> {
  const nb = await ensureDiaryNotebook(d);
  return repoOf(d).createNote(nb, { diary: { occurredAt: Date.now(), ...init }, attributes: { source: 'diary' } });
}

/** 일기 칸 고치기 (넘긴 칸만 바뀐다. undefined는 지움) */
export async function updateDiary(guid: Guid, patch: Partial<DiaryInfo>, d: NoteDB = defaultDb): Promise<void> {
  await d.transaction('rw', d.notes, async () => {
    const n = await d.notes.get(guid);
    if (!n?.diary) return;
    const next: DiaryInfo = { ...n.diary, ...patch };
    for (const k of Object.keys(next) as (keyof DiaryInfo)[]) if (next[k] === undefined) delete next[k];
    if (next.people) next.people = cleanPeople(next.people);
    // 장소 이름은 노트 속성에도 둔다 (ENEX 내보내기·다른 앱이 읽는 칸)
    const attributes = { ...n.attributes, placeName: next.placeName || undefined, subjectDate: next.occurredAt };
    await d.notes.update(guid, { diary: next, attributes, updated: Date.now(), dirty: true });
  });
}

/** 보통 노트를 일기로 (임시 양식 '2026-12-21 포항' + '장소: … / 날씨: … / 동행: …'을 읽어 칸을 채운다) */
export async function convertToDiary(guid: Guid, d: NoteDB = defaultDb, o: { /** 첫 줄 지우기는 화면 편집기가 한다 */ keepContent?: boolean } = {}): Promise<boolean> {
  const n = await d.notes.get(guid);
  if (!n || n.diary) return false;
  const doc = (n.content ?? { type: 'doc', content: [] }) as PMNode;
  const first = doc.content?.[0];
  const firstText = first ? (first.content ?? []).map((c) => c.text ?? '').join('') : '';
  const { diary, dropFirstLine } = parseInterimNote(n.title, firstText, n.created);
  const content = dropFirstLine ? { ...doc, content: doc.content!.slice(1) } : doc;
  if (dropFirstLine && !o.keepContent) await repoOf(d).updateNoteContent(guid, content);
  await d.notes.update(guid, { diary, attributes: { ...n.attributes, placeName: diary.placeName, subjectDate: diary.occurredAt }, updated: Date.now(), dirty: true });
  return dropFirstLine;
}

/** 일기 칸을 떼어 보통 노트로 */
export async function clearDiary(guid: Guid, d: NoteDB = defaultDb): Promise<void> {
  const n = await d.notes.get(guid);
  if (!n?.diary) return;
  const { diary: _drop, ...rest } = n;
  await d.notes.put({ ...rest, updated: Date.now(), dirty: true });
}

export async function listDiaries(d: NoteDB = defaultDb): Promise<DiaryNote[]> {
  const out = (await d.notes.filter((n) => n.active && !!n.diary).toArray()) as DiaryNote[];
  return out.sort((a, b) => b.diary.occurredAt - a.diary.occurredAt);
}

// ── 사진 촬영 정보 ─────────────────────────────────────────────

/** 일기 본문의 새 사진들(아직 안 본 것)의 촬영 정보 */
export async function newPhotoMetas(n: DiaryNote, d: NoteDB = defaultDb): Promise<{ hashes: string[]; metas: Record<string, PhotoMeta> }> {
  const seen = new Set(n.diary.seen ?? []);
  const hashes = imageHashes(n.content).filter((h) => !seen.has(h));
  const metas: Record<string, PhotoMeta> = {};
  for (const h of hashes) {
    const m = await photoMetaOf(h, d);
    if (m.t || hasCoords(m)) metas[h] = m;
  }
  return { hashes, metas };
}

// ── Journey 가져오기 ─────────────────────────────────────────

export interface JourneyImportResult {
  entries: number;
  photos: number;
  skippedDuplicates: number;
  missingPhotos: number;
  skippedFiles: number;
}

type Chunks = () => AsyncIterable<Uint8Array>;

/** ZIP을 흘려 읽으며, 고른 파일만 통째로 받는다 (사진은 한 장씩만 메모리에) */
async function scanZip(chunks: Chunks, want: (name: string) => boolean, onFile: (name: string, data: Uint8Array) => Promise<void>): Promise<string[]> {
  const names: string[] = [];
  const pending: Promise<void>[] = [];
  let failure: unknown = null;
  // ZIP 읽기는 가져올 때만 받는다
  const { Unzip, UnzipInflate } = await import('fflate');
  const uz = new Unzip((f: UnzipFile) => {
    names.push(f.name);
    if (f.name.endsWith('/') || !want(f.name)) return;
    const parts: Uint8Array[] = [];
    let size = 0;
    let done!: () => void;
    pending.push(new Promise<void>((r) => (done = r)));
    f.ondata = (err, chunk, final) => {
      if (err) { failure = err; done(); return; }
      size += chunk.length;
      if (size <= LIMITS.RESOURCE_SIZE_MAX + 1024 * 1024) parts.push(chunk);
      if (!final) return;
      const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      onFile(f.name, size > all.length ? new Uint8Array() : all).then(done, (e) => { failure = e; done(); });
    };
    f.start();
  });
  uz.register(UnzipInflate);
  let prev: Uint8Array | null = null;
  for await (const c of chunks()) {
    if (prev) uz.push(prev, false);
    prev = c;
    // 너무 많이 쌓이지 않게 저장이 따라오길 기다린다
    if (pending.length > 4) { await Promise.all(pending); pending.length = 0; }
  }
  uz.push(prev ?? new Uint8Array(), true);
  await Promise.all(pending);
  if (failure) throw failure instanceof Error ? failure : new Error('ZIP 파일을 읽지 못했습니다.');
  return names;
}

export class JourneyError extends Error {}

/**
 * Journey ZIP → 일기. 이미 가져온 항목(같은 Journey id)은 건너뛴다.
 * 1) JSON만 읽어 항목을 모으고 2) 다시 읽으며 쓰는 사진만 저장한 뒤 3) 일기를 만든다.
 */
export async function importJourneyZip(chunks: Chunks, d: NoteDB = defaultDb, onProgress?: (msg: string) => void): Promise<JourneyImportResult> {
  const entries: JourneyEntry[] = [];
  const dec = new TextDecoder();
  let names: string[];
  try {
    names = await scanZip(chunks, (n) => /\.json$/i.test(n) && !n.split('/').pop()!.startsWith('.'), async (name, data) => {
      try {
        const o = JSON.parse(dec.decode(data));
        for (const one of Array.isArray(o) ? o : [o]) {
          if (!isJourneyEntry(one)) continue;
          const e = parseJourneyEntry(one, name.split('/').pop()!);
          if (e) entries.push(e);
        }
      } catch {
        // JSON이 아닌 파일은 건너뛴다
      }
    });
  } catch (e) {
    throw new JourneyError(`ZIP 파일을 읽지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!entries.length) throw new JourneyError('Journey 항목을 찾지 못했습니다. Journey 앱의 "ZIP으로 내보내기" 파일인지 확인하세요.');

  const existing = new Set((await d.notes.filter((n) => !!n.diary?.importKey).toArray()).map((n) => n.diary!.importKey!));
  const todo = entries.filter((e) => !existing.has(e.key));
  const out: JourneyImportResult = { entries: 0, photos: 0, skippedDuplicates: entries.length - todo.length, missingPhotos: 0, skippedFiles: 0 };
  if (!todo.length) return out;

  // 사진 저장
  const find = photoLookup(names);
  const wanted = new Map<string, string[]>(); // zip 이름 → 쓰는 사진 이름들
  for (const e of todo) for (const p of e.photos) {
    const z = find(p);
    if (!z) { out.missingPhotos++; continue; }
    wanted.set(z, [...(wanted.get(z) ?? []), p]);
  }
  const stored = new Map<string, { hash: string; mime: string; size: number; meta: PhotoMeta }>();
  if (wanted.size) {
    onProgress?.(`사진 ${wanted.size}장 저장하는 중…`);
    await scanZip(chunks, (n) => wanted.has(n), async (name, data) => {
      if (!data.length || data.length > LIMITS.RESOURCE_SIZE_MAX) { out.skippedFiles++; return; }
      const mime = guessMime(name, '');
      const meta = isImageMime(mime) ? readPhotoMeta(data) : {};
      const hash = await storeFile(data.slice().buffer, mime, 0, d);
      stored.set(name, { hash, mime, size: data.length, meta });
    });
  }

  // 일기 만들기
  const nb = await ensureDiaryNotebook(d);
  const r = repoOf(d);
  const tagGuid = new Map<string, Guid>();
  for (const t of await d.tags.toArray()) tagGuid.set(t.name.toLocaleLowerCase(), t.guid);
  const tagFor = async (raw: string): Promise<Guid | null> => {
    const n = raw.replace(/,/g, ' ').trim().slice(0, LIMITS.NAME_MAX);
    if (!n) return null;
    const key = n.toLocaleLowerCase();
    if (!tagGuid.has(key)) tagGuid.set(key, (await r.createTag(n)).guid);
    return tagGuid.get(key)!;
  };
  for (const [i, e] of todo.entries()) {
    if (i % 25 === 0) onProgress?.(`일기 ${i + 1}/${todo.length} 만드는 중…`);
    const photoNodes: PMNode[] = [];
    const photos: Record<string, PhotoMeta> = {};
    for (const p of e.photos) {
      const s = stored.get(find(p) ?? '');
      if (!s) continue;
      const fileName = p.split('/').pop()!;
      photoNodes.push(isImageMime(s.mime)
        ? { type: IMAGE_NODE, attrs: { hash: s.hash, mime: s.mime, size: s.size, fileName, width: null, height: null } }
        : { type: 'attachment', attrs: { hash: s.hash, mime: s.mime, size: s.size, fileName } });
      if (s.meta.t || hasCoords(s.meta)) photos[s.hash] = s.meta;
      out.photos++;
    }
    const diary: DiaryInfo = { ...e.diary, photos, seen: Object.keys(photos) };
    // 항목에 위치가 없으면 사진의 GPS로
    if (!hasCoords(diary)) {
      const g = Object.values(photos).find((m) => hasCoords(m));
      if (g) { diary.lat = g.lat; diary.lng = g.lng; }
    }
    const body = e.doc.content ?? [];
    const content: PMNode = { type: 'doc', content: [...body, ...photoNodes, { type: 'paragraph' }] };
    const tagGuids = [...new Set((await Promise.all(e.tags.map(tagFor))).filter((g): g is Guid => !!g))].slice(0, LIMITS.NOTE_TAGS_MAX);
    await r.createNote(nb, {
      title: e.title,
      content,
      tagGuids,
      diary,
      attributes: { source: 'journey.import', placeName: diary.placeName, subjectDate: diary.occurredAt },
      created: e.created,
      updated: e.updated,
    });
    out.entries++;
  }
  return out;
}

/** 화면에서 고른 ZIP 파일 */
export function importJourneyFile(file: File, d: NoteDB = defaultDb, onProgress?: (msg: string) => void) {
  const chunks = async function* () {
    const reader = file.stream().getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      yield value;
    }
  };
  return importJourneyZip(chunks, d, onProgress);
}

/** 사진들의 좌표를 찍은 순서대로 (여행 동선) */
export function photoTrack(n: DiaryNote): { lat: number; lng: number; t?: number }[] {
  return Object.values(n.diary.photos ?? {})
    .filter((m): m is { lat: number; lng: number; t?: number } => hasCoords(m))
    .sort((a, b) => (a.t ?? 0) - (b.t ?? 0));
}
