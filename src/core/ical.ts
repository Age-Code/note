/**
 * 외부 캘린더 연결 — 두 방향.
 * 1) 내보내기: server/app/calfeed.py의 구독 주소(.ics). 구글·애플·아웃룩 캘린더에 '주소로 추가'하면 내 일정·작업·리마인더가 보인다.
 * 2) 가져오기: 다른 캘린더에서 내려받은 .ics 파일을 읽어 일정으로 넣는다(parseIcs). 같은 UID는 같은 guid가 되어 다시 가져오면 덮어쓴다.
 */
import { seg, type Http } from './api';
import type { CalEvent, Repeat } from './types';
import { TASK_TITLE_MAX } from './tasks';

export interface CalFeed {
  enabled: boolean;
  token: string | null;
  /** 서버에 공개 주소(NOTE_PUBLIC_URL)가 있으면 그 주소로 만든 구독 주소 */
  url: string | null;
  tz: string | null;
  tasks: boolean;
  reminders: boolean;
}

export class CalFeedApi {
  constructor(private http: Http) {}
  async get(): Promise<CalFeed> {
    return (await this.http('GET', '/api/calendar/feed')) as CalFeed;
  }
  async set(o: { tz: string; tasks: boolean; reminders: boolean; reset?: boolean }): Promise<CalFeed> {
    return (await this.http('PUT', '/api/calendar/feed', o)) as CalFeed;
  }
  async off(): Promise<CalFeed> {
    return (await this.http('DELETE', '/api/calendar/feed')) as CalFeed;
  }
}

export const localTimeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
};

/** 구독 주소들. 서버가 준 공개 주소가 있으면 그것, 없으면 base(지금 쓰는 서버 주소)로 만든다 */
export function feedUrls(base: string, token: string, url?: string | null) {
  const https = url || `${base.replace(/\/$/, '')}/api/calendar/${seg(token)}.ics`;
  const webcal = https.replace(/^https?:\/\//, 'webcal://');
  return {
    https,
    webcal,
    /** 구글 캘린더 '주소로 추가' 화면 (공개 https 주소여야 구글이 읽을 수 있다) */
    google: `https://calendar.google.com/calendar/r?cid=${encodeURIComponent(webcal)}`,
  };
}

// ── .ics 읽기 (RFC 5545 중 일정에 필요한 부분) ──

export interface IcsEvent {
  uid: string;
  title: string;
  description: string;
  location: string;
  start: number;
  end: number;
  allDay: boolean;
  repeat: Repeat | null;
  /** 반복 규칙이 있었지만 단순(매일·매주·매월·매년 + 간격)하지 않아 한 번만 넣은 일정 */
  repeatDropped: boolean;
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  return text.replace(/\r\n|\r/g, '\n').replace(/\n[ \t]/g, '').split('\n').filter((l) => l.length > 0);
}

function parseLine(line: string): Prop | null {
  // 이름;매개변수=값;…:값 — 따옴표 안의 : ; 는 구분자가 아니다
  let i = 0;
  let inQ = false;
  let colon = -1;
  for (; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQ = !inQ;
    else if (ch === ':' && !inQ) { colon = i; break; }
  }
  if (colon < 0) return null;
  const head = line.slice(0, colon);
  const parts = head.match(/(?:[^;"]|"[^"]*")+/g) ?? [];
  const name = (parts.shift() ?? '').toUpperCase();
  const params: Record<string, string> = {};
  for (const p of parts) {
    const eq = p.indexOf('=');
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, '');
  }
  return { name, params, value: line.slice(colon + 1) };
}

export function unescapeText(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === 'n' || c === 'N' ? '\n' : c));
}

