/**
 * 작업·일정·리마인더 규칙 (2단계). 화면과 저장소(웹 Dexie, 모바일 SQLite)가 같이 쓴다.
 * - 작업: 마감(하루 종일 또는 시각), 반복, 알림 최대 5개(마감 몇 분 전), 플래그, 우선순위
 * - 일정: 시작·끝(또는 종일), 반복, 알림
 * - 노트 리마인더: NoteAttributes.reminderOrder(목록에 올린 순서) · reminderTime(알림 시각) · reminderDoneTime(완료)
 */
import { dayKey, isDiary, noteTitle, throwbacks } from './diary';
import type { CalEvent, Guid, Note, Priority, Repeat, Task, Timestamp } from './types';
import { newGuid } from './id';
import { ValidationError } from './validate';

export const TASK_TITLE_MAX = 255;
export const TASK_DESCRIPTION_MAX = 5000;
export const REMINDERS_MAX = 5;
/** 명세 ④ Tasks 설정: 정시, 5·10·30분, 1시간, 1일, 1주 전 */
export const REMINDER_OPTIONS: { minutes: number; label: string }[] = [
  { minutes: 0, label: '정시' },
  { minutes: 5, label: '5분 전' },
  { minutes: 10, label: '10분 전' },
  { minutes: 30, label: '30분 전' },
  { minutes: 60, label: '1시간 전' },
  { minutes: 1440, label: '1일 전' },
  { minutes: 10080, label: '1주 전' },
];
/** 하루 종일 마감·일정의 알림 기준 시각 (그날 오전 9시) */
export const ALL_DAY_ALERT_HOUR = 9;

const DAY = 86_400_000;

export function reminderLabel(min: number): string {
  return REMINDER_OPTIONS.find((o) => o.minutes === min)?.label ?? (min % 1440 === 0 ? `${min / 1440}일 전` : min % 60 === 0 ? `${min / 60}시간 전` : `${min}분 전`);
}

export const PRIORITY_LABEL: Record<Priority, string> = { high: '높음', medium: '보통', low: '낮음' };
export const PRIORITY_RANK: Record<Priority, number> = { high: 0, medium: 1, low: 2 };

export const REPEAT_LABEL: Record<Repeat['freq'], string> = { daily: '매일', weekly: '매주', monthly: '매월', yearly: '매년' };
function cleanReminders(list: number[] | undefined): number[] {
  const out = [...new Set((list ?? []).filter((m) => Number.isFinite(m) && m >= 0).map((m) => Math.round(m)))].sort((a, b) => a - b);
  if (out.length > REMINDERS_MAX) throw new ValidationError(`알림은 ${REMINDERS_MAX}개까지입니다.`);
  return out;
}

function cleanRepeat(r: Repeat | null | undefined): Repeat | null {
  if (!r) return null;
  const interval = Math.min(Math.max(Math.round(r.interval || 1), 1), 999);
  return { freq: r.freq, interval };
}

function cleanTitle(t: string, what: string): string {
  const s = t.replace(/[\r\n]+/g, ' ').trim();
  if (s.length > TASK_TITLE_MAX) throw new ValidationError(`${what} 제목은 ${TASK_TITLE_MAX}자까지입니다.`);
  return s;
}

/** 로컬 날짜의 0시 */
export function startOfDay(t: Timestamp): Timestamp {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}
export function addDays(t: Timestamp, n: number): Timestamp {
  const d = new Date(t);
  d.setDate(d.getDate() + n);
  return d.getTime();
}

const SYNC_KEYS = new Set(['usn', 'dirty', 'guid', 'created', 'updated']);

/**
 * 편집 창이 바꾼 칸만 (열 때의 사본 original과 저장할 edited 비교).
 * 열어 둔 사이 동기화로 바뀐 usn·완료 같은 값을 연 순간의 옛 값으로 덮지 않게, 저장은 이 차이만 넘긴다.
 */
