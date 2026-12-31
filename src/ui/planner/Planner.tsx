/**
 * 작업·일정 창을 어디서든 열 수 있게 하는 컨텍스트 (작업 화면, 캘린더, 노트, 알림 클릭).
 * 작업·일정 편집은 모달 하나로 한다: 고친 내용은 '저장'을 눌러야 들어간다(빈 작업이 남지 않도록).
 */
import { noteTitle as titleOf } from '../../core/diary';
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { parseAssignee } from '../../core/assign';
import { personLabel } from '../../core/comments';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, CalendarDays, Check, ChevronDown, FileText, Flag, MapPin, Pencil, Repeat as RepeatIcon, Trash2, TriangleAlert, UserRound, X } from 'lucide-react';
import { db } from '../../db/db';
import { useActiveNotes } from '../../db/liveNotes';
import { repo } from '../../db/repo';
import type { CalEvent, Priority, Repeat, Task } from '../../core/types';
import {
  addDays, dateLabel, editPatch, fromInputs, makeEvent, makeTask, normalizeEvent, normalizeTask, PRIORITY_LABEL, REMINDER_OPTIONS, REMINDERS_MAX, REPEAT_LABEL,
  startOfDay, timeLabel, toDateInput, toTimeInput, quickRemind,
} from '../../core/tasks';

const dueLabel = (at: number, allDay: boolean) => (allDay ? dateLabel(at) : `${dateLabel(at)} ${timeLabel(at)}`);
import { useDialogs, useSafe } from '../dialogs';
import { askNotificationPermission } from './alerts';
import { DescBox } from './DescBox';

type TaskReq = { kind: 'task'; guid?: string; init?: Partial<Task> };
type EventReq = { kind: 'event'; guid?: string; init?: Partial<CalEvent> & { start: number } };

export interface PlannerCtx {
  openTask(guid: string): void;
  newTask(init?: Partial<Task>): void;
  openEvent(guid: string): void;
  newEvent(init?: Partial<CalEvent> & { start?: number }): void;
  openNote(guid: string): void;
}
const Ctx = createContext<PlannerCtx | null>(null);
export const usePlanner = () => useContext(Ctx);

/** 다음 정각부터 1시간 */
export function nextHour(now = Date.now()): number {
  const d = new Date(now);
  d.setMinutes(0, 0, 0);
  return d.getTime() + 3_600_000;
}

/** 로그인했을 때: 작업 담당자 (사람 찾기·알림) */
export interface AssignHook {
  myId: string;
  myEmail: string;
  /** 노트를 볼 수 있는 사람 (담당자 후보) */
  people(noteGuid: string | null): Promise<string[]>;
  /** 저장한 작업을 서버에 올리고 담당자에게 알림 */
  notify(taskGuid: string): Promise<string>;
}

export function PlannerProvider({ children, openNote, assign }: { children: ReactNode; openNote(guid: string): void; assign?: AssignHook | null }) {
  const [req, setReq] = useState<TaskReq | EventReq | null>(null);
  const value: PlannerCtx = {
    openTask: (guid) => setReq({ kind: 'task', guid }),
    newTask: (init) => setReq({ kind: 'task', init }),
    openEvent: (guid) => setReq({ kind: 'event', guid }),
    newEvent: (init) => setReq({ kind: 'event', init: { ...init, start: init?.start ?? nextHour() } }),
    openNote,
  };
  return (
    <Ctx.Provider value={value}>
      {children}
      {req?.kind === 'task' && <TaskDialog req={req} assign={assign ?? null} onClose={() => setReq(null)} openNote={(g) => { setReq(null); openNote(g); }} />}
      {req?.kind === 'event' && <EventDialog req={req} onClose={() => setReq(null)} openNote={(g) => { setReq(null); openNote(g); }} />}
    </Ctx.Provider>
  );
}

// ── 공통 조각 ──

