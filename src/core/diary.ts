/**
 * 일기 (Journey 같은 여행 기록). 일기는 노트의 한 종류다: Note.diary가 있으면 일기.
 * 그래서 동기화·공유·검색·첨부·휴지통이 노트와 똑같이 움직이고, 서버는 바꿀 것이 없다.
 * 사진은 본문 속 그림(해시)이고, 제한 없이 넣을 수 있다.
 */
import type { Note } from './types';
import { IMAGE_NODE } from './files';

export interface DiaryWeather {
  /** WMO 날씨 코드 (Open-Meteo) */
  code: number;
  /** 기온 (모르면 null) */
  tempC: number | null;
  /** 값을 잰 시각 (UTC 'YYYY-MM-DDTHH:00Z') */
  at?: string;
  /** 직접 고친 설명 (있으면 코드 대신 보인다) */
  text?: string;
  source?: 'open-meteo' | 'journey' | 'manual';
}

/** 사진 한 장에서 읽은 촬영 정보 (EXIF) */
export interface PhotoMeta {
  t?: number;
  lat?: number;
  lng?: number;
}

export interface DiaryInfo {
  /** 일어난 때 (ms). 목록·달력·되돌아보기의 기준 */
  occurredAt: number;
  placeName?: string;
  lat?: number;
  lng?: number;
  weather?: DiaryWeather | null;
  /** 함께한 사람 */
  people?: string[];
  /** 기분 1~5 (선택) */
  mood?: number | null;
  /** 사진별 촬영 정보 (해시 → 정보). 여행 동선·제안에 쓴다 */
  photos?: Record<string, PhotoMeta>;
  /** EXIF를 이미 살펴본 사진 (다시 제안하지 않게) */
  seen?: string[];
  /** 가져온 곳의 항목 키 (예: 'journey:1478578900463-3fea…'). 같은 항목을 두 번 가져오지 않게 */
  importKey?: string;
}

export type DiaryNote = Note & { diary: DiaryInfo };

const fin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
/** Date가 나타낼 수 있는 시각인가 (넘으면 화면에 'NaN년 NaN월'이 된다) */
const validTime = (v: unknown): v is number => fin(v) && Math.abs(v) <= 8.64e15;

/**
 * 동기화로 받은 일기 칸 다듬기. API·MCP·다른 기기에서 형식이 어긋난 값(사람 칸이 글자, 좌표가 글자 등)이 오면
 * 검색·목록·편집기가 그 값을 읽다 멈출 수 있어, 모양이 맞는 칸만 남긴다. 일기가 아니면 undefined.
 */
export function normalizeDiary(v: unknown, fallbackTime = 0): DiaryInfo | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const o = v as Record<string, unknown>;
  const t = validTime(o.occurredAt) ? o.occurredAt : validTime(fallbackTime) ? fallbackTime : 0;
  const d: DiaryInfo = { occurredAt: t };
  if (typeof o.placeName === 'string' && o.placeName.trim()) d.placeName = o.placeName.slice(0, 300);
  if (fin(o.lat) && fin(o.lng) && Math.abs(o.lat) <= 90 && Math.abs(o.lng) <= 180) {
    d.lat = o.lat;
    d.lng = o.lng;
  }
  const w = o.weather as Record<string, unknown> | null | undefined;
  if (w && typeof w === 'object' && fin(w.code)) {
    const out: DiaryWeather = { code: w.code, tempC: fin(w.tempC) ? w.tempC : null };
    if (typeof w.at === 'string') out.at = w.at;
    if (typeof w.text === 'string') out.text = w.text.slice(0, 100);
    if (w.source === 'journey' || w.source === 'manual' || w.source === 'open-meteo') out.source = w.source;
    d.weather = out;
  } else if (w === null) d.weather = null;
  if (Array.isArray(o.people)) {
    const p = cleanPeople(o.people.filter((x): x is string => typeof x === 'string'));
    if (p.length) d.people = p;
  }
  if (fin(o.mood) && o.mood >= 1 && o.mood <= 5) d.mood = Math.round(o.mood);
  else if (o.mood === null) d.mood = null;
  if (o.photos && typeof o.photos === 'object' && !Array.isArray(o.photos)) {
    const ph: Record<string, PhotoMeta> = {};
    for (const [h, m] of Object.entries(o.photos as Record<string, unknown>).slice(0, 2000)) {
      if (!m || typeof m !== 'object') continue;
      const r = m as Record<string, unknown>;
      const one: PhotoMeta = {};
      if (fin(r.t)) one.t = r.t;
      if (fin(r.lat) && fin(r.lng) && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) {
        one.lat = r.lat;
        one.lng = r.lng;
      }
      ph[h] = one;
    }
    if (Object.keys(ph).length) d.photos = ph;
  }
  if (Array.isArray(o.seen)) d.seen = o.seen.filter((x): x is string => typeof x === 'string').slice(0, 2000);
  if (typeof o.importKey === 'string') d.importKey = o.importKey;
  return d;
}

export const isDiary = (n: Note | undefined | null): n is DiaryNote => !!n && !!n.diary && typeof n.diary.occurredAt === 'number';

