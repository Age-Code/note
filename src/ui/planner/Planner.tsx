/**
 * 작업·일정 창을 어디서든 열 수 있게 하는 컨텍스트 (작업 화면, 캘린더, 노트, 알림 클릭).
 * 작업·일정 편집은 모달 하나로 한다: 고친 내용은 '저장'을 눌러야 들어간다(빈 작업이 남지 않도록).
 */
import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { parseAssignee } from '../../core/assign';
import { personLabel } from '../../core/comments';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, CalendarDays, Flag, MapPin, Repeat as RepeatIcon, Trash2, UserRound, X } from 'lucide-react';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import type { CalEvent, Priority, Repeat, Task } from '../../core/types';
import {
  addDays, editPatch, fromInputs, makeEvent, makeTask, normalizeEvent, normalizeTask, PRIORITY_LABEL, REMINDER_OPTIONS, REMINDERS_MAX, REPEAT_LABEL,
  startOfDay, toDateInput, toTimeInput,
} from '../../core/tasks';
import { useDialogs, useSafe } from '../dialogs';
import { askNotificationPermission } from './alerts';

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

function Shell({ title, onClose, children, footer }: { title: string; onClose(): void; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/20 backdrop-blur-[2px]" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className="flex max-h-[90vh] w-[480px] flex-col rounded-2xl border border-line bg-app shadow-modal"
        onMouseDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && onClose()}
      >
        <div className="flex items-center justify-between px-6 pb-2 pt-5">
          <h2 className="text-[18px] font-semibold text-ink">{title}</h2>
          <button onClick={onClose} aria-label="닫기" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><X size={16} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 pb-2">{children}</div>
        <div className="flex items-center gap-2 border-t border-line px-6 py-3">{footer}</div>
      </div>
    </div>
  );
}

export function Row({ icon, label, children }: { icon: ReactNode; label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-10 items-start gap-3 py-1.5">
      <span className="mt-2 shrink-0 text-ink-2" title={label} aria-hidden>{icon}</span>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" role="group" aria-label={label}>{children}</div>
    </div>
  );
}

const inputCls = 'h-8 rounded-md border border-line bg-panel px-2 text-[13px] text-ink outline-none focus:border-accent disabled:opacity-40';
const chipCls = (on: boolean) => `h-7 rounded-full px-2.5 text-[12px] font-medium ${on ? 'bg-accent text-white' : 'bg-surface text-ink-2 hover:text-ink'}`;

