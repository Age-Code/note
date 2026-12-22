/**
 * 휴대폰 일기: 서버 조회(장소 이름·날씨·장소 찾기), 빠진 칸 자동 채우기, 사진 촬영 정보.
 * 웹 ui/diary/autofill.ts·db/diary.ts와 같은 규칙. 서버에 닿지 않으면(여행 중 집 서버가 꺼짐) 조용히 넘어가고 다음에 다시 한다.
 */
import { hasCoords, imageHashes, type DiaryInfo, type DiaryNote, type PhotoMeta } from '@core/diary';
import { metaFromPickerExif, readPhotoMeta } from '@core/exif';
import { freshPhotoMeta, rememberPhotoMeta } from '@core/photoFresh';
import { DiaryLinkApi } from '@core/diaryLinks';
import { http } from './server';
import { online } from './share';
import { Platform } from 'react-native';
import { importJourney, type JourneyImportResult } from '@core/journeyImport';
import { activeNotes, all, batchWrites, createNote, get, createTag, ensureDiaryNotebook, storeFile, updateDiary } from './store';
import { blobs } from './blobs';

export const diaryApi = {
  weather: async (lat: number, lng: number, t: number) => (await http('GET', `/api/diary/weather?lat=${lat}&lng=${lng}&t=${Math.round(t)}`)) as { code: number; tempC: number; at: string },
  place: async (lat: number, lng: number) => (await http('GET', `/api/diary/place?lat=${lat}&lng=${lng}`)) as { name: string; full: string },
  geocode: async (q: string) => ((await http('GET', `/api/diary/geocode?q=${encodeURIComponent(q)}`)) as { results: { name: string; full: string; lat: number; lng: number }[] }).results,
};

export const diaryLinkApi = new DiaryLinkApi(http);

export const listDiaries = (): DiaryNote[] =>
  activeNotes().filter((n): n is DiaryNote => !!n.diary && typeof n.diary.occurredAt === 'number').sort((a, b) => b.diary.occurredAt - a.diary.occurredAt);

/**
 * 이번에 이미 물어본 것 → 이때까지는 다시 묻지 않는다 (서버가 '없음'이라고 답한 것을 자꾸 묻지 않게).
 * 연결이 안 돼 못 물은 것은 바로 지우고, 502(날씨·장소 서비스나 터널 문제)는 10분 뒤 다시 묻는다.
 */
const askedUntil = new Map<string, number>();
const tried = { has: (k: string) => (askedUntil.get(k) ?? 0) > Date.now(), add: (k: string) => void askedUntil.set(k, Infinity) };
function failed(k: string, e: unknown) {
  const s = (e as { status?: number } | null)?.status ?? 0;
  if (s === 502) askedUntil.set(k, Date.now() + 10 * 60_000);
  else if (s === 0 || s === 429 || s >= 503) askedUntil.delete(k);
}
const keysOf = (n: DiaryNote) => ({ place: `p|${n.guid}|${n.diary.lat}|${n.diary.lng}`, weather: `w|${n.guid}|${n.diary.lat}|${n.diary.lng}|${n.diary.occurredAt}` });
/** 물을 것이 남았나. 날씨 null은 사용자가 일부러 지운 것이라 다시 채우지 않는다 */
const wants = (n: DiaryNote) => {
  const d = n.diary;
  const k = keysOf(n);
  return hasCoords(d) && ((!d.placeName && !tried.has(k.place)) || (d.weather === undefined && d.occurredAt < Date.now() + 14 * 86400_000 && !tried.has(k.weather)));
};

/** 좌표가 있는데 장소 이름·날씨가 없으면 서버에 묻는다. 채운 것이 있으면 true. force면 이번에 실패했던 것도 다시 */
export async function fillMissing(n: DiaryNote, force = false): Promise<boolean> {
  const d = n.diary;
  if (!online() || !hasCoords(d)) return false;
  let changed = false;
  const key = keysOf(n);
  // 묻는 사이 사용자가 곳·날짜를 바꾸거나 직접 적었으면 그 값을 덮지 않는다
  const samePlace = (x: DiaryInfo) => x.lat === d.lat && x.lng === d.lng;
  if (!d.placeName && (force || !tried.has(key.place))) {
    tried.add(key.place);
    try {
      const r = await diaryApi.place(d.lat, d.lng);
      if (r.name) { const x = get('note', n.guid)?.diary; if (x && samePlace(x) && !x.placeName) { updateDiary(n.guid, { placeName: r.name }); changed = true; } }
    } catch (e) { failed(key.place, e); }
  }
  if ((force ? !d.weather : d.weather === undefined) && d.occurredAt < Date.now() + 14 * 86400_000 && (force || !tried.has(key.weather))) {
    tried.add(key.weather);
    try {
      const w = await diaryApi.weather(d.lat, d.lng, d.occurredAt);
      const x = get('note', n.guid)?.diary;
      if (x && samePlace(x) && x.occurredAt === d.occurredAt && (force || x.weather === undefined)) {
        updateDiary(n.guid, { weather: { code: w.code, tempC: w.tempC, at: w.at, source: 'open-meteo' } });
        changed = true;
      }
    } catch (e) {
      failed(key.weather, e);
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
      if (!wants(x)) continue;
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
    batch: batchWrites,
  }, onProgress);
}