export const DIARY_NOTEBOOK = '일기';

/** WMO 날씨 코드 → 한국어·그림 */
const WMO: [number[], string, string][] = [
  [[0], '맑음', '☀️'],
  [[1], '대체로 맑음', '🌤️'],
  [[2], '구름 조금', '⛅'],
  [[3], '흐림', '☁️'],
  [[45, 48], '안개', '🌫️'],
  [[51, 53, 55, 56, 57], '이슬비', '🌦️'],
  [[61, 63, 65, 66, 67, 80, 81, 82], '비', '🌧️'],
  [[71, 73, 75, 77, 85, 86], '눈', '🌨️'],
  [[95, 96, 99], '뇌우', '⛈️'],
];
export function weatherLabel(w: DiaryWeather): { text: string; icon: string } {
  const hit = WMO.find(([codes]) => codes.includes(w.code));
  return { text: w.text || hit?.[1] || '날씨', icon: hit?.[2] ?? '🌡️' };
}
export function weatherLine(w: DiaryWeather | null | undefined): string {
  if (!w) return '';
  const l = weatherLabel(w);
  return typeof w.tempC === 'number' && Number.isFinite(w.tempC) ? `${l.icon} ${l.text} ${Math.round(w.tempC)}°C` : `${l.icon} ${l.text}`;
}

/** Journey·OpenWeatherMap 날씨 코드 → WMO 비슷한 코드 */
export function owmToWmo(id: number): number {
  if (id >= 200 && id < 300) return 95;
  if (id >= 300 && id < 400) return 53;
  if (id >= 500 && id < 600) return 63;
  if (id >= 600 && id < 700) return 73;
  if (id >= 700 && id < 800) return 45;
  if (id === 800) return 0;
  if (id === 801) return 1;
  if (id === 802) return 2;
  return 3;
}

/** 본문 속 그림 해시 (나온 순서) */
export function imageHashes(doc: unknown): string[] {
  const out: string[] = [];
  const walk = (n: any) => {
    if (!n || typeof n !== 'object') return;
    if (n.type === IMAGE_NODE && typeof n.attrs?.hash === 'string' && !out.includes(n.attrs.hash)) out.push(n.attrs.hash);
    if (Array.isArray(n.content)) n.content.forEach(walk);
  };
  walk(doc);
  return out;
}

/** 본문에서 빠진 사진의 촬영 정보(photos)·살펴봄 표시(seen)를 지운다. 바뀐 것이 없으면 null */
export function pruneDiaryPhotos(d: DiaryInfo, content: unknown): DiaryInfo | null {
  const live = new Set(imageHashes(content));
  const photos = d.photos ? Object.fromEntries(Object.entries(d.photos).filter(([h]) => live.has(h))) : undefined;
  const seen = d.seen?.filter((h) => live.has(h));
  const samePhotos = !d.photos || Object.keys(photos!).length === Object.keys(d.photos).length;
  const sameSeen = !d.seen || seen!.length === d.seen.length;
  if (samePhotos && sameSeen) return null;
  const next: DiaryInfo = { ...d };
  if (photos && Object.keys(photos).length) next.photos = photos;
  else delete next.photos;
  if (seen && seen.length) next.seen = seen;
  else delete next.seen;
  return next;
}

export const hasCoords = (d: Pick<DiaryInfo, 'lat' | 'lng'>): d is { lat: number; lng: number } =>
  typeof d.lat === 'number' && typeof d.lng === 'number' && Number.isFinite(d.lat) && Number.isFinite(d.lng) && Math.abs(d.lat) <= 90 && Math.abs(d.lng) <= 180;