function RepeatField({ value, onChange, disabled }: { value: Repeat | null; onChange(r: Repeat | null): void; disabled?: boolean }) {
  return (
    <>
      <select aria-label="반복" disabled={disabled} className={inputCls} value={value?.freq ?? ''} onChange={(e) => onChange(e.target.value ? { freq: e.target.value as Repeat['freq'], interval: value?.interval ?? 1 } : null)}>
        <option value="">반복 안 함</option>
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

function RemindersField({ value, onChange, disabled }: { value: number[]; onChange(v: number[]): void; disabled?: boolean }) {
  return (
    <>
      {REMINDER_OPTIONS.map((o) => {
        const on = value.includes(o.minutes);
        return (
          <button
            key={o.minutes}
            type="button"
            disabled={disabled || (!on && value.length >= REMINDERS_MAX)}
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((m) => m !== o.minutes) : [...value, o.minutes])}
            className={`${chipCls(on)} disabled:opacity-40`}
          >
            {o.label}
          </button>
        );
      })}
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
function NotePicker({ value, onChange }: { value: string | null; onChange(g: string | null): void }) {
  const notes = useLiveQuery(() => db.notes.filter((n) => n.active).toArray(), []) ?? [];
  notes.sort((a, b) => b.updated - a.updated);
  return (
    <select aria-label="노트" className={`${inputCls} min-w-0 max-w-[260px] flex-1`} value={value ?? ''} onChange={(e) => onChange(e.target.value || null)}>
      <option value="">노트 없음</option>
      {notes.slice(0, 500).map((n) => <option key={n.guid} value={n.guid}>{n.title || '제목 없음'}</option>)}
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

  const save = async () => {
    let assignee: Task['assignee'] = null;
    try {
      assignee = parseAssignee(who, who.trim().toLowerCase() === initial.assignee?.email ? initial.assignee?.name : personLabel(who.trim()));
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e));
      return;
    }
    const changedTo = assignee && assignee.email !== initial.assignee?.email && assignee.email !== assign?.myEmail.toLowerCase() ? assignee.email : null;
    const ok = await safe(async () => {
      const clean = normalizeTask({ ...t, assignee, title: t.title.trim() || '제목 없는 작업' });
      if (isNew) await repo.createTask(clean);
      else await repo.updateTask(clean.guid, editPatch(initial, clean));
      return true;
    });
    if (ok) {
      if (t.reminders.length) void askNotificationPermission();
      if (changedTo && assign) void assign.notify(t.guid).then(toast, (e) => toast(e instanceof Error ? e.message : String(e)));
      onClose();
    }
  };
  const setDue = (date: string, time: string, allDay: boolean) => {
    const at = fromInputs(date, allDay ? '00:00' : time || '09:00');
    set({ due: at, dueAllDay: allDay });
  };
  const today = startOfDay(Date.now());

  return (
    <Shell
      title={isNew ? '새 작업' : '작업'}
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
              className="flex h-9 items-center gap-1 rounded-full px-3 text-[13px] font-medium text-danger hover:bg-surface"
            >
              <Trash2 size={14} /> 삭제
            </button>
          )}
          <span className="flex-1" />
          <button onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-ink-2 hover:bg-surface">취소</button>
          <button onClick={save} className="h-9 rounded-full bg-primary px-4 text-[14px] font-semibold text-on-primary">저장</button>
        </>
      }
    >
      <div className="flex items-center gap-2">
        <input type="checkbox" aria-label="완료" checked={!!t.completed} onChange={(e) => set({ completed: e.target.checked ? Date.now() : null })} className="h-4 w-4 accent-[var(--task)]" />
        <input
          autoFocus
          value={t.title}
          placeholder="작업 이름"
          aria-label="작업 이름"
          onChange={(e) => set({ title: e.target.value })}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void save(); } }}
          className="h-10 flex-1 rounded-lg border border-line bg-panel px-3 text-[15px] font-medium text-ink outline-none focus:border-accent"
        />
      </div>
      <textarea
        value={t.description}
        placeholder="설명 추가"
        aria-label="설명"
        rows={2}
        onChange={(e) => set({ description: e.target.value })}
        className="mt-2 w-full resize-y rounded-lg border border-line bg-panel px-3 py-2 text-[13px] text-ink outline-none focus:border-accent"
      />
      <Row icon={<CalendarDays size={16} />} label="마감일">
        <input type="date" aria-label="마감 날짜" className={inputCls} value={hasDue ? toDateInput(t.due!) : ''} onChange={(e) => (e.target.value ? setDue(e.target.value, hasDue ? toTimeInput(t.due!) : '09:00', hasDue ? t.dueAllDay : true) : set({ due: null }))} />
        {hasDue && !t.dueAllDay && <input type="time" aria-label="마감 시각" className={inputCls} value={toTimeInput(t.due!)} onChange={(e) => setDue(toDateInput(t.due!), e.target.value, false)} />}
        {hasDue && (
          <label className="flex items-center gap-1 text-[12px] text-ink-2">
            <input type="checkbox" checked={t.dueAllDay} onChange={(e) => setDue(toDateInput(t.due!), toTimeInput(t.due!) === '00:00' ? '09:00' : toTimeInput(t.due!), e.target.checked)} /> 시간 없이
          </label>
        )}
        {!hasDue && (
          <>
            <button type="button" className={chipCls(false)} onClick={() => set({ due: today, dueAllDay: true })}>오늘</button>
            <button type="button" className={chipCls(false)} onClick={() => set({ due: addDays(today, 1), dueAllDay: true })}>내일</button>
            <button type="button" className={chipCls(false)} onClick={() => set({ due: addDays(today, 7), dueAllDay: true })}>다음 주</button>
          </>
        )}
        {hasDue && <button type="button" onClick={() => set({ due: null })} className="text-[12px] text-ink-3 hover:text-ink">지우기</button>}
      </Row>
      <Row icon={<RepeatIcon size={16} />} label="반복">
        <RepeatField value={t.repeat} onChange={(repeat) => set({ repeat })} disabled={!hasDue} />
        {!hasDue && <span className="text-[12px] text-ink-3">마감일을 정하면 쓸 수 있습니다</span>}
      </Row>
      <Row icon={<Bell size={16} />} label={`알림 (최대 ${REMINDERS_MAX}개)`}>
        <RemindersField value={t.reminders} onChange={(reminders) => set({ reminders })} disabled={!hasDue} />
      </Row>
      <Row icon={<Flag size={16} />} label="플래그·우선순위">
        <button type="button" aria-pressed={t.flagged} onClick={() => set({ flagged: !t.flagged })} className={`flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] font-medium ${t.flagged ? 'bg-danger/15 text-danger' : 'bg-surface text-ink-2'}`}>
          <Flag size={12} fill={t.flagged ? 'currentColor' : 'none'} /> 플래그
        </button>
        <select aria-label="우선순위" className={inputCls} value={t.priority ?? ''} onChange={(e) => set({ priority: (e.target.value || null) as Priority | null })}>
          <option value="">우선순위 없음</option>
          {(['high', 'medium', 'low'] as Priority[]).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
        </select>
      </Row>
      <Row icon={<span className="text-[13px]">📝</span>} label="노트">
        <NotePicker value={t.noteGuid} onChange={(noteGuid) => set({ noteGuid })} />
        {t.noteGuid && <button type="button" onClick={() => openNote(t.noteGuid!)} className="text-[12px] text-link hover:underline">노트 열기</button>}
      </Row>
      {(assign || initial.assignee) && (
        <Row icon={<UserRound size={16} />} label="담당자">
          <AssigneeField value={who} onChange={setWho} noteGuid={t.noteGuid} assign={assign} />
        </Row>
      )}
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

  const persist = async () => {
    const clean = normalizeEvent({ ...e, title: e.title.trim() || '제목 없는 일정' });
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
              className="flex h-9 items-center gap-1 rounded-full px-3 text-[13px] font-medium text-danger hover:bg-surface"
            >
              <Trash2 size={14} /> 삭제
            </button>
          )}
          <span className="flex-1" />
          <button onClick={onClose} className="h-9 rounded-full px-4 text-[14px] text-ink-2 hover:bg-surface">취소</button>
          <button onClick={save} className="h-9 rounded-full bg-primary px-4 text-[14px] font-semibold text-on-primary">저장</button>
        </>
      }
    >
      <input
        autoFocus
        value={e.title}
        placeholder="일정 이름"
        aria-label="일정 이름"
        onChange={(x) => set({ title: x.target.value })}
        onKeyDown={(x) => { if (x.key === 'Enter' && !x.nativeEvent.isComposing) { x.preventDefault(); void save(); } }}
        className="h-10 w-full rounded-lg border border-line bg-panel px-3 text-[15px] font-medium text-ink outline-none focus:border-accent"
      />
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
