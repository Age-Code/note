/**
 * 캘린더 화면 (명세 ④ §7 Calendar: 툴바 New Event · 보기(일/주/월) / 미니 월 달력(월요일 시작) /
 * note 캘린더: 일정(초록)·작업(보라) / 일·주 타임라인 + 빨간 현재 시각 선).
 * 왼쪽 '캘린더 연결'에는 연결한 구글·아웃룩 계정이 체크 줄로 나오고, 끄면 그 계정에서 온 일정을 숨긴다.
 */
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarPlus, CalendarSync, ChevronLeft, ChevronRight, CircleCheck, Link2, Plus, SlidersHorizontal } from 'lucide-react';
import { ProviderLogo } from './ProviderLogo';
import { CalendarConnect } from './CalendarConnect';
import { db } from '../../db/db';
import type { CalEvent, Task } from '../../core/types';
import { addDays, occurrences, startOfDay, timeLabel, type Occurrence } from '../../core/tasks';
import { usePlanner } from './Planner';
import { TaskCheck } from './TaskRow';
import { Menu } from '../Menu';
import { calSyncApi } from '../../db/server';
import type { CalAccount } from '../../core/calsync';

type Mode = 'day' | 'week' | 'month' | 'agenda';
const MODE_LABEL: Record<Mode, string> = { day: '일', week: '주', month: '월', agenda: '목록' };
const AGENDA_DAYS = 30;
const WEEK = ['월', '화', '수', '목', '금', '토', '일'];
const HOUR_PX = 80;
const DAY = 86_400_000;

/** 그 주 월요일 0시 */
export function mondayOf(t: number): number {
  const d = new Date(startOfDay(t));
  const back = (d.getDay() + 6) % 7;
  return addDays(d.getTime(), -back);
}
/** 월 보기 격자: 1일이 든 주 월요일부터 6주 */
export function monthGrid(t: number): number[] {
  const d = new Date(t);
  const first = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const start = mondayOf(first);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}

type Item =
  | { kind: 'event'; key: string; occ: Occurrence; allDay: boolean; start: number; end: number }
  | { kind: 'task'; key: string; task: Task; allDay: boolean; start: number; end: number };

function itemsFor(events: CalEvent[], tasks: Task[], from: number, to: number, show: { events: boolean; tasks: boolean; hidden?: string[] }): Item[] {
  const out: Item[] = [];
  const hidden = new Set(show.hidden ?? []);
  if (show.events)
    for (const e of events)
      if (!e.external || !hidden.has(e.external.account))
      for (const o of occurrences(e, from, to)) out.push({ kind: 'event', key: `${e.guid}:${o.start}`, occ: o, allDay: e.allDay, start: o.start, end: o.end });
  if (show.tasks)
    for (const t of tasks)
      if (t.due != null && t.due >= from && t.due < to)
        out.push({ kind: 'task', key: t.guid, task: t, allDay: t.dueAllDay, start: t.due, end: t.dueAllDay ? addDays(t.due, 1) : t.due + 30 * 60_000 });
  return out.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start || (a.kind === 'event' ? -1 : 1));
}

const overlaps = (it: Item, day: number) => it.start < addDays(day, 1) && it.end > day;

