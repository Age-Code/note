/**
 * 노트 리마인더 (노트 하단 바의 종 아이콘, 명세 ④). 날짜·시각을 달거나 날짜 없이 리마인더 목록에만 올린다.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, ArrowRight, Bell, BellRing } from 'lucide-react';
import type { Note } from '../../core/types';
import { addDays, dateLabel, fromInputs, startOfDay, timeLabel, toDateInput, toTimeInput } from '../../core/tasks';
import { monthGrid } from './calendarGrid';
import { repo } from '../../db/repo';
import { useSafe } from '../dialogs';
import { askNotificationPermission } from './alerts';

export function reminderText(n: Pick<Note, 'attributes'>): string {
  const a = n.attributes;
  if (a.reminderOrder == null) return '';
  if (a.reminderDoneTime) return '리마인더 완료';
  if (a.reminderTime == null) return '리마인더';
  return `${dateLabel(a.reminderTime)} ${timeLabel(a.reminderTime)}`;
}

export function ReminderButton({ note, disabled }: { note: Note; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const a = note.attributes;
  const has = a.reminderOrder != null;
  const overdue = has && !a.reminderDoneTime && a.reminderTime != null && a.reminderTime < Date.now();
  return (
    <div className="relative shrink-0">
      <button
        disabled={disabled}
        onClick={() => setOpen(true)}
        aria-label={has ? `리마인더: ${reminderText(note)}` : '리마인더 추가'}
        title={has ? `리마인더: ${reminderText(note)}` : '리마인더 추가'}
        className={`flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] hover:bg-surface disabled:opacity-40 ${has && !a.reminderDoneTime ? (overdue ? 'text-danger' : 'text-accent') : 'text-ink-2'}`}
      >
        {has && !a.reminderDoneTime ? <BellRing size={15} /> : <Bell size={15} />}
        {has && <span className={a.reminderDoneTime ? 'line-through' : ''}>{reminderText(note)}</span>}
      </button>
      {open && <ReminderDialog note={note} onClose={() => setOpen(false)} />}
    </div>
  );
}

const WEEK = ['월', '화', '수', '목', '금', '토', '일'];
const NINE = 9 * 3_600_000;

/** Evernote 'Add a reminder': 왼쪽 빠른 선택(내일·2일 뒤·1주 뒤 오전 9시, 날짜 없이), 오른쪽 달력, 아래 취소·추가 */
function ReminderDialog({ note, onClose }: { note: Note; onClose(): void }) {
  const safe = useSafe();
  const a = note.attributes;
  const has = a.reminderOrder != null;
  const today = startOfDay(Date.now());
  const quick: { label: string; at: number | null }[] = [
    { label: '내일 오전 9시', at: addDays(today, 1) + NINE },
    { label: '2일 뒤 오전 9시', at: addDays(today, 2) + NINE },
    { label: '1주 뒤 오전 9시', at: addDays(today, 7) + NINE },
    { label: '날짜 없음', at: null },
  ];
  const [sel, setSel] = useState<number | null>(has ? (a.reminderTime ?? null) : quick[0].at);
  const [time, setTime] = useState(toTimeInput(sel ?? addDays(today, 1) + NINE));
  const [month, setMonth] = useState(sel ?? addDays(today, 1));
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    window.addEventListener('keydown', esc, true);
    return () => window.removeEventListener('keydown', esc, true);
  }, [onClose]);
  const pickDay = (d: number) => { const at = fromInputs(toDateInput(d), time) ?? d + NINE; setSel(at); };
  const apply = async () => {
    await safe(() => repo.setNoteReminder(note.guid, sel));
    if (sel != null) void askNotificationPermission();
    onClose();
  };
  const grid = monthGrid(month);
  const m = new Date(month);
  const shift = (n: number) => { const d = new Date(month); d.setDate(1); d.setMonth(d.getMonth() + n); setMonth(d.getTime()); };
  const canBack = new Date(m.getFullYear(), m.getMonth(), 1).getTime() > today;
  const selDay = sel == null ? null : startOfDay(sel);
  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-center justify-center sn-backdrop p-4 backdrop-blur-[2px]" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={has ? '리마인더 바꾸기' : '리마인더 추가'} className="w-[400px] max-w-full rounded-xl border border-line/70 bg-app px-5 pb-5 pt-4 text-ink shadow-pop">
        <h2 className="border-b border-line/70 pb-3 text-[15px] font-semibold">{has ? '리마인더 바꾸기' : '리마인더 추가'}</h2>
        <div className="mt-4 flex gap-3">
          <div className="flex w-[150px] shrink-0 flex-col gap-1.5">
            {quick.map((q) => {
              const on = q.at === null ? sel === null : sel === q.at;
              return (
                <button key={q.label} aria-pressed={on} onClick={() => { setSel(q.at); if (q.at) { setTime(toTimeInput(q.at)); setMonth(q.at); } }}
                  className={`rounded-md px-2.5 py-2 text-left text-[13px] font-semibold hover:bg-surface ${on ? 'text-link' : 'text-ink'}`}>{q.label}</button>
              );
            })}
          </div>
          <div className="min-w-0 flex-1" aria-label="리마인더 달력">
            <div className="mb-1.5 flex items-center">
              <button onClick={() => shift(-1)} disabled={!canBack} aria-label="이전 달" className="flex h-6 w-6 items-center justify-center rounded text-ink-2 hover:bg-surface disabled:opacity-30"><ArrowLeft size={15} /></button>
              <span className="flex-1 text-center text-[12px] font-semibold">{m.getFullYear()}년 {m.getMonth() + 1}월</span>
              <button onClick={() => shift(1)} aria-label="다음 달" className="flex h-6 w-6 items-center justify-center rounded text-ink-2 hover:bg-surface"><ArrowRight size={15} /></button>
            </div>
            <div className="grid grid-cols-7 text-center text-[10px] text-ink-3">{WEEK.map((w) => <span key={w} className="py-1">{w}</span>)}</div>
            <div className="grid grid-cols-7 gap-y-0.5 text-center">
              {grid.map((d) => {
                const dt = new Date(d);
                const inMonth = dt.getMonth() === m.getMonth();
                const past = d < today;
                const on = d === selDay;
                return (
                  <button key={d} disabled={past} onClick={() => pickDay(d)} aria-label={`${dt.getMonth() + 1}월 ${dt.getDate()}일`} aria-pressed={on}
                    className={`mx-auto flex h-[22px] w-[22px] items-center justify-center rounded-md text-[11px] font-semibold ${on ? 'bg-primary text-on-primary' : past || !inMonth ? 'text-ink-3/70' : 'text-ink hover:bg-surface'} disabled:cursor-default`}>
                    {dt.getDate()}
                  </button>
                );
              })}
            </div>
            {sel != null && (
              <label className="mt-2 flex items-center justify-end gap-2 text-[12px] text-ink-2">시각
                <input type="time" aria-label="리마인더 시각" value={time} onChange={(e) => { setTime(e.target.value); const at = fromInputs(toDateInput(sel), e.target.value); if (at != null) setSel(at); }}
                  className="h-7 w-[92px] rounded-md border border-line bg-editor px-1.5 text-[12px] text-ink outline-none focus:border-accent" />
              </label>
            )}
          </div>
        </div>
        <div className="mt-6 flex items-center gap-2">
          {has && (
            <>
              <button onClick={() => { void safe(() => repo.setNoteReminderDone(note.guid, !a.reminderDoneTime)); onClose(); }} className="h-[34px] rounded-lg px-2 text-[13px] font-medium text-ink-2 hover:bg-surface hover:text-ink">{a.reminderDoneTime ? '완료 취소' : '완료로 표시'}</button>
              <button onClick={() => { void safe(() => repo.clearNoteReminder(note.guid)); onClose(); }} className="h-[34px] rounded-lg px-2 text-[13px] font-medium text-danger hover:bg-surface">지우기</button>
            </>
          )}
          <button onClick={onClose} className="ml-auto h-[34px] min-w-[78px] rounded-lg border border-line px-4 text-[13px] font-semibold hover:bg-surface">취소</button>
          <button onClick={() => void apply()} className="h-[34px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-on-primary">{has ? '저장' : '리마인더 추가'}</button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
