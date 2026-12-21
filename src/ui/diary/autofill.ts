/**
 * 일기 칸 자동 채우기: 좌표가 있으면 장소 이름(역지오코딩)과 그 시각 날씨를 서버에 물어 저장한다.
 * 과거 날씨는 바뀌지 않으므로 한 번 저장하면 다시 묻지 않는다. 서버에 닿지 않으면(여행 중 집 서버가 꺼짐 등)
 * 조용히 넘어가고, 다음에 일기를 열거나 일기 화면을 열 때 다시 해 본다.
 */
import { diaryApi, getSession } from '../../db/server';
import { updateDiary } from '../../db/diary';
import { hasCoords, type DiaryNote } from '../../core/diary';

const tried = new Set<string>();
export const canLookup = () => !!getSession() && (typeof navigator === 'undefined' || navigator.onLine !== false);

/** 채운 것이 있으면 true. force면 이번 세션에 실패했던 것도 다시 */
export async function fillMissing(n: DiaryNote, force = false): Promise<boolean> {
  const d = n.diary;
  if (!canLookup() || !hasCoords(d)) return false;
  let changed = false;
  const placeKey = `p|${n.guid}|${d.lat}|${d.lng}`;
  if (!d.placeName && (force || !tried.has(placeKey))) {
    tried.add(placeKey);
    try {
      const r = await diaryApi.place(d.lat, d.lng);
      if (r.name) { await updateDiary(n.guid, { placeName: r.name }); changed = true; }
    } catch { /* 다음에 다시 */ }
  }
  const wKey = `w|${n.guid}|${d.lat}|${d.lng}|${d.occurredAt}`;
  if (!d.weather && d.occurredAt < Date.now() + 14 * 86400_000 && (force || !tried.has(wKey))) {
    tried.add(wKey);
    try {
      const w = await diaryApi.weather(d.lat, d.lng, d.occurredAt);
      await updateDiary(n.guid, { weather: { code: w.code, tempC: w.tempC, at: w.at, source: 'open-meteo' } });
      changed = true;
    } catch (e) {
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
      if (!hasCoords(x.diary) || (x.diary.placeName && x.diary.weather)) continue;
      n++;
      await fillMissing(x);
    }
  } finally {
    sweeping = false;
  }
}