export function CalendarPane() {
  const planner = usePlanner();
  const [mode, setModeRaw] = useState<Mode>(() => (localStorage.getItem('sn.cal.mode') as Mode) || 'week');
  const [cursor, setCursor] = useState(() => startOfDay(Date.now()));
  const [connect, setConnect] = useState(false);
  const [show, setShowRaw] = useState(() => {
    try { return { events: true, tasks: true, ...JSON.parse(localStorage.getItem('sn.cal.show') ?? '{}') } as { events: boolean; tasks: boolean }; } catch { return { events: true, tasks: true }; }
  });
  const setMode = (m: Mode) => { setModeRaw(m); localStorage.setItem('sn.cal.mode', m); };
  const setShow = (s: typeof show) => { setShowRaw(s); localStorage.setItem('sn.cal.show', JSON.stringify(s)); };
  // 연결한 구글·아웃룩 계정 (서버가 없거나 로그인 전이면 비어 있음). 숨긴 계정은 이 기기에만 기억한다.
  const [accounts, setAccounts] = useState<CalAccount[]>([]);
  const [hidden, setHiddenRaw] = useState<string[]>(() => {
    try { const v = JSON.parse(localStorage.getItem('sn.cal.hiddenAccounts') ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
  });
  const setHidden = (v: string[]) => { setHiddenRaw(v); localStorage.setItem('sn.cal.hiddenAccounts', JSON.stringify(v)); };
  useEffect(() => {
    if (connect) return;
    let live = true;
    // 화면을 열거나 돌아올 때, 2분 넘게 안 맞춘 계정은 바로 맞춘다 (바깥에서 만든 일정을 15분 기다리지 않게)
    const load = () => calSyncApi.list().then(async (s) => {
      if (!live) return;
      setAccounts(s.accounts);
      const stale = s.accounts.filter((a) => !a.lastSync || Date.now() - a.lastSync > 2 * 60_000);
      if (!stale.length) return;
      await Promise.allSettled(stale.map((a) => calSyncApi.sync(a.id)));
      const again = await calSyncApi.list();
      if (live) setAccounts(again.accounts);
    }).catch(() => {});
    void load();
    window.addEventListener('focus', load);
    return () => { live = false; window.removeEventListener('focus', load); };
  }, [connect]);
  const filter = useMemo(() => ({ ...show, hidden }), [show, hidden]);
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 60_000); return () => clearInterval(t); }, []);

  const data = useLiveQuery(async () => {
    const notes = await db.notes.toArray();
    const trashed = new Set(notes.filter((n) => !n.active).map((n) => n.guid));
    return { events: await db.events.toArray(), tasks: (await db.tasks.toArray()).filter((t) => !t.noteGuid || !trashed.has(t.noteGuid)) };
  }, []);

  const [weekends, setWeekendsRaw] = useState(() => localStorage.getItem('sn.cal.weekends') !== '0');
  const setWeekends = (v: boolean) => { setWeekendsRaw(v); localStorage.setItem('sn.cal.weekends', v ? '1' : '0'); };
  const days = useMemo(() => (mode === 'month' ? monthGrid(cursor)
    : mode === 'week' ? Array.from({ length: 7 }, (_, i) => addDays(mondayOf(cursor), i)).filter((d) => weekends || ![0, 6].includes(new Date(d).getDay()))
    : mode === 'agenda' ? Array.from({ length: AGENDA_DAYS }, (_, i) => addDays(startOfDay(cursor), i))
    : [cursor]), [mode, cursor, weekends]);
  const from = days[0];
  const to = addDays(days[days.length - 1], 1);
  const items = useMemo(() => (data ? itemsFor(data.events, data.tasks, from, to, filter) : []), [data, from, to, filter]);

  const step = (dir: number) => {
    const d = new Date(cursor);
    if (mode === 'month') { d.setDate(1); d.setMonth(d.getMonth() + dir); setCursor(d.getTime()); }
    else setCursor(addDays(cursor, dir * (mode === 'week' || mode === 'agenda' ? 7 : 1)));
  };
  const cd = new Date(cursor);
  const title = mode === 'day'
    ? `${cd.getFullYear()}년 ${cd.getMonth() + 1}월 ${cd.getDate()}일 (${WEEK[(cd.getDay() + 6) % 7]})`
    : mode === 'week'
      ? (() => { const a = new Date(days[0]); const b = new Date(days[days.length - 1]); return a.getMonth() === b.getMonth() ? `${a.getFullYear()}년 ${a.getMonth() + 1}월 ${a.getDate()}–${b.getDate()}일` : `${a.getFullYear()}년 ${a.getMonth() + 1}월 ${a.getDate()}일 – ${b.getMonth() + 1}월 ${b.getDate()}일`; })()
      : mode === 'agenda'
        ? (() => { const b = new Date(days[days.length - 1]); return `${cd.getFullYear()}년 ${cd.getMonth() + 1}월 ${cd.getDate()}일 – ${b.getMonth() + 1}월 ${b.getDate()}일`; })()
        : `${cd.getFullYear()}년 ${cd.getMonth() + 1}월`;

  const newEventAt = (start: number, allDay = false) => planner?.newEvent(allDay ? { start, end: addDays(start, 1), allDay: true } : { start, end: start + 3_600_000 });

  const newEventNow = () => newEventAt(startOfDay(cursor) === startOfDay(now) ? nextHourFrom(now) : startOfDay(cursor) + 9 * 3_600_000);
  const pill = 'flex h-8 items-center gap-1.5 rounded-full border border-line px-3 text-[13px] font-medium text-ink hover:bg-surface';
  return (
    <section className="flex min-w-0 flex-1 flex-col bg-editor">
      {/* Evernote 캘린더처럼: 위 줄 = '캘린더' 제목 + 오른쪽 만들기·연결·보기 */}
      <div className="flex h-[64px] shrink-0 items-center gap-2 px-5">
        <h1 className="flex-1 truncate text-[20px] font-semibold text-ink">캘린더</h1>
        <button onClick={() => planner?.newTask({ due: startOfDay(cursor), dueAllDay: true })} className={pill}><CircleCheck size={15} className="text-task" /> 새 작업</button>
        <button onClick={newEventNow} className={pill}><CalendarPlus size={15} className="text-accent" /> 새 일정</button>
        <button onClick={() => setConnect(true)} title="구글·아웃룩 캘린더 연결, 구독 주소, .ics 가져오기" aria-label="다른 캘린더 연결" className="flex h-8 w-8 items-center justify-center rounded-full text-ink-2 hover:bg-surface hover:text-ink"><CalendarSync size={16} /></button>
        <Menu label="보기 옵션" trigger={<SlidersHorizontal size={16} />} items={[
          { label: (weekends ? '✓ ' : '   ') + '주말 보이기', onSelect: () => setWeekends(!weekends) },
          { label: (show.events ? '✓ ' : '   ') + '일정 보이기', separatorBefore: true, onSelect: () => setShow({ ...show, events: !show.events }) },
          { label: (show.tasks ? '✓ ' : '   ') + '작업 보이기', onSelect: () => setShow({ ...show, tasks: !show.tasks }) },
        ]} />
        <select aria-label="보기" value={mode} onChange={(e) => setMode(e.target.value as Mode)}
          className="h-8 rounded-md border border-line bg-editor px-2 pr-7 text-[13px] font-medium text-ink outline-none focus:border-accent">
          {(Object.keys(MODE_LABEL) as Mode[]).map((m) => <option key={m} value={m}>{MODE_LABEL[m]}</option>)}
        </select>
      </div>
      <div className="flex min-h-0 flex-1">
      {/* 왼쪽: 미니 달력 · note 캘린더 · 캘린더 연결 */}
      <aside className="flex w-[232px] shrink-0 flex-col gap-5 px-4 pt-1 max-lg:hidden">
        <MiniMonth cursor={cursor} now={now} onPick={setCursor} marks={data ? new Set(itemsFor(data.events, data.tasks, monthGrid(cursor)[0], addDays(monthGrid(cursor)[41], 1), filter).flatMap((it) => monthGrid(cursor).filter((d) => overlaps(it, d)))) : new Set()} />
        <div>
          <div className="mb-1.5 text-[12px] font-semibold text-ink-2">note 캘린더</div>
          <Check color="var(--event)" label="일정" on={show.events} onChange={(v) => setShow({ ...show, events: v })} />
          <Check color="var(--task)" label="작업 (마감일)" on={show.tasks} onChange={(v) => setShow({ ...show, tasks: v })} />
        </div>
        <div>
          <div className="mb-1 text-[12px] font-semibold text-ink-2">캘린더 연결</div>
          {accounts.map((a) => (
            <label key={a.id} title={a.lastError ? `맞추기 실패: ${a.lastError}` : a.email} className="flex h-7 cursor-pointer items-center gap-2 text-[13px] text-ink">
              <input type="checkbox" checked={!hidden.includes(a.id)} onChange={(e) => setHidden(e.target.checked ? hidden.filter((x) => x !== a.id) : [...hidden, a.id])}
                aria-label={`${a.label} ${a.email} 보이기`} className="h-3.5 w-3.5" style={{ accentColor: 'var(--event)' }} />
              <ProviderLogo provider={a.provider} size={14} />
              <span className={`min-w-0 flex-1 truncate ${a.lastError ? 'text-red-600' : ''}`}>{a.email || a.label}</span>
            </label>
          ))}
          {([['google', '구글'], ['microsoft', '아웃룩'], ['ics', '구독 주소·.ics']] as const).map(([id, n]) => (
            <button key={id} onClick={() => setConnect(true)} aria-label={`${n} 캘린더 연결`} className="flex h-8 w-full items-center gap-2 rounded-md px-1.5 text-left text-[13px] font-medium text-ink hover:bg-surface">
              {id === 'ics' ? <Link2 size={16} className="shrink-0 text-ink-2" /> : <ProviderLogo provider={id} />}
              <span className="flex-1">{n}</span><Plus size={14} className="text-ink-2" />
            </button>
          ))}
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-[48px] shrink-0 items-center gap-2 px-5">
          <h2 className="flex-1 truncate text-[12px] font-medium text-ink-2" aria-live="polite">{title}</h2>
          <button onClick={() => setCursor(startOfDay(Date.now()))} className="h-7 rounded-md px-2.5 text-[13px] font-medium text-ink hover:bg-surface">오늘</button>
          <button onClick={() => step(-1)} aria-label="이전" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><ChevronLeft size={17} /></button>
          <button onClick={() => step(1)} aria-label="다음" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><ChevronRight size={17} /></button>
        </header>
        {mode === 'agenda' ? (
          <AgendaView days={days} now={now} items={items} onDay={(d) => { setCursor(d); setMode('day'); }} />
        ) : mode === 'month' ? (
          <MonthView days={days} cursor={cursor} now={now} items={items} onDay={(d) => { setCursor(d); setMode('day'); }} onNew={(d) => newEventAt(d + 9 * 3_600_000)} />
        ) : (
          <TimeGrid days={days} now={now} items={items} onNew={newEventAt} onDay={(d) => { setCursor(d); setMode('day'); }} />
        )}
      </div>
      </div>
      {connect && <CalendarConnect onClose={() => setConnect(false)} />}
    </section>
  );
}