function Shell({ title, onClose, children, footer, hideTitle, top }: { title: string; onClose(): void; children: ReactNode; footer: ReactNode; hideTitle?: boolean; top?: ReactNode }) {
  return (
    <div className="sn-backdrop fixed inset-0 z-40 flex items-center justify-center p-4" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="flex max-h-[90vh] w-[490px] max-w-full flex-col rounded-xl border border-line/70 bg-app shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="flex items-center justify-between gap-2 px-5 pt-3">
          {hideTitle ? top : <h2 className="text-[15px] font-semibold text-ink">{title}</h2>}
          {!hideTitle && <button onClick={onClose} aria-label="닫기" className="ml-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-surface hover:text-ink"><X size={18} /></button>}
        </div>
        <div className="flex-1 overflow-y-auto px-5 pb-1">{children}</div>
        <div className="flex items-center gap-2 px-5 pb-4 pt-4">{footer}</div>
      </div>
    </div>
  );
}

/** 왼쪽 라벨 열(아이콘 + 굵은 이름) │ 오른쪽 내용 — Evernote 작업 창 줄 */
export function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-[49px] items-start gap-3 py-2">
      <span className="flex h-8 w-[110px] shrink-0 items-center gap-2.5 text-[13px] font-semibold text-ink max-sm:w-8">
        <span className="flex w-4 justify-center text-ink-2" aria-hidden>{icon}</span>
        <span className="max-sm:hidden">{label}</span>
      </span>
      <div className="flex min-h-8 min-w-0 flex-1 flex-wrap items-center gap-2" role="group" aria-label={`${label} 항목`}>{children}</div>
    </div>
  );
}

const inputCls = 'h-8 rounded-md border border-line bg-panel px-2 text-[14px] text-ink outline-none focus:border-accent disabled:opacity-40';
const chipCls = (on: boolean) => `h-[27px] rounded-md border px-1.5 text-[13px] font-medium transition-colors ${on ? 'border-accent bg-accent text-white' : 'border-line/60 bg-surface text-ink hover:bg-line'}`;
const btnGhost = 'h-[34px] rounded-lg border border-line px-4 text-[13px] font-semibold text-ink hover:bg-surface';
const btnMain = 'h-[34px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-on-primary hover:brightness-105';

/** Evernote식 작은 켜기/끄기 */
function MiniSwitch({ on, label, onChange }: { on: boolean; label: string; onChange(v: boolean): void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}
      className={`relative h-5 w-[30px] shrink-0 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-line'}`}>
      <span className={`absolute top-[3px] h-[14px] w-[14px] rounded-full bg-white shadow transition-[left] ${on ? 'left-[13px]' : 'left-[3px]'}`} />
    </button>
  );
}

function RepeatField({ value, onChange, disabled }: { value: Repeat | null; onChange(r: Repeat | null): void; disabled?: boolean }) {
  return (
    <>
      <select aria-label="반복" disabled={disabled} className={`${chipCls(!!value)} disabled:opacity-40`} value={value?.freq ?? ''} onChange={(e) => onChange(e.target.value ? { freq: e.target.value as Repeat['freq'], interval: value?.interval ?? 1 } : null)}>
        <option value="">↻ 반복</option>
        {(Object.keys(REPEAT_LABEL) as Repeat['freq'][]).map((f) => <option key={f} value={f}>{REPEAT_LABEL[f]}</option>)}
      </select>
      {value && (
        <label className="flex items-center gap-1 text-[12px] text-ink-2">
          <input aria-label="반복 간격" type="number" min={1} max={999} className={`${inputCls} w-16`} value={value.interval} onChange={(e) => onChange({ ...value, interval: Math.max(1, Number(e.target.value) || 1) })} />
          {{ daily: '일', weekly: '주', monthly: '개월', yearly: '년' }[value.freq]}마다
        </label>
      )}
    </>
  );
}