const pad = (n: number) => String(n).padStart(2, '0');
export const dayKey = (t: number) => {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const DAYS = ['일', '월', '화', '수', '목', '금', '토'];
export function formatDiaryDate(t: number, withTime = true): string {
  const d = new Date(t);
  const base = `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일 (${DAYS[d.getDay()]})`;
  return withTime ? `${base} ${pad(d.getHours())}:${pad(d.getMinutes())}` : base;
}

/** datetime-local 입력 칸 값 ↔ ms */
export const toLocalInput = (t: number) => {
  const d = new Date(t);
  return `${dayKey(t)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
export const fromLocalInput = (s: string): number | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(s);
  if (!m) return null;
  return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
};

/** 노트 이름 (목록·탭·검색·바로가기). 제목 없는 일기는 '날짜 장소', 제목 없는 노트는 '제목 없음' */
export const noteTitle = (n: { title?: string | null; diary?: DiaryInfo | null }): string =>
  n.title || (n.diary && fin(n.diary.occurredAt) ? autoTitle(n.diary) : '') || '제목 없음';

/** 노트 복제: 새 노트에 넣을 칸. 일기는 일기로 복제한다 (가져온 항목 표시는 원본에만) */
export function copyOfNote(n: Note): Partial<Note> {
  const out: Partial<Note> = { title: `${noteTitle(n)} 사본`, content: structuredClone(n.content), tagGuids: [...n.tagGuids], attributes: { ...n.attributes } };
  if (n.diary) {
    const { importKey: _drop, ...diary } = structuredClone(n.diary);
    out.diary = diary;
  }
  return out;
}

/** 일기 제목이 비었을 때 목록에 보일 이름: '2026-12-21 포항' */
export const autoTitle = (d: DiaryInfo) => [dayKey(d.occurredAt), d.placeName?.trim()].filter(Boolean).join(' ');

export function cleanPeople(list: string[]): string[] {
  const out: string[] = [];
  for (const raw of list) {
    const p = raw.trim().replace(/^[@#]/, '').slice(0, 40);
    if (p && !out.includes(p)) out.push(p);
  }
  return out.slice(0, 30);
}

/**
 * 사진 촬영 정보로 일기 칸을 채울 제안. 사용자가 '적용'을 눌러야 들어간다.
 * - 날짜: 가장 이른 촬영 시각 (지금 일기의 날짜와 10분 넘게 다를 때만)
 * - 장소: 좌표가 없는 일기에, 좌표가 있는 첫 사진
 */
export function suggestFromPhotos(d: DiaryInfo, metas: PhotoMeta[]): { occurredAt?: number; lat?: number; lng?: number } | null {
  const times = metas.map((m) => m.t).filter((t): t is number => typeof t === 'number' && t > 0);
  const geo = metas.find((m) => hasCoords(m as DiaryInfo));
  const out: { occurredAt?: number; lat?: number; lng?: number } = {};
  if (times.length) {
    const first = Math.min(...times);
    if (Math.abs(first - d.occurredAt) > 10 * 60_000) out.occurredAt = first;
  }
  if (geo && !hasCoords(d)) {
    out.lat = geo.lat;
    out.lng = geo.lng;
  }
  return Object.keys(out).length ? out : null;
}

/**
 * 기능이 생기기 전에 쓰던 임시 양식을 일기 칸으로:
 *  제목 '2026-12-21 포항', 본문 첫 줄 '장소: 포항 장성동 / 날씨: 맑음 3°C / 동행: 아내'
 */
export function parseInterimNote(title: string, firstLine: string, fallbackTime: number): { diary: DiaryInfo; dropFirstLine: boolean } {
  const diary: DiaryInfo = { occurredAt: fallbackTime };
  const tm = /^\s*(\d{4})[-./](\d{1,2})[-./](\d{1,2})\.?\s*(.*)$/.exec(title);
  if (tm) {
    const t = new Date(+tm[1], +tm[2] - 1, +tm[3], 12, 0).getTime();
    if (Number.isFinite(t)) diary.occurredAt = t;
    if (tm[4].trim()) diary.placeName = tm[4].trim();
  }
  let used = false;
  for (const part of firstLine.split(/\s*[/|]\s*/)) {
    const m = /^\s*(장소|날씨|동행|함께|인물)\s*[:：]\s*(.+?)\s*$/.exec(part);
    if (!m) continue;
    used = true;
    const v = m[2];
    if (m[1] === '장소') diary.placeName = v;
    else if (m[1] === '날씨') {
      const temp = /(-?\d+(?:\.\d+)?)\s*(?:°\s*C?|도|℃)/i.exec(v);
      const text = (temp ? v.replace(temp[0], '') : v).trim();
      const code = [...WMO].sort((a, b) => b[1].length - a[1].length).find(([, label]) => text.includes(label))?.[0][0] ?? 3;
      diary.weather = { code, tempC: temp ? Number(temp[1]) : null, text: text || undefined, source: 'manual' };
    } else diary.people = cleanPeople(v.split(/[,，、]\s*|\s+/));
  }
  return { diary, dropFirstLine: used };
}

/** 같은 날짜(월·일)가 지난 해들에 있는 일기 — '몇 년 전 오늘' */
export function throwbacks<T extends { diary: DiaryInfo }>(list: T[], now = Date.now()): { years: number; note: T }[] {
  const d = new Date(now);
  const out: { years: number; note: T }[] = [];
  for (const n of list) {
    const o = new Date(n.diary.occurredAt);
    if (o.getMonth() === d.getMonth() && o.getDate() === d.getDate() && o.getFullYear() < d.getFullYear()) out.push({ years: d.getFullYear() - o.getFullYear(), note: n });
  }
  return out.sort((a, b) => a.years - b.years);
}

/** 일기 찾기: 제목·본문·장소·사람·태그·날짜('2026-12'). 앞에 #을 붙이면 태그만 본다. 빈 말이면 모두 맞는다 */
export function diaryMatches(n: DiaryNote, q: string, tagName: (guid: string) => string | undefined): boolean {
  const s = q.trim().toLocaleLowerCase();
  if (!s) return true;
  const has = (x: unknown) => typeof x === 'string' && x.toLocaleLowerCase().includes(s.replace(/^#/, '') || s);
  if ((n.tagGuids ?? []).some((g) => has(tagName(g)))) return true;
  if (s.length > 1 && s.startsWith('#')) return false;
  return [n.title, n.contentText, n.diary.placeName, ...(Array.isArray(n.diary.people) ? n.diary.people : []), dayKey(n.diary.occurredAt)].some(has);
}