export function editPatch<T extends object>(original: T, edited: T): Partial<T> {
  const out: Partial<T> = {};
  for (const k of Object.keys(edited) as (keyof T)[]) {
    if (SYNC_KEYS.has(k as string)) continue;
    if (JSON.stringify(edited[k] ?? null) !== JSON.stringify(original[k] ?? null)) out[k] = edited[k];
  }
  return out;
}

/** 고치기에 넘긴 값에서 동기화 표시(usn·dirty·guid·created)는 버린다 */
export function stripSync<T extends object>(patch: Partial<T>): Partial<T> {
  const out = { ...patch } as Record<string, unknown>;
  for (const k of ['usn', 'dirty', 'guid', 'created']) delete out[k];
  return out as Partial<T>;
}

export function makeTask(init: Partial<Task> = {}, now = Date.now()): Task {
  const t: Task = {
    guid: newGuid(), title: '', description: '', noteGuid: null, due: null, dueAllDay: false, repeat: null, reminders: [],
    flagged: false, priority: null, completed: null, order: now, created: now, updated: now, usn: 0, dirty: true,
    ...init,
  };
  return normalizeTask(t);
}

/** 저장 전 정리·검사 */
export function normalizeTask(t: Task): Task {
  const due = t.due == null ? null : t.dueAllDay ? startOfDay(t.due) : t.due;
  if ((t.description ?? '').length > TASK_DESCRIPTION_MAX) throw new ValidationError(`설명은 ${TASK_DESCRIPTION_MAX}자까지입니다.`);
  return {
    ...t,
    title: cleanTitle(t.title ?? '', '작업'),
    description: t.description ?? '',
    due,
    dueAllDay: due != null && !!t.dueAllDay,
    // 마감이 없으면 반복·알림도 뜻이 없다
    repeat: due == null ? null : cleanRepeat(t.repeat),
    reminders: due == null ? [] : cleanReminders(t.reminders),
    remindAt: typeof t.remindAt === 'number' && Number.isFinite(t.remindAt) ? Math.round(t.remindAt) : null,
  };
}

/** 정해진 시각 알림 칩 (Evernote: In 1 hour · In 4 hours). 정각 분으로 맞춘다 */
export const quickRemind = (hours: number, now = Date.now()) => Math.ceil((now + hours * 3_600_000) / 60_000) * 60_000;

export function makeEvent(init: Partial<CalEvent> & { start: Timestamp }, now = Date.now()): CalEvent {
  const e: CalEvent = {
    guid: newGuid(), title: '', description: '', location: '', end: init.start + 3_600_000, allDay: false, repeat: null, reminders: [],
    noteGuid: null, created: now, updated: now, usn: 0, dirty: true,
    ...init,
  };
  return normalizeEvent(e);
}

export function normalizeEvent(e: CalEvent): CalEvent {
  let { start, end } = e;
  if (e.allDay) {
    start = startOfDay(start);
    end = Math.max(startOfDay(end), addDays(start, 1));
  } else if (end <= start) end = start + 30 * 60_000;
  return {
    ...e,
    title: cleanTitle(e.title ?? '', '일정'),
    description: e.description ?? '',
    location: (e.location ?? '').trim().slice(0, 500),
    start,
    end,
    repeat: cleanRepeat(e.repeat),
    reminders: cleanReminders(e.reminders),
  };
}

/** 반복 한 번 앞으로. 달 끝(31일 등)은 그달 마지막 날로 맞춘다. */
export function stepRepeat(t: Timestamp, r: Repeat, times = 1): Timestamp {
  const d = new Date(t);
  const n = r.interval * times;
  switch (r.freq) {
    case 'daily':
      d.setDate(d.getDate() + n);
      return d.getTime();
    case 'weekly':
      d.setDate(d.getDate() + 7 * n);
      return d.getTime();
    case 'monthly':
    case 'yearly': {
      const day = d.getDate();
      d.setDate(1);
      if (r.freq === 'monthly') d.setMonth(d.getMonth() + n);
      else d.setFullYear(d.getFullYear() + n);
      const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      d.setDate(Math.min(day, last));
      return d.getTime();
    }
  }
}