/** 정해진 시각 알림 — Evernote 작업 창 'Reminder': [1시간 뒤] [4시간 뒤] [✎ 직접]. 고르면 그 시각 칩 하나와 ✕ */
function RemindAtField({ value, onChange }: { value: number | null; onChange(v: number | null): void }) {
  if (value != null) {
    return (
      <span className={`${chipCls(true)} flex items-center gap-1`}>
        <Bell size={12} /> {dateLabel(value)} {timeLabel(value)}
        <label className="relative ml-0.5 flex cursor-pointer items-center" title="시각 바꾸기">
          <Pencil size={11} />
          <input type="datetime-local" aria-label="알림 시각 바꾸기" className="absolute inset-0 cursor-pointer opacity-0 [color-scheme:inherit]"
            value={`${toDateInput(value)}T${toTimeInput(value)}`}
            onClick={(e) => { try { (e.currentTarget as HTMLInputElement).showPicker?.(); } catch { /* 지원 안 함 */ } }}
            onChange={(e) => e.target.value && onChange(new Date(e.target.value).getTime())} />
        </label>
        <button type="button" aria-label="알림 지우기" onClick={() => onChange(null)} className="ml-0.5 rounded-full hover:text-ink"><X size={12} /></button>
      </span>
    );
  }
  return (
    <>
      <button type="button" className={chipCls(false)} onClick={() => onChange(quickRemind(1))}>1시간 뒤</button>
      <button type="button" className={chipCls(false)} onClick={() => onChange(quickRemind(4))}>4시간 뒤</button>
      <label className={`${chipCls(false)} relative flex cursor-pointer items-center gap-1`}>
        <Pencil size={12} /> 직접
        <input type="datetime-local" aria-label="알림 시각" className="absolute inset-0 cursor-pointer opacity-0 [color-scheme:inherit]" value=""
          onClick={(e) => { try { (e.currentTarget as HTMLInputElement).showPicker?.(); } catch { /* 지원 안 함 */ } }}
          onChange={(e) => e.target.value && onChange(new Date(e.target.value).getTime())} />
      </label>
    </>
  );
}

function RemindersField({ value, onChange, disabled }: { value: number[]; onChange(v: number[]): void; disabled?: boolean }) {
  // Evernote처럼 칩 두 개 + '직접' — 나머지 선택지는 '직접' 목록에, 고른 것은 칩으로 보인다
  const main = [60, 1440];
  const shown = REMINDER_OPTIONS.filter((o) => main.includes(o.minutes) || value.includes(o.minutes)).sort((a, b) => a.minutes - b.minutes);
  const rest = REMINDER_OPTIONS.filter((o) => !shown.includes(o));
  const full = value.length >= REMINDERS_MAX;
  return (
    <>
      {shown.map((o) => {
        const on = value.includes(o.minutes);
        return (
          <button key={o.minutes} type="button" disabled={disabled || (!on && full)} aria-pressed={on}
            onClick={() => onChange(on ? value.filter((m) => m !== o.minutes) : [...value, o.minutes])}
            className={`${chipCls(on)} disabled:opacity-40`}>{o.label}</button>
        );
      })}
      {rest.length > 0 && (
        <label className={`${chipCls(false)} relative flex items-center gap-1 ${disabled || full ? 'opacity-40' : 'cursor-pointer'}`}>
          <Pencil size={12} /> 직접
          <select aria-label="알림 직접 고르기" disabled={disabled || full} value="" onChange={(e) => e.target.value && onChange([...value, Number(e.target.value)])} className="absolute inset-0 cursor-pointer opacity-0">
            <option value="">알림 고르기</option>
            {rest.map((o) => <option key={o.minutes} value={o.minutes}>{o.label}</option>)}
          </select>
        </label>
      )}
    </>
  );
}