/** 그 시간대의 벽시계 시각 → epoch ms (Intl로 시간대 차이를 구한다) */
export function zonedToUtc(y: number, mo: number, d: number, h: number, mi: number, s: number, tz: string): number {
  const guess = Date.UTC(y, mo - 1, d, h, mi, s);
  const offset = (at: number) => {
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const p = Object.fromEntries(f.formatToParts(new Date(at)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at;
  };
  try {
    const first = guess - offset(guess);
    return guess - offset(first);
  } catch {
    return new Date(y, mo - 1, d, h, mi, s).getTime(); // 모르는 시간대면 기기 시간대로
  }
}

/** DTSTART 등 값 → {at, allDay}. 날짜만 있으면 기기의 그날 0시 */
export function parseIcsTime(p: Prop): { at: number; allDay: boolean } | null {
  const m = p.value.trim().match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/);
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  if (m[4] === undefined || p.params.VALUE === 'DATE') return { at: new Date(y, mo - 1, d).getTime(), allDay: true };
  const [h, mi, s] = [+m[4], +m[5], +(m[6] ?? 0)];
  if (m[7]) return { at: Date.UTC(y, mo - 1, d, h, mi, s), allDay: false };
  if (p.params.TZID) return { at: zonedToUtc(y, mo, d, h, mi, s, p.params.TZID.replace(/^\//, '')), allDay: false };
  return { at: new Date(y, mo - 1, d, h, mi, s).getTime(), allDay: false }; // 시간대 없는 시각 = 기기 시각
}

/** DURATION (P1DT2H30M, PT45M, P1W) → ms */
export function parseDuration(v: string): number | null {
  const m = v.trim().match(/^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/);
  if (!m) return null;
  const ms = ((+(m[2] ?? 0) * 7 + +(m[3] ?? 0)) * 86_400 + +(m[4] ?? 0) * 3600 + +(m[5] ?? 0) * 60 + +(m[6] ?? 0)) * 1000;
  return m[1] === '-' ? -ms : ms;
}

const FREQ: Record<string, Repeat['freq']> = { DAILY: 'daily', WEEKLY: 'weekly', MONTHLY: 'monthly', YEARLY: 'yearly' };

const DAYS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

/**
 * RRULE → 이 앱의 단순 반복(매일·매주·매월·매년 + 간격).
 * start는 DTSTART에 적힌 날짜(그 일정의 시간대 기준 — RFC 5545가 BYDAY 등을 그 시간대로 보므로 적힌 숫자 그대로).
 * BYDAY·BYMONTHDAY·BYMONTH가 시작 날짜와 같은 값 하나뿐이면 단순 반복과 같으므로 그대로 둔다(구글은 매주 반복에 BYDAY=MO처럼 늘 붙인다).
 * 끝(COUNT·UNTIL)이나 여러 요일 등은 표현할 수 없어 null + dropped.
 */
export function parseRrule(v: string, start?: { y: number; mo: number; d: number }): { repeat: Repeat | null; dropped: boolean } {
  const parts = Object.fromEntries(v.split(';').map((x) => x.split('=') as [string, string]).map(([k, val]) => [k.toUpperCase(), (val ?? '').toUpperCase()]));
  const freq = FREQ[parts.FREQ ?? ''];
  if (!freq) return { repeat: null, dropped: true };
  const same: Record<string, (val: string) => boolean> = {
    BYDAY: (val) => freq === 'weekly' && !!start && val === DAYS[new Date(Date.UTC(start.y, start.mo - 1, start.d)).getUTCDay()],
    BYMONTHDAY: (val) => (freq === 'monthly' || freq === 'yearly') && !!start && /^\d+$/.test(val) && +val === start.d,
    BYMONTH: (val) => freq === 'yearly' && !!start && /^\d+$/.test(val) && +val === start.mo,
  };
  const extra = Object.keys(parts).filter((k) => k !== 'FREQ' && k !== 'INTERVAL' && k !== 'WKST' && !same[k]?.(parts[k]));
  if (extra.length) return { repeat: null, dropped: true };
  const n = Math.max(1, Math.min(99, parseInt(parts.INTERVAL ?? '1', 10) || 1));
  return { repeat: { freq, interval: n }, dropped: false };
}

export interface IcsResult {
  events: IcsEvent[];
  /** 읽지 못하고 건너뛴 일정 수 (시작 시각 없음 등) */
  skipped: number;
  /** 캘린더 이름 (X-WR-CALNAME) */
  name: string | null;
}

export function parseIcs(text: string): IcsResult {
  const lines = unfold(text);
  const events: IcsEvent[] = [];
  let skipped = 0;
  let name: string | null = null;
  let cur: Prop[] | null = null;
  let depth = 0; // VEVENT 안의 VALARM 등
  for (const raw of lines) {
    const p = parseLine(raw);
    if (!p) continue;
    if (p.name === 'BEGIN') {
      if (p.value.toUpperCase() === 'VEVENT' && cur === null) { cur = []; depth = 0; }
      else if (cur) depth++;
      continue;
    }
    if (p.name === 'END') {
      if (cur && depth > 0) { depth--; continue; }
      if (p.value.toUpperCase() === 'VEVENT' && cur) {
        const e = toEvent(cur);
        if (e) events.push(e);
        else skipped++;
        cur = null;
      }
      continue;
    }
    if (cur) { if (depth === 0) cur.push(p); }
    else if (p.name === 'X-WR-CALNAME' && !name) name = unescapeText(p.value).trim() || null;
  }
  // 반복 일정의 바뀐 회차(RECURRENCE-ID)는 원래 일정과 UID가 같다: 원래 일정만 남긴다
  const seen = new Map<string, IcsEvent>();
  for (const e of events) if (!seen.has(e.uid)) seen.set(e.uid, e);
  return { events: [...seen.values()], skipped, name };
}

function toEvent(props: Prop[]): IcsEvent | null {
  const get = (n: string) => props.find((p) => p.name === n);
  if (get('STATUS')?.value.toUpperCase() === 'CANCELLED') return null;
  const ds = get('DTSTART');
  const start = ds && parseIcsTime(ds);
  if (!start) return null;
  let end: number;
  const de = get('DTEND');
  const dur = get('DURATION');
  const e = de && parseIcsTime(de);
  if (e) end = e.at;
  else if (dur && parseDuration(dur.value) !== null) end = start.at + (parseDuration(dur.value) as number);
  else end = start.at + (start.allDay ? 86_400_000 : 0);
  if (start.allDay) {
    // 날짜 → 기기 0시. 끝이 시작 이하면 하루짜리
    if (end <= start.at) end = new Date(new Date(start.at).setDate(new Date(start.at).getDate() + 1)).getTime();
  } else if (end < start.at) end = start.at;
  const rr = get('RRULE');
  const dm = ds.value.trim().match(/^(\d{4})(\d{2})(\d{2})/);
  const { repeat, dropped } = rr ? parseRrule(rr.value, dm ? { y: +dm[1], mo: +dm[2], d: +dm[3] } : undefined) : { repeat: null, dropped: false };
  const uid = get('UID')?.value.trim() || `${start.at}-${get('SUMMARY')?.value ?? ''}`;
  return {
    uid,
    title: unescapeText(get('SUMMARY')?.value ?? '').trim().slice(0, TASK_TITLE_MAX) || '제목 없는 일정',
    description: unescapeText(get('DESCRIPTION')?.value ?? '').slice(0, 5000),
    location: unescapeText(get('LOCATION')?.value ?? '').trim().slice(0, 300),
    start: start.at,
    end,
    allDay: start.allDay,
    repeat,
    repeatDropped: dropped,
  };
}

/** UID → 항상 같은 guid (UUID 모양). 다시 가져오면 같은 일정을 덮어쓴다 */
export async function guidForUid(uid: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`ics:${uid}`))).slice(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50; // 이름 기반 UUID처럼 표시
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const h = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

/** 가져온 일정 → CalEvent 초기값 */
export function eventInit(e: IcsEvent): Partial<CalEvent> & { start: number } {
  return { title: e.title, description: e.description, location: e.location, start: e.start, end: e.end, allDay: e.allDay, repeat: e.repeat, reminders: [] };
}