const nextHourFrom = (t: number) => { const d = new Date(t); d.setMinutes(0, 0, 0); return d.getTime() + 3_600_000; };

function Check({ color, label, on, onChange }: { color: string; label: string; on: boolean; onChange(v: boolean): void }) {
  return (
    <label className="flex h-7 cursor-pointer items-center gap-2 text-[13px] text-ink">
      <input type="checkbox" checked={on} onChange={(e) => onChange(e.target.checked)} className="h-3.5 w-3.5" style={{ accentColor: color }} />
      <span className="h-2.5 w-2.5 rounded-sm" style={{ background: color }} aria-hidden />
      {label}
    </label>
  );
}

function MiniMonth({ cursor, now, onPick, marks }: { cursor: number; now: number; onPick(d: number): void; marks: Set<number> }) {
  const [month, setMonth] = useState(cursor);
  useEffect(() => setMonth(cursor), [cursor]);
  const grid = monthGrid(month);
  const m = new Date(month);
  const shift = (n: number) => { const d = new Date(month); d.setDate(1); d.setMonth(d.getMonth() + n); setMonth(d.getTime()); };
  const today = startOfDay(now);
  return (
    <div aria-label="작은 달력">
      <div className="mb-1 flex items-center">
        <span className="flex-1 text-[13px] font-semibold text-ink">{m.getFullYear()}년 {m.getMonth() + 1}월</span>
        <button onClick={() => shift(-1)} aria-label="이전 달" className="flex h-6 w-6 items-center justify-center rounded text-ink-2 hover:bg-surface"><ChevronLeft size={14} /></button>
        <button onClick={() => shift(1)} aria-label="다음 달" className="flex h-6 w-6 items-center justify-center rounded text-ink-2 hover:bg-surface"><ChevronRight size={14} /></button>
      </div>
      <div className="grid grid-cols-7 text-center text-[11px] text-ink-3">{WEEK.map((w) => <span key={w} className="py-1">{w}</span>)}</div>
      <div className="grid grid-cols-7 text-center">
        {grid.map((d) => {
          const dt = new Date(d);
          const inMonth = dt.getMonth() === m.getMonth();
          const sel = d === startOfDay(cursor);
          return (
            <button key={d} onClick={() => onPick(d)} aria-label={`${dt.getMonth() + 1}월 ${dt.getDate()}일`} aria-current={d === today ? 'date' : undefined}
              className={`relative mx-auto flex h-6 w-6 items-center justify-center rounded-md text-[12px] ${sel ? 'bg-accent font-semibold text-white' : d === today ? 'font-semibold text-accent ring-1 ring-accent' : inMonth ? 'text-ink hover:bg-surface' : 'text-ink-3 hover:bg-surface'}`}>
              {dt.getDate()}
              {marks.has(d) && !sel && <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-ink-3" aria-hidden />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Chip({ item, compact }: { item: Item; compact?: boolean }) {
  const planner = usePlanner();
  if (item.kind === 'task') {
    const t = item.task;
    return (
      <div role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); planner?.openTask(t.guid); }} onKeyDown={(e) => e.key === 'Enter' && planner?.openTask(t.guid)}
        className="flex min-w-0 cursor-pointer items-center gap-1 rounded px-1 py-[1px] text-[12px] hover:bg-task/15" title={t.title}>
        <TaskCheck task={t} size={13} />
        {!item.allDay && !compact && <span className="shrink-0 text-ink-3">{timeLabel(t.due!)}</span>}
        <span className={`truncate ${t.completed ? 'text-ink-3 line-through' : 'text-task'}`}>{t.title || '제목 없는 작업'}</span>
      </div>
    );
  }
  const e = item.occ.event;
  return (
    <button onClick={(ev) => { ev.stopPropagation(); planner?.openEvent(e.guid); }} title={e.title}
      className={`flex w-full min-w-0 items-center gap-1 rounded px-1 py-[1px] text-left text-[12px] ${item.allDay ? 'bg-event text-white' : 'hover:bg-event/15'}`}>
      {!item.allDay && <span className="h-2 w-2 shrink-0 rounded-full bg-event" aria-hidden />}
      {!item.allDay && <span className="shrink-0 text-ink-3">{timeLabel(item.start)}</span>}
      <span className={`truncate ${item.allDay ? '' : 'text-ink'}`}>{e.title || '제목 없는 일정'}</span>
    </button>
  );
}

/** 일정 목록(Schedule): 오늘부터 30일 동안 일정·작업을 날짜별로 */
function AgendaView({ days, now, items, onDay }: { days: number[]; now: number; items: Item[]; onDay(d: number): void }) {
  const today = startOfDay(now);
  const rows = days.map((d) => ({ d, list: items.filter((it) => overlaps(it, d)) })).filter((r) => r.list.length);
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-5 py-3" aria-label="일정 목록">
      {rows.length === 0 && <div className="mt-16 text-center text-[14px] text-ink-2">이 기간에는 일정이 없어요.</div>}
      {rows.map(({ d, list }) => {
        const dt = new Date(d);
        return (
          <div key={d} className="flex gap-4 border-b border-line py-2.5">
            <button onClick={() => onDay(d)} className="w-[92px] shrink-0 text-left">
              <div className={`text-[20px] font-semibold leading-6 ${d === today ? 'text-accent' : 'text-ink'}`}>{dt.getDate()}</div>
              <div className="text-[12px] text-ink-2">{dt.getMonth() + 1}월 · {WEEK[(dt.getDay() + 6) % 7]}요일</div>
            </button>
            <div className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5">{list.map((it) => <Chip key={it.key} item={it} />)}</div>
          </div>
        );
      })}
    </div>
  );
}

function MonthView({ days, cursor, now, items, onDay, onNew }: { days: number[]; cursor: number; now: number; items: Item[]; onDay(d: number): void; onNew(d: number): void }) {
  const month = new Date(cursor).getMonth();
  const today = startOfDay(now);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid grid-cols-7 border-b border-line text-center text-[12px] text-ink-2">{WEEK.map((w) => <span key={w} className="py-1.5">{w}</span>)}</div>
      <div className="grid flex-1 grid-cols-7 grid-rows-6">
        {days.map((d) => {
          const list = items.filter((it) => overlaps(it, d));
          const dt = new Date(d);
          return (
            <div key={d} onClick={() => onNew(d)} className="min-h-0 cursor-pointer overflow-hidden border-b border-r border-line p-1 hover:bg-surface/30">
              <button onClick={(e) => { e.stopPropagation(); onDay(d); }} className={`mb-0.5 flex h-6 min-w-6 items-center justify-center rounded-md px-1 text-[12px] ${d === today ? 'bg-accent font-semibold text-white' : dt.getMonth() === month ? 'text-ink hover:bg-surface' : 'text-ink-3 hover:bg-surface'}`}>
                {dt.getDate() === 1 ? `${dt.getMonth() + 1}월 1일` : dt.getDate()}
              </button>
              <div className="flex flex-col gap-px">
                {list.slice(0, 3).map((it) => <Chip key={it.key} item={it} compact />)}
                {list.length > 3 && <button onClick={(e) => { e.stopPropagation(); onDay(d); }} className="px-1 text-left text-[11px] text-ink-2 hover:text-ink">+{list.length - 3}개 더</button>}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/** 겹치는 시간 일정을 나란히 놓기: [열 번호, 열 수] */
export function layoutColumns(list: { start: number; end: number }[]): [number, number][] {
  const out: [number, number][] = list.map(() => [0, 1]);
  const order = list.map((_, i) => i).sort((a, b) => list[a].start - list[b].start || list[b].end - list[a].end);
  let cluster: number[] = [];
  let colsEnd: number[] = [];
  let clusterEnd = -Infinity;
  const flush = () => { for (const i of cluster) out[i][1] = colsEnd.length; cluster = []; colsEnd = []; };
  for (const i of order) {
    const it = list[i];
    if (it.start >= clusterEnd) { flush(); clusterEnd = -Infinity; }
    let col = colsEnd.findIndex((e) => e <= it.start);
    if (col < 0) { col = colsEnd.length; colsEnd.push(it.end); } else colsEnd[col] = it.end;
    out[i][0] = col;
    cluster.push(i);
    clusterEnd = Math.max(clusterEnd, it.end);
  }
  flush();
  return out;
}

function TimeGrid({ days, now, items, onNew, onDay }: { days: number[]; now: number; items: Item[]; onNew(start: number, allDay?: boolean): void; onDay(d: number): void }) {
  const scroller = useRef<HTMLDivElement>(null);
  // 처음에는 오전 7시부터, 오늘이 보이면 지금 시각이 화면 위쪽 1/3쯤 오게
  useEffect(() => {
    if (!scroller.current) return;
    const showsToday = days.includes(startOfDay(now));
    const hour = showsToday ? Math.max(0, (now - startOfDay(now)) / 3_600_000 - 2) : 7;
    scroller.current.scrollTop = hour * HOUR_PX;
  }, [days.length]);
  const today = startOfDay(now);
  const allDay = items.filter((it) => it.allDay || it.end - it.start >= DAY);
  const timed = items.filter((it) => !(it.allDay || it.end - it.start >= DAY));
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* 날짜 머리 + 종일 줄 */}
      <div className="flex overflow-y-hidden border-b border-line [scrollbar-gutter:stable]">
        <div className="w-16 shrink-0 self-end pb-1 pr-1 text-right text-[10px] text-ink-3">종일</div>
        {days.map((d) => {
          const dt = new Date(d);
          const list = allDay.filter((it) => overlaps(it, d));
          return (
            <div key={d} className="min-w-0 flex-1 border-l border-line px-1 pb-1" onClick={() => onNew(d, true)}>
              <button onClick={(e) => { e.stopPropagation(); onDay(d); }} className="flex w-full items-center justify-center gap-1 py-2 text-[12px]">
                <span className={`flex h-6 min-w-6 items-center justify-center rounded-md px-1 font-semibold ${d === today ? 'bg-accent text-white' : 'text-ink'}`}>{dt.getDate()}</span>
                <span className={d === today ? 'font-semibold text-accent' : 'text-ink-2'}>{WEEK[(dt.getDay() + 6) % 7]}</span>
              </button>
              <div className="flex min-h-5 flex-col gap-px">{list.map((it) => <Chip key={it.key} item={it} compact />)}</div>
            </div>
          );
        })}
      </div>
      <div ref={scroller} className="relative flex-1 overflow-y-auto [scrollbar-gutter:stable]">
        <div className="relative flex" style={{ height: 24 * HOUR_PX }}>
          <div className="w-16 shrink-0">
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="relative text-right text-[11px] text-ink-3" style={{ height: HOUR_PX }}>
                {h > 0 && <span className="absolute -top-1.5 right-2 whitespace-nowrap">{h < 12 ? `오전 ${h}시` : h === 12 ? '오후 12시' : `오후 ${h - 12}시`}</span>}
              </div>
            ))}
          </div>
          {days.map((d) => <DayColumn key={d} day={d} now={now} items={timed.filter((it) => overlaps(it, d))} onNew={onNew} />)}
        </div>
      </div>
    </div>
  );
}

function DayColumn({ day, now, items, onNew }: { day: number; now: number; items: Item[]; onNew(start: number): void }) {
  const clipped = items.map((it) => ({ it, start: Math.max(it.start, day), end: Math.min(Math.max(it.end, it.start + 30 * 60_000), addDays(day, 1)) }));
  const cols = layoutColumns(clipped);
  const minutes = (t: number) => (t - day) / 60_000;
  const isToday = startOfDay(now) === day;
  return (
    <div
      className="relative min-w-0 flex-1 border-l border-line"
      onClick={(e) => {
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
        const half = Math.floor(y / (HOUR_PX / 2));
        onNew(day + half * 30 * 60_000);
      }}
    >
      {Array.from({ length: 24 }, (_, h) => <div key={h} className="border-b border-line/30" style={{ height: HOUR_PX }} />)}
      {clipped.map(({ it, start, end }, i) => {
        const [col, n] = cols[i];
        const top = (minutes(start) / 60) * HOUR_PX;
        const height = Math.max(((end - start) / 3_600_000) * HOUR_PX - 2, 18);
        return (
          <Positioned key={it.key} style={{ top, height, left: `calc(${(col / n) * 100}% + 2px)`, width: `calc(${100 / n}% - 4px)` }} item={it} />
        );
      })}
      {isToday && (
        <div className="pointer-events-none absolute left-0 right-0 z-10 flex items-center" style={{ top: (minutes(now) / 60) * HOUR_PX }} aria-label="현재 시각">
          <span className="-ml-1 h-2 w-2 rounded-full bg-danger" />
          <span className="h-[2px] flex-1 bg-danger" />
        </div>
      )}
    </div>
  );
}

function Positioned({ item, style }: { item: Item; style: CSSProperties }): ReactNode {
  const planner = usePlanner();
  if (item.kind === 'task')
    return (
      <div style={style} className="absolute z-[5] overflow-hidden rounded-md border-l-[3px] border-task bg-task/15" onClick={(e) => e.stopPropagation()}>
        <Chip item={item} compact />
      </div>
    );
  const e = item.occ.event;
  return (
    <button
      style={style}
      onClick={(x) => { x.stopPropagation(); planner?.openEvent(e.guid); }}
      className="absolute z-[5] flex flex-col overflow-hidden rounded-md border-l-[3px] border-event bg-event/20 px-1.5 py-0.5 text-left text-[12px] hover:bg-event/30"
    >
      <span className="truncate font-medium text-ink">{e.title || '제목 없는 일정'}</span>
      <span className="truncate text-[11px] text-ink-2">{timeLabel(item.start)}–{timeLabel(item.end)}{e.location ? ` · ${e.location}` : ''}</span>
    </button>
  );
}