/**
 * 작업 완료 처리. 반복 작업은 완료로 두지 않고 다음 마감으로 넘긴다(지금 이후 첫 회차).
 * 돌려주는 값은 바꿀 필드들.
 */
export function completionPatch(t: Task, done: boolean, now = Date.now()): Partial<Task> {
  if (!done) return { completed: null, updated: now };
  if (t.repeat && t.due != null) {
    // 다음 회차는 지금 이후(하루 종일이면 내일 이후)
    const floor = t.dueAllDay ? startOfDay(now) : now;
    let next = stepRepeat(t.due, t.repeat);
    for (let i = 1; next <= floor && i < 10_000; i++) next = stepRepeat(t.due, t.repeat, i + 1);
    return { due: next, completed: null, updated: now };
  }
  return { completed: now, updated: now };
}

export interface Occurrence {
  event: CalEvent;
  start: Timestamp;
  end: Timestamp;
}

/** [from, to) 와 겹치는 일정 회차 (반복 펼침) */
export function occurrences(e: CalEvent, from: Timestamp, to: Timestamp, max = 500): Occurrence[] {
  const len = e.end - e.start;
  if (!e.repeat) return e.start < to && e.end > from ? [{ event: e, start: e.start, end: e.end }] : [];
  const out: Occurrence[] = [];
  // 멀리 떨어진 기간은 대략 건너뛴다. 가장 긴 달·해로 나눠야 지나치지 않는다 (28일로 나눌 때는 2년쯤 지난 매월 일정이 달력에서 사라졌다)
  let i = 0;
  const approx = { daily: DAY, weekly: 7 * DAY, monthly: 31 * DAY, yearly: 366 * DAY }[e.repeat.freq] * e.repeat.interval;
  if (from - e.end > approx) i = Math.max(0, Math.floor((from - e.end) / approx) - 2);
  for (let guard = 0; guard < 100_000 && out.length < max; guard++, i++) {
    const s = i === 0 ? e.start : stepRepeat(e.start, e.repeat, i);
    if (s >= to) break;
    if (s + len > from) out.push({ event: e, start: s, end: s + len });
  }
  return out;
}

export type DueBucket = 'overdue' | 'today' | 'tomorrow' | 'week' | 'later' | 'none' | 'done';
export const BUCKET_LABEL: Record<DueBucket, string> = {
  overdue: '기한 지남', today: '오늘', tomorrow: '내일', week: '7일 안', later: '나중', none: '마감 없음', done: '완료',
};

export function dueBucket(t: Task, now = Date.now()): DueBucket {
  if (t.completed) return 'done';
  if (t.due == null) return 'none';
  const today = startOfDay(now);
  if (t.dueAllDay ? t.due < today : t.due < now) return 'overdue';
  if (t.due < addDays(today, 1)) return 'today';
  if (t.due < addDays(today, 2)) return 'tomorrow';
  if (t.due < addDays(today, 8)) return 'week';
  return 'later';
}

/** 기본 정렬: 미완료 먼저 → 마감 빠른 순(없으면 뒤) → 플래그 → 우선순위 → 만든 순 */
export function compareTasks(a: Task, b: Task): number {
  if (!!a.completed !== !!b.completed) return a.completed ? 1 : -1;
  if (a.completed && b.completed) return b.completed - a.completed;
  const ad = a.due ?? Infinity;
  const bd = b.due ?? Infinity;
  if (ad !== bd) return ad - bd;
  if (a.flagged !== b.flagged) return a.flagged ? -1 : 1;
  const ap = a.priority ? PRIORITY_RANK[a.priority] : 3;
  const bp = b.priority ? PRIORITY_RANK[b.priority] : 3;
  if (ap !== bp) return ap - bp;
  return a.order - b.order;
}

