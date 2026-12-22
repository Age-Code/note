/**
 * Journey ZIP 가져오기 (웹·휴대폰이 같이 쓴다). 저장은 넘겨받은 sink가 한다(웹 IndexedDB, 휴대폰 SQLite).
 * 1) JSON만 읽어 항목을 모으고 2) 다시 읽으며 쓰는 사진만 저장한 뒤 3) 일기를 만든다. 이미 가져온 항목(같은 Journey id)은 건너뛴다.
 * ZIP은 흘려 읽어 사진은 한 장씩만 메모리에 둔다.
 */
import type { UnzipFile } from 'fflate';
import { hasCoords, type DiaryInfo, type PhotoMeta } from './diary';
import { readPhotoMeta } from './exif';
import { guessMime, IMAGE_NODE, isImageMime } from './files';
import { isJourneyEntry, parseJourneyEntry, photoLookup, type JourneyEntry } from './journey';
import { LIMITS } from './limits';
import type { PMNode } from './enex';
import type { Guid, Note } from './types';

export interface JourneyImportResult {
  entries: number;
  photos: number;
  skippedDuplicates: number;
  missingPhotos: number;
  skippedFiles: number;
}

export type Chunks = () => AsyncIterable<Uint8Array>;

/** 가져온 것을 저장할 곳 */
export interface JourneySink {
  /** 이미 있는 일기의 importKey (휴지통 포함) */
  existingKeys(): Promise<Set<string>> | Set<string>;
  storeFile(data: Uint8Array, mime: string): Promise<string> | string;
  /** '일기' 노트북 guid */
  notebook(): Promise<Guid> | Guid;
  /** 이름으로 태그 찾기 (없으면 만들기) */
  tag(name: string): Promise<Guid> | Guid;
  createNote(notebookGuid: Guid, init: Partial<Note>): Promise<unknown> | unknown;
  /** 여러 개를 한 번에 저장 (화면이 하나마다 다시 그리지 않게) */
  batch?(fn: () => Promise<void>): Promise<void>;
}

export class JourneyError extends Error {}

/** ZIP을 흘려 읽으며, 고른 파일만 통째로 받는다 (사진은 한 장씩만 메모리에) */
async function scanZip(chunks: Chunks, want: (name: string) => boolean, onFile: (name: string, data: Uint8Array) => Promise<void>): Promise<string[]> {
  const names: string[] = [];
  // 다 받아서 저장 중인 것만 센다. 아직 덜 받은 파일을 기다리면, 그 파일은 다음 조각을 넣어야 끝나므로 영원히 멈춘다
  const saving = new Set<Promise<void>>();
  let failure: unknown = null;
  // ZIP 읽기는 가져올 때만 받는다
  const { Unzip, UnzipInflate } = await import('fflate');
  const uz = new Unzip((f: UnzipFile) => {
    names.push(f.name);
    if (f.name.endsWith('/') || !want(f.name)) return;
    const parts: Uint8Array[] = [];
    let size = 0;
    f.ondata = (err, chunk, final) => {
      if (err) { failure = err; return; }
      size += chunk.length;
      if (size <= LIMITS.RESOURCE_SIZE_MAX + 1024 * 1024) parts.push(chunk);
      if (!final) return;
      const all = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
      let at = 0;
      for (const p of parts) { all.set(p, at); at += p.length; }
      const job: Promise<void> = onFile(f.name, size > all.length ? new Uint8Array() : all)
        .catch((e) => { failure ??= e; })
        .finally(() => saving.delete(job));
      saving.add(job);
    };
    f.start();
  });
  uz.register(UnzipInflate);
  let prev: Uint8Array | null = null;
  for await (const c of chunks()) {
    if (prev) uz.push(prev, false);
    prev = c;
    // 너무 많이 쌓이지 않게 저장이 따라오길 기다린다
    if (saving.size > 4) await Promise.all(saving);
    if (failure) break;
  }
  if (!failure) uz.push(prev ?? new Uint8Array(), true);
  await Promise.all(saving);
  if (failure) throw failure instanceof Error ? failure : new Error('ZIP 파일을 읽지 못했습니다.');
  return names;
}

/**
 * Journey ZIP → 일기. 이미 가져온 항목(같은 Journey id)은 건너뛴다.
 * 1) JSON만 읽어 항목을 모으고 2) 다시 읽으며 쓰는 사진만 저장한 뒤 3) 일기를 만든다.
 */
export async function importJourney(chunks: Chunks, sink: JourneySink, onProgress?: (msg: string) => void): Promise<JourneyImportResult> {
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

  const existing = await sink.existingKeys();
  const seenKeys = new Set(existing); // ZIP 안에 같은 항목이 두 번 들어 있어도 한 번만
  const todo = entries.filter((e) => !seenKeys.has(e.key) && seenKeys.add(e.key));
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
      const hash = await sink.storeFile(data, mime);
      stored.set(name, { hash, mime, size: data.length, meta });
    });
  }

  // 일기 만들기
  const nb = await sink.notebook();
  const tagGuid = new Map<string, Guid>();
  const tagFor = async (raw: string): Promise<Guid | null> => {
    const n = raw.replace(/,/g, ' ').trim().slice(0, LIMITS.NAME_MAX);
    if (!n) return null;
    const key = n.toLocaleLowerCase();
    if (!tagGuid.has(key)) tagGuid.set(key, await sink.tag(n));
    return tagGuid.get(key)!;
  };
  const one = async (e: JourneyEntry) => {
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
    // 태그는 하나씩: 같은 이름이 대소문자만 달리 두 번 있으면 동시에 만들다 겹친다
    const tagGuids: Guid[] = [];
    for (const t of e.tags) {
      const g = await tagFor(t);
      if (g && !tagGuids.includes(g)) tagGuids.push(g);
    }
    tagGuids.splice(LIMITS.NOTE_TAGS_MAX);
    await sink.createNote(nb, {
      title: e.title,
      content,
      tagGuids,
      diary,
      attributes: { source: 'journey.import', placeName: diary.placeName, subjectDate: diary.occurredAt },
      created: e.created,
      updated: e.updated,
    });
    out.entries++;
  };
  for (let i = 0; i < todo.length; i += 25) {
    onProgress?.(`일기 ${i + 1}/${todo.length} 만드는 중…`);
    const part = async () => { for (const e of todo.slice(i, i + 25)) await one(e); };
    if (sink.batch) await sink.batch(part);
    else await part();
  }
  return out;
}

