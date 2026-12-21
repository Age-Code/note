/**
 * 휴대폰 일기: 서버 조회(장소 이름·날씨·장소 찾기), 빠진 칸 자동 채우기, 사진 촬영 정보.
 * 웹 ui/diary/autofill.ts·db/diary.ts와 같은 규칙. 서버에 닿지 않으면(여행 중 집 서버가 꺼짐) 조용히 넘어가고 다음에 다시 한다.
 */
import { hasCoords, imageHashes, type DiaryNote, type PhotoMeta } from '@core/diary';
import { metaFromPickerExif, readPhotoMeta } from '@core/exif';
import { freshPhotoMeta, rememberPhotoMeta } from '@core/photoFresh';
import { http } from './server';
import { online } from './share';
import { Platform } from 'react-native';
import { importJourney, type JourneyImportResult } from '@core/journeyImport';
import { activeNotes, all, createNote, createTag, ensureDiaryNotebook, storeFile, updateDiary } from './store';
import { blobs } from './blobs';

export const diaryApi = {
  weather: async (lat: number, lng: number, t: number) => (await http('GET', `/api/diary/weather?lat=${lat}&lng=${lng}&t=${Math.round(t)}`)) as { code: number; tempC: number; at: string },
  place: async (lat: number, lng: number) => (await http('GET', `/api/diary/place?lat=${lat}&lng=${lng}`)) as { name: string; full: string },
  geocode: async (q: string) => ((await http('GET', `/api/diary/geocode?q=${encodeURIComponent(q)}`)) as { results: { name: string; full: string; lat: number; lng: number }[] }).results,
};

export const listDiaries = (): DiaryNote[] =>
  activeNotes().filter((n): n is DiaryNote => !!n.diary && typeof n.diary.occurredAt === 'number').sort((a, b) => b.diary.occurredAt - a.diary.occurredAt);

const tried = new Set<string>();

/** 좌표가 있는데 장소 이름·날씨가 없으면 서버에 묻는다. 채운 것이 있으면 true. force면 이번에 실패했던 것도 다시 */
export async function fillMissing(n: DiaryNote, force = false): Promise<boolean> {
  const d = n.diary;
  if (!online() || !hasCoords(d)) return false;
  let changed = false;
  const placeKey = `p|${n.guid}|${d.lat}|${d.lng}`;
  if (!d.placeName && (force || !tried.has(placeKey))) {
    tried.add(placeKey);
    try {
      const r = await diaryApi.place(d.lat, d.lng);
      if (r.name) { updateDiary(n.guid, { placeName: r.name }); changed = true; }
    } catch { /* 다음에 다시 */ }
  }
  const wKey = `w|${n.guid}|${d.lat}|${d.lng}|${d.occurredAt}`;
  if (!d.weather && d.occurredAt < Date.now() + 14 * 86400_000 && (force || !tried.has(wKey))) {
    tried.add(wKey);
    try {
      const w = await diaryApi.weather(d.lat, d.lng, d.occurredAt);
      updateDiary(n.guid, { weather: { code: w.code, tempC: w.tempC, at: w.at, source: 'open-meteo' } });
      changed = true;
    } catch (e) {
      if (force) throw e;
    }
  }
  return changed;
}

let sweeping = false;
/** 일기 화면을 열 때: 빠진 칸이 있는 일기들을 천천히 (장소 찾기 서비스는 초당 1번) */
export async function sweepMissing(list: DiaryNote[], max = 30): Promise<void> {
  if (sweeping || !online()) return;
  sweeping = true;
  try {
    let k = 0;
    for (const x of list) {
      if (k >= max || !online()) break;
      if (!hasCoords(x.diary) || (x.diary.placeName && x.diary.weather)) continue;
      k++;
      await fillMissing(x);
    }
  } finally {
    sweeping = false;
  }
}

// ── 사진 촬영 정보 ───────────────────────────────────

/** 고른 사진의 촬영 정보를 기억해 둔다 (고르기 결과의 exif, 없으면 파일 속 EXIF) */
export function rememberPicked(hash: string, exif: Record<string, unknown> | null | undefined, bytes: Uint8Array) {
  let m = metaFromPickerExif(exif);
  if (!m.t && !hasCoords(m)) {
    try {
      const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      m = readPhotoMeta(buf);
    } catch { /* 읽을 수 없는 사진 */ }
  }
  rememberPhotoMeta(hash, m);
}

/** 아직 살펴보지 않은 사진의 촬영 정보 (넣을 때 기억한 것, 없으면 저장된 파일 속 EXIF) */
export function newPhotoMetas(n: DiaryNote): { hashes: string[]; metas: Record<string, PhotoMeta> } {
  const seen = new Set(n.diary.seen ?? []);
  const hashes = imageHashes(n.content).filter((h) => !seen.has(h));
  const metas: Record<string, PhotoMeta> = {};
  for (const h of hashes) {
    let m = freshPhotoMeta(h);
    if (!m) {
      try {
        const b = blobs.readBytes(h);
        m = b ? readPhotoMeta(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer) : undefined;
      } catch { m = undefined; }
    }
    if (m && (m.t || hasCoords(m))) metas[h] = m;
  }
  return { hashes, metas };
}

// ── Journey 가져오기 ───────────────────────────────────

/** 고른 ZIP 파일을 1MB씩 흘려 읽는다 (큰 ZIP도 통째로 메모리에 올리지 않는다) */
function zipChunks(uri: string): () => AsyncIterable<Uint8Array> {
  if (Platform.OS === 'web') {
    return async function* () {
      const res = await fetch(uri);
      const reader = res.body!.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        yield value;
      }
    };
  }
  return async function* () {
    const { File } = await import('expo-file-system');
    const h = new File(uri).open();
    try {
      for (;;) {
        const c = await h.readBytes(1024 * 1024);
        if (!c.length) return;
        yield c;
      }
    } finally {
      h.close();
    }
  };
}

/** Journey 앱의 'ZIP으로 내보내기' 파일 → 일기 (웹과 같은 core/journeyImport) */
export function importJourneyUri(uri: string, onProgress?: (msg: string) => void): Promise<JourneyImportResult> {
  return importJourney(zipChunks(uri), {
    existingKeys: () => new Set(all('note').map((n) => n.diary?.importKey).filter((k): k is string => typeof k === 'string')),
    storeFile: (data, mime) => storeFile(data, mime),
    notebook: () => ensureDiaryNotebook().guid,
    tag: (name) => {
      const key = name.toLocaleLowerCase();
      return (all('tag').find((t) => t.name.toLocaleLowerCase() === key) ?? createTag(name)).guid;
    },
    createNote: (nb, init) => createNote(nb, init),
  }, onProgress);
}
