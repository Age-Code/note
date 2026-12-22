/**
 * 일기 저장 (이 기기 IndexedDB). 일기도 노트라 동기화는 노트와 같이 된다:
 * 서버가 꺼져 있어도 여기 먼저 저장하고, 연결되면 올린다.
 */
import { db as defaultDb, type NoteDB } from './db';
import { createRepo, repo as defaultRepo } from './repo';
import { storeFile } from './files';
import { DIARY_NOTEBOOK, cleanPeople, hasCoords, imageHashes, parseInterimNote, type DiaryInfo, type DiaryNote, type PhotoMeta } from '../core/diary';
import { photoMetaOf } from './photoMeta';
import { importJourney, type Chunks, type JourneyImportResult } from '../core/journeyImport';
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
export async function updateDiary(guid: Guid, patch: Partial<DiaryInfo>, d: NoteDB = defaultDb, /** 지금 일기 칸이 이럴 때만 (서버에 묻는 사이 사용자가 바꿨으면 그만둔다) */ when?: (now: DiaryInfo) => boolean): Promise<void> {
  await d.transaction('rw', d.notes, async () => {
    const n = await d.notes.get(guid);
    if (!n?.diary || (when && !when(n.diary))) return;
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
  // 노트를 통째로 다시 쓰지 않는다: 방금 친 글을 저장하는 것과 겹치면 옛 본문으로 되돌아간다
  await d.transaction('rw', d.notes, async () => {
    const n = await d.notes.get(guid);
    if (n?.diary) await d.notes.update(guid, { diary: undefined, updated: Date.now(), dirty: true });
  });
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

// ── Journey 가져오기 (core/journeyImport.ts에 이 기기 저장소를 넘긴다) ─────────

export type { JourneyImportResult } from '../core/journeyImport';
export { JourneyError } from '../core/journeyImport';

export async function importJourneyZip(chunks: Chunks, d: NoteDB = defaultDb, onProgress?: (msg: string) => void): Promise<JourneyImportResult> {
  const r = repoOf(d);
  return importJourney(chunks, {
    existingKeys: async () => new Set((await d.notes.filter((n) => !!n.diary?.importKey).toArray()).map((n) => n.diary!.importKey!)),
    storeFile: (data, mime) => storeFile(data.slice().buffer, mime, 0, d),
    notebook: () => ensureDiaryNotebook(d),
    tag: async (name) => {
      const key = name.toLocaleLowerCase();
      const hit = (await d.tags.toArray()).find((t) => t.name.toLocaleLowerCase() === key);
      return hit ? hit.guid : (await r.createTag(name)).guid;
    },
    createNote: (nb, init) => r.createNote(nb, init),
    batch: (fn) => d.transaction('rw', [d.notes, d.tags], fn),
  }, onProgress);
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