/** 담당자: 이메일 입력 + 노트를 볼 수 있는 사람 제안 */
function AssigneeField({ value, onChange, noteGuid, assign }: { value: string; onChange(v: string): void; noteGuid: string | null; assign: AssignHook | null }) {
  const [people, setPeople] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    if (assign) assign.people(noteGuid).then((p) => live && setPeople(p), () => undefined);
    return () => { live = false; };
  }, [assign, noteGuid]);
  return (
    <>
      <input
        type="email"
        list="sn-assignee-people"
        aria-label="담당자 이메일"
        placeholder={assign ? '이메일 (비우면 담당자 없음)' : '로그인하면 맡길 수 있습니다'}
        disabled={!assign}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${inputCls} min-w-0 flex-1`}
      />
      <datalist id="sn-assignee-people">{people.map((p) => <option key={p} value={p} />)}</datalist>
      {assign && value.trim().toLowerCase() !== assign.myEmail.toLowerCase() && (
        <button type="button" className={chipCls(false)} onClick={() => onChange(assign.myEmail)}>나</button>
      )}
      {value && <button type="button" onClick={() => onChange('')} className="text-[12px] text-ink-3 hover:text-ink">지우기</button>}
      <span className="w-full text-[11px] leading-4 text-ink-3">담당자는 '작업 → 나에게 맡겨진 작업'에서 보고 끝냄 표시를 할 수 있습니다. 노트를 공유해야 노트도 열 수 있습니다.</span>
    </>
  );
}

/** 노트 고르기 (최근 고친 순) */
function NotePicker({ value, onChange, overlay }: { value: string | null; onChange(g: string | null): void; overlay?: boolean }) {
  const active = useActiveNotes();
  const notes = useMemo(() => [...active].sort((a, b) => b.updated - a.updated), [active]);
  return (
    <select aria-label="노트" className={overlay ? 'absolute inset-0 cursor-pointer opacity-0' : `${inputCls} min-w-0 max-w-[260px] flex-1`} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">노트 없음</option>
      {notes.slice(0, 500).map((n) => <option key={n.guid} value={n.guid}>{titleOf(n)}</option>)}
    </select>
  );
}

// ── 작업 ──

function TaskDialog({ req, onClose, openNote, assign }: { req: TaskReq; onClose(): void; openNote(g: string): void; assign: AssignHook | null }) {
  const stored = useLiveQuery(async () => (req.guid ? ((await db.tasks.get(req.guid)) ?? null) : null), [req.guid]);
  if (req.guid && stored === undefined) return null;
  if (req.guid && !stored) return null;
  return <TaskForm initial={stored ?? makeTask(req.init)} isNew={!stored} onClose={onClose} openNote={openNote} assign={assign} />;
}

function TaskForm({ initial, isNew, onClose, openNote, assign }: { initial: Task; isNew: boolean; onClose(): void; openNote(g: string): void; assign: AssignHook | null }) {
  const [t, setT] = useState(initial);
  const [who, setWho] = useState(initial.assignee?.email ?? '');
  const { toast } = useDialogs();
  const set = (p: Partial<Task>) => setT((x) => ({ ...x, ...p }));
  const safe = useSafe();
  const { confirm } = useDialogs();
  const hasDue = t.due != null;
  const [needTitle, setNeedTitle] = useState(false);

  const save = async () => {
    if (!t.title.trim()) { setNeedTitle(true); document.getElementById('task-title')?.focus(); return; }
    let assignee: Task['assignee'] = null;
    try {
      assignee = parseAssignee(who, who.trim().toLowerCase() === initial.assignee?.email ? initial.assignee?.name : personLabel(who.trim()));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      return;
    }
    const changedTo = assignee && assignee.email !== initial.assignee?.email && assignee.email !== assign?.myEmail.toLowerCase() ? assignee.email : null;
    const ok = await safe(async () => {
      const clean = normalizeTask({ ...t, assignee, title: t.title.trim() });
      if (isNew) await repo.createTask(clean);
      else await repo.updateTask(clean.guid, editPatch(initial, clean));
      return true;
    });
    if (ok) {
      if (t.reminders.length || t.remindAt != null) void askNotificationPermission();
      if (changedTo && assign) void assign.notify(t.guid).then(toast, (e) => toast(e instanceof Error ? e.message : String(e)));
      onClose();
    }
  };
  const setDue = (date: string, time: string, allDay: boolean) => {
    const at = fromInputs(date, allDay ? '00:00' : time || '09:00');
    set({ due: at, dueAllDay: allDay });
  };
  const today = startOfDay(Date.now());

  const noteTitle = useLiveQuery(async () => (t.noteGuid ? titleOf((await db.notes.get(t.noteGuid)) ?? { title: '' }) : null), [t.noteGuid]);

  return (
    <Shell
      title={isNew ? '새 작업' : '작업'}
      hideTitle
      top={
        // 작업이 들어갈 곳 (Evernote: 'Things to do ▾')
        <label className="relative flex h-8 min-w-0 cursor-pointer items-center gap-1.5 rounded-md px-1.5 text-[13px] font-medium text-ink-2 hover:bg-surface hover:text-ink">
          <FileText size={14} className="shrink-0" />
          <span className="truncate">{noteTitle ?? '노트 없음'}</span>
          <ChevronDown size={14} className="shrink-0" />
          <NotePicker value={t.noteGuid} onChange={(noteGuid) => set({ noteGuid })} overlay />
        </label>
      }
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button
              onClick={async () => {
                if (await confirm({ title: '작업 삭제', body: `'${t.title || '제목 없는 작업'}'을(를) 삭제합니다.`, confirmText: '삭제', danger: true })) {
                  await safe(() => repo.deleteTask(t.guid));
                  onClose();
                }
              }}
              className="flex h-[34px] items-center rounded-lg px-1 text-[13px] font-medium text-danger hover:underline"
            >
              작업 삭제
            </button>
          )}
          {!isNew && t.noteGuid && <button type="button" onClick={() => openNote(t.noteGuid!)} className="h-[34px] rounded-lg px-2 text-[13px] font-medium text-link hover:underline">노트 열기</button>}
          <span className="flex-1" />
          <button onClick={onClose} className={btnGhost}>취소</button>
          <button onClick={save} className={btnMain}>{isNew ? '작업 만들기' : '저장'}</button>
        </>
      }
    >
      <div className="flex items-center gap-2.5 pb-2 pt-0.5">
        <button type="button" role="checkbox" aria-checked={!!t.completed} aria-label="완료" onClick={() => set({ completed: t.completed ? null : Date.now() })}
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-[1.5px] ${t.completed ? 'border-task bg-task text-white' : 'border-ink-3 hover:border-task'}`}>
          {t.completed && <Check size={12} strokeWidth={3} />}
        </button>
        <input
          autoFocus
          value={t.title}
          id="task-title"
          placeholder="작업 입력"
          aria-label="작업 이름"
          aria-invalid={needTitle}
          aria-describedby={needTitle ? 'task-title-err' : undefined}
          onChange={(e) => { set({ title: e.target.value }); if (e.target.value.trim()) setNeedTitle(false); }}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } }}
          className="h-8 min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-ink outline-none placeholder:font-normal placeholder:text-ink-3"
        />
      </div>
      {needTitle && <p id="task-title-err" role="alert" className="-mt-2 mb-2 pl-8 text-[15px] text-danger">필수 항목입니다</p>}
      <Row icon={<Pencil size={16} />} label="설명">
        <DescBox value={t.description} onChange={(description) => set({ description })} placeholder="이 작업은 무엇인가요?" label="설명" />
      </Row>
      <Row icon={<CalendarDays size={16} />} label="마감일">
        <button type="button" aria-pressed={hasDue && t.dueAllDay && t.due === today} className={chipCls(hasDue && t.dueAllDay && t.due === today)} onClick={() => set({ due: today, dueAllDay: true })}>오늘</button>
        <button type="button" aria-pressed={hasDue && t.dueAllDay && t.due === addDays(today, 1)} className={chipCls(hasDue && t.dueAllDay && t.due === addDays(today, 1))} onClick={() => set({ due: addDays(today, 1), dueAllDay: true })}>내일</button>
        <label className={`${chipCls(hasDue && t.due !== today && t.due !== addDays(today, 1))} relative flex cursor-pointer items-center gap-1`}>
          <Pencil size={12} />
          {hasDue && (t.due !== today && t.due !== addDays(today, 1) || !t.dueAllDay) ? dueLabel(t.due!, t.dueAllDay) : '직접'}
          <input type="date" aria-label="마감 날짜" className="absolute inset-0 cursor-pointer opacity-0 [color-scheme:inherit]" value={hasDue ? toDateInput(t.due!) : ''}
            onClick={(e) => { try { (e.currentTarget as HTMLInputElement).showPicker?.(); } catch { /* 지원 안 함 */ } }}
            onChange={(e) => (e.target.value ? setDue(e.target.value, hasDue ? toTimeInput(t.due!) : '09:00', hasDue ? t.dueAllDay : true) : set({ due: null }))} />
        </label>
        <RepeatField value={t.repeat} onChange={(repeat) => set({ repeat })} disabled={!hasDue} />
        {hasDue && (
          <div className="flex w-full items-center gap-3 text-[12px] text-ink-2">
            {t.dueAllDay
              ? <button type="button" onClick={() => setDue(toDateInput(t.due!), '09:00', false)} className="text-link hover:underline">시간 추가</button>
              : <>
                  <input type="time" aria-label="마감 시각" className={`${inputCls} h-7 text-[12px]`} value={toTimeInput(t.due!)} onChange={(e) => setDue(toDateInput(t.due!), e.target.value, false)} />
                  <button type="button" onClick={() => setDue(toDateInput(t.due!), '00:00', true)} className="hover:text-ink">시간 빼기</button>
                </>}
            <button type="button" onClick={() => set({ due: null, repeat: null })} className="text-ink-3 hover:text-ink">지우기</button>
          </div>
        )}
      </Row>
      <Row icon={<Bell size={16} />} label="알림">
        <RemindAtField value={t.remindAt ?? null} onChange={(remindAt) => set({ remindAt })} />
        {hasDue && (
          <div className="flex w-full flex-wrap items-center gap-2" role="group" aria-label="마감 기준 알림">
            <span className="text-[12px] text-ink-3">마감 기준</span>
            <RemindersField value={t.reminders} onChange={(reminders) => set({ reminders })} />
          </div>
        )}
      </Row>
      {(assign || initial.assignee) && (
        <Row icon={<UserRound size={16} />} label="담당자">
          <AssigneeField value={who} onChange={setWho} noteGuid={t.noteGuid} assign={assign} />
        </Row>
      )}
      <Row icon={<TriangleAlert size={16} />} label="우선순위">
        {(['low', 'medium', 'high'] as Priority[]).map((p) => (
          <button key={p} type="button" aria-pressed={t.priority === p} className={chipCls(t.priority === p)} onClick={() => set({ priority: t.priority === p ? null : p })}>{PRIORITY_LABEL[p]}</button>
        ))}
      </Row>
      <Row icon={<Flag size={16} />} label="플래그">
        <MiniSwitch on={t.flagged} label="플래그" onChange={(flagged) => set({ flagged })} />
      </Row>
    </Shell>
  );
}

