/**
 * 일기 칸 자동 채우기: 좌표가 있으면 장소 이름(역지오코딩)과 그 시각 날씨를 서버에 물어 저장한다.
 * 과거 날씨는 바뀌지 않으므로 한 번 저장하면 다시 묻지 않는다. 서버에 닿지 않으면(여행 중 집 서버가 꺼짐 등)
 * 조용히 넘어가고, 다음에 일기를 열거나 일기 화면을 열 때 다시 해 본다.
 */
import { diaryApi, getSession } from '../../db/server';
import { updateDiary } from '../../db/diary';
import { hasCoords, type DiaryInfo, type DiaryNote } from '../../core/diary';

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
export const canLookup = () => !!getSession() && (typeof navigator === 'undefined' || navigator.onLine !== false);

/** 채운 것이 있으면 true. force면 이번 세션에 실패했던 것도 다시 */
export async function fillMissing(n: DiaryNote, force = false): Promise<boolean> {
  const d = n.diary;
  if (!canLookup() || !hasCoords(d)) return false;
  let changed = false;
  const key = keysOf(n);
  // 묻는 사이 사용자가 곳·날짜를 바꾸거나 직접 적었으면 그 값을 덮지 않는다
  const samePlace = (x: DiaryInfo) => x.lat === d.lat && x.lng === d.lng;
  if (!d.placeName && (force || !tried.has(key.place))) {
    tried.add(key.place);
    try {
      const r = await diaryApi.place(d.lat, d.lng);
      if (r.name) { await updateDiary(n.guid, { placeName: r.name }, undefined, (x) => samePlace(x) && !x.placeName); changed = true; }
    } catch (e) { failed(key.place, e); }
  }
  if ((force ? !d.weather : d.weather === undefined) && d.occurredAt < Date.now() + 14 * 86400_000 && (force || !tried.has(key.weather))) {
    tried.add(key.weather);
    try {
      const w = await diaryApi.weather(d.lat, d.lng, d.occurredAt);
      await updateDiary(n.guid, { weather: { code: w.code, tempC: w.tempC, at: w.at, source: 'open-meteo' } }, undefined, (x) => samePlace(x) && x.occurredAt === d.occurredAt && (force || x.weather === undefined));
      changed = true;
    } catch (e) {
      failed(key.weather, e);
      if (force) throw e;
    }
  }
  return changed;
}

/** 일기 화면을 열 때: 빠진 칸이 있는 일기들을 하나씩 (Nominatim 초당 1번 규칙 때문에 천천히) */
let sweeping = false;
export async function sweepMissing(list: DiaryNote[], max = 30): Promise<void> {
  if (sweeping || !canLookup()) return;
  sweeping = true;
  try {
    let n = 0;
    for (const x of list) {
      if (n >= max || !canLookup()) break;
      if (!wants(x)) continue;
      n++;
      await fillMissing(x);
    }
  } finally {
    sweeping = false;
  }
}