const pad = (n: number) => String(n).padStart(2, '0');
const WEEK = ['일', '월', '화', '수', '목', '금', '토'];
export function timeLabel(t: Timestamp): string {
  const d = new Date(t);
  const h = d.getHours();
  return `${h < 12 ? '오전' : '오후'} ${h % 12 === 0 ? 12 : h % 12}:${pad(d.getMinutes())}`;
}
export function dateLabel(t: Timestamp, now = Date.now()): string {
  const d = new Date(t);
  const today = startOfDay(now);
  const day = startOfDay(t);
  if (day === today) return '오늘';
  if (day === addDays(today, 1)) return '내일';
  if (day === addDays(today, -1)) return '어제';
  const base = `${d.getMonth() + 1}월 ${d.getDate()}일 (${WEEK[d.getDay()]})`;
  return d.getFullYear() === new Date(now).getFullYear() ? base : `${d.getFullYear()}년 ${base}`;
}
export function dueLabel(t: Pick<Task, 'due' | 'dueAllDay'>, now = Date.now()): string {
  if (t.due == null) return '';
  return t.dueAllDay ? dateLabel(t.due, now) : `${dateLabel(t.due, now)} ${timeLabel(t.due)}`;
}

/** <input type=date|time> 값과 시각 사이 변환 (로컬 시간) */
export function toDateInput(t: Timestamp): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
export function toTimeInput(t: Timestamp): string {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
export function fromInputs(date: string, time = '00:00'): Timestamp | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!m) return null;
  const [h, mi] = (/^(\d{1,2}):(\d{2})$/.exec(time) ?? [, '0', '0']).slice(1).map(Number);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), h, mi).getTime();
}

// ── 알림 ──────────────────────────────────────────────

export interface Alert {
  /** 같은 알림을 두 번 내지 않도록 쓰는 키 */
  key: string;
  at: Timestamp;
  title: string;
  body: string;
  target: { kind: 'task' | 'event' | 'note'; guid: Guid };
}

/** 하루 종일 마감·일정의 알림 기준 시각 */
function alertBase(t: Timestamp, allDay: boolean): Timestamp {
  return allDay ? t + ALL_DAY_ALERT_HOUR * 3_600_000 : t;
}

/**
 * [from, to] 사이에 울릴 알림 목록 (시각 순).
 * activeNote: 노트가 휴지통에 있으면 그 노트의 작업·리마인더는 울리지 않는다.
 */