// ── 일정 ──

function EventDialog({ req, onClose, openNote }: { req: EventReq; onClose(): void; openNote(g: string): void }) {
  const stored = useLiveQuery(async () => (req.guid ? ((await db.events.get(req.guid)) ?? null) : null), [req.guid]);
  if (req.guid && !stored) return null;
  return <EventForm initial={stored ?? makeEvent(req.init ?? { start: nextHour() })} isNew={!stored} onClose={onClose} openNote={openNote} />;
}

function EventForm({ initial, isNew, onClose, openNote }: { initial: CalEvent; isNew: boolean; onClose(): void; openNote(g: string): void }) {
  const [e, setE] = useState(initial);
  const set = (p: Partial<CalEvent>) => setE((x) => ({ ...x, ...p }));
  const safe = useSafe();
  const { confirm } = useDialogs();
  // 종일 일정의 end는 다음 날 0시라서, 화면에는 마지막 날로 보여 준다
  const endShown = e.allDay ? addDays(e.end, -1) : e.end;
  const [needTitle, setNeedTitle] = useState(false);

  const persist = async () => {
    if (!e.title.trim()) { setNeedTitle(true); document.getElementById('event-title')?.focus(); return null; }
    const clean = normalizeEvent({ ...e, title: e.title.trim() });
    if (isNew) await repo.createEvent(clean);
    else await repo.updateEvent(clean.guid, editPatch(initial, clean));
    return clean;
  };
  const save = async () => {
    const ok = await safe(persist);
    if (ok) {
      if (e.reminders.length) void askNotificationPermission();
      onClose();
    }
  };
  const setStart = (date: string, time: string) => {
    const s = fromInputs(date, e.allDay ? '00:00' : time);
    if (s == null) return;
    set({ start: s, end: s + Math.max(e.end - e.start, e.allDay ? 86_400_000 : 30 * 60_000) }); // 길이 유지
  };
  const setEnd = (date: string, time: string) => {
    const t = fromInputs(date, e.allDay ? '00:00' : time);
    if (t == null) return;
    set({ end: e.allDay ? addDays(t, 1) : t });
  };

  return (
    <Shell
      title={isNew ? '새 일정' : '일정'}
      onClose={onClose}
      footer={
        <>
          {!isNew && (
            <button
              onClick={async () => {
                if (await confirm({ title: '일정 삭제', body: `'${e.title || '제목 없는 일정'}'${e.repeat ? '(반복 전체)' : ''}을(를) 삭제합니다.`, confirmText: '삭제', danger: true })) {
                  await safe(() => repo.deleteEvent(e.guid));
                  onClose();
                }
              }}
              className="flex h-10 items-center gap-1.5 rounded-lg px-3 text-[14px] font-medium text-danger hover:bg-surface"
            >
              <Trash2 size={14} /> 삭제
            </button>
          )}
          <span className="flex-1" />
          <button onClick={onClose} className={btnGhost}>취소</button>
          <button onClick={save} className={btnMain}>{isNew ? '일정 만들기' : '저장'}</button>
        </>
      }
    >
      <input
        autoFocus
        value={e.title}
        id="event-title"
        placeholder="일정 이름"
        aria-label="일정 이름"
        aria-invalid={needTitle}
        aria-describedby={needTitle ? 'event-title-err' : undefined}
        onChange={(x) => { set({ title: x.target.value }); if (x.target.value.trim()) setNeedTitle(false); }}
        onKeyDown={(x) => { if (x.key === 'Enter' && !x.nativeEvent.isComposing) { x.preventDefault(); void save(); } }}
        className="h-10 w-full rounded-lg border border-line bg-panel px-3 text-[15px] font-medium text-ink outline-none focus:border-accent"
      />
      {needTitle && <p id="event-title-err" role="alert" className="mt-1.5 text-[15px] text-danger">필수 항목입니다</p>}
      {e.external && (
        <p className="mt-1.5 text-[12px] text-ink-3">{e.external.provider === 'google' ? '구글 캘린더' : '아웃룩 캘린더'}와 연결된 일정 · 고치거나 지우면 그쪽에도 반영됩니다</p>
      )}
      <Row icon={<CalendarDays size={16} />} label="시간">
        <div className="flex w-full flex-wrap items-center gap-1.5">
          <input type="date" aria-label="시작 날짜" className={inputCls} value={toDateInput(e.start)} onChange={(x) => setStart(x.target.value, toTimeInput(e.start))} />
          {!e.allDay && <input type="time" aria-label="시작 시각" className={inputCls} value={toTimeInput(e.start)} onChange={(x) => setStart(toDateInput(e.start), x.target.value)} />}
          <span className="text-ink-3">–</span>
          <input type="date" aria-label="끝 날짜" className={inputCls} value={toDateInput(endShown)} onChange={(x) => setEnd(x.target.value, toTimeInput(e.end))} />
          {!e.allDay && <input type="time" aria-label="끝 시각" className={inputCls} value={toTimeInput(e.end)} onChange={(x) => setEnd(toDateInput(e.end), x.target.value)} />}
        </div>
        <label className="flex items-center gap-1 text-[12px] text-ink-2">
          <input
            type="checkbox"
            checked={e.allDay}
            onChange={(x) => {
              if (x.target.checked) set({ allDay: true, start: startOfDay(e.start), end: Math.max(addDays(startOfDay(e.end - 1), 1), addDays(startOfDay(e.start), 1)) });
              else { const s = startOfDay(e.start) + 9 * 3_600_000; set({ allDay: false, start: s, end: s + 3_600_000 }); }
            }}
          />
          하루 종일
        </label>
      </Row>
      <Row icon={<RepeatIcon size={16} />} label="반복">
        <RepeatField value={e.repeat} onChange={(repeat) => set({ repeat })} />
      </Row>
      <Row icon={<Bell size={16} />} label={`알림 (최대 ${REMINDERS_MAX}개)`}>
        <RemindersField value={e.reminders} onChange={(reminders) => set({ reminders })} />
      </Row>
      <Row icon={<MapPin size={16} />} label="장소">
        <input value={e.location} placeholder="장소" aria-label="장소" onChange={(x) => set({ location: x.target.value })} className={`${inputCls} flex-1`} />
      </Row>
      <textarea
        value={e.description}
        placeholder="설명 추가"
        aria-label="설명"
        rows={2}
        onChange={(x) => set({ description: x.target.value })}
        className="mt-1 w-full resize-y rounded-lg border border-line bg-panel px-3 py-2 text-[13px] text-ink outline-none focus:border-accent"
      />
      <Row icon={<span className="text-[13px]">📝</span>} label="노트">
        <NotePicker value={e.noteGuid} onChange={(noteGuid) => set({ noteGuid })} />
        {e.noteGuid ? (
          <button type="button" onClick={() => openNote(e.noteGuid!)} className="text-[12px] text-link hover:underline">노트 열기</button>
        ) : (
          <button
            type="button"
            onClick={async () => {
              const saved = await safe(persist);
              if (!saved) return;
              const n = await safe(() => repo.createNoteForEvent(saved.guid));
              if (n) openNote(n.guid);
            }}
            className="text-[12px] text-link hover:underline"
          >
            회의 노트 만들기
          </button>
        )}
      </Row>
    </Shell>
  );
}