export function alertsBetween(
  data: { tasks: Task[]; events: CalEvent[]; notes: Pick<Note, 'guid' | 'title' | 'active' | 'attributes'>[] },
  from: Timestamp,
  to: Timestamp,
): Alert[] {
  const out: Alert[] = [];
  const noteActive = new Map(data.notes.map((n) => [n.guid, n.active]));
  for (const t of data.tasks) {
    if (t.completed) continue;
    if (t.noteGuid && noteActive.get(t.noteGuid) === false) continue;
    if (t.remindAt != null && t.remindAt >= from && t.remindAt <= to)
      out.push({ key: `task:${t.guid}:at:${t.remindAt}`, at: t.remindAt, title: t.title || '제목 없는 작업', body: t.due != null ? `작업 알림 · 마감 ${dueLabel(t, t.remindAt)}` : '작업 알림', target: { kind: 'task', guid: t.guid } });
    if (t.due == null || !t.reminders.length) continue;
    const base = alertBase(t.due, t.dueAllDay);
    for (const m of t.reminders) {
      const at = base - m * 60_000;
      if (at >= from && at <= to)
        out.push({ key: `task:${t.guid}:${t.due}:${m}`, at, title: t.title || '제목 없는 작업', body: `작업 마감 ${dueLabel(t, at)}`, target: { kind: 'task', guid: t.guid } });
    }
  }
  const maxLead = Math.max(0, ...data.events.flatMap((e) => e.reminders)) * 60_000;
  for (const e of data.events) {
    if (!e.reminders.length) continue;
    for (const o of occurrences(e, from, to + maxLead + DAY)) {
      const base = alertBase(o.start, e.allDay);
      for (const m of e.reminders) {
        const at = base - m * 60_000;
        if (at >= from && at <= to)
          out.push({
            key: `event:${e.guid}:${o.start}:${m}`, at, title: e.title || '제목 없는 일정',
            body: e.allDay ? `${dateLabel(o.start, at)} 하루 종일` : `${dateLabel(o.start, at)} ${timeLabel(o.start)}${e.location ? ` · ${e.location}` : ''}`,
            target: { kind: 'event', guid: e.guid },
          });
      }
    }
  }
  for (const n of data.notes) {
    const a = n.attributes;
    if (!n.active || a.reminderTime == null || a.reminderDoneTime) continue;
    if (a.reminderTime >= from && a.reminderTime <= to)
      out.push({ key: `note:${n.guid}:${a.reminderTime}`, at: a.reminderTime, title: noteTitle(n), body: '노트 리마인더', target: { kind: 'note', guid: n.guid } });
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * '몇 년 전 오늘' 알림: [from, to] 사이의 아침 9시마다, 지난해들의 같은 날 쓴 일기가 있으면 하루에 하나.
 * 여럿이면 가장 가까운 해의 일기를 앞세우고 나머지는 수만 적는다.
 */
export function memoryAlerts(notes: Note[], from: Timestamp, to: Timestamp): Alert[] {
  const list = notes.filter((n) => n.active).filter(isDiary);
  const out: Alert[] = [];
  if (!list.length || !(to >= from)) return out;
  const d = new Date(from);
  for (let i = 0; ; i++) {
    const at = new Date(d.getFullYear(), d.getMonth(), d.getDate() + i, ALL_DAY_ALERT_HOUR).getTime();
    if (!(at <= to)) return out;
    if (at < from) continue;
    const hits = throwbacks(list, at);
    if (!hits.length) continue;
    const { years, note } = hits[0];
    out.push({ key: `memory:${dayKey(at)}`, at, title: `${years}년 전 오늘`, body: `${noteTitle(note)}${hits.length > 1 ? ` 외 ${hits.length - 1}개` : ''}`, target: { kind: 'note', guid: note.guid } });
  }
}

// ── 노트 리마인더 ──────────────────────────────────────

/** 리마인더 목록에 있는(완료 안 된) 노트인지 */
export function hasOpenReminder(n: Pick<Note, 'attributes'>): boolean {
  return n.attributes.reminderOrder != null && !n.attributes.reminderDoneTime;
}

/** 리마인더 목록 정렬: 시각 있는 것(빠른 순) → 시각 없는 것(올린 순서) */
export function compareReminders(a: Pick<Note, 'attributes'>, b: Pick<Note, 'attributes'>): number {
  const at = a.attributes.reminderTime ?? Infinity;
  const bt = b.attributes.reminderTime ?? Infinity;
  if (at !== bt) return at - bt;
  return (a.attributes.reminderOrder ?? 0) - (b.attributes.reminderOrder ?? 0);
}

/** 빠른 선택: 오늘 저녁 6시(지났으면 내일 9시), 내일 오전 9시, 다음 주 월요일 오전 9시 */
export function quickTimes(now = Date.now()): { label: string; at: Timestamp }[] {
  const today = startOfDay(now);
  const evening = today + 18 * 3_600_000;
  const tomorrow9 = addDays(today, 1) + 9 * 3_600_000;
  const d = new Date(today);
  const toMonday = ((8 - d.getDay()) % 7) || 7;
  const monday9 = addDays(today, toMonday) + 9 * 3_600_000;
  return [
    ...(evening > now + 15 * 60_000 ? [{ label: '오늘 저녁 6시', at: evening }] : []),
    { label: '내일 오전 9시', at: tomorrow9 },
    { label: '다음 주 월요일 오전 9시', at: monday9 },
  ];
}
