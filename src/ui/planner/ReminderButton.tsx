/**
 * 노트 리마인더 (노트 하단 바의 종 아이콘, 명세 ④). 날짜·시각을 달거나 날짜 없이 리마인더 목록에만 올린다.
 */
import { useEffect, useRef, useState } from 'react';
import { Bell, BellRing } from 'lucide-react';
import type { Note } from '../../core/types';
import { dateLabel, fromInputs, quickTimes, timeLabel, toDateInput, toTimeInput } from '../../core/tasks';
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
  const ref = useRef<HTMLDivElement>(null);
  const safe = useSafe();
  const a = note.attributes;
  const has = a.reminderOrder != null;
  const base = a.reminderTime ?? quickTimes()[0].at;
  const [date, setDate] = useState(toDateInput(base));
  const [time, setTime] = useState(toTimeInput(base));

  useEffect(() => {
    if (!open) return;
    setDate(toDateInput(a.reminderTime ?? quickTimes()[0].at));
    setTime(toTimeInput(a.reminderTime ?? quickTimes()[0].at));
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [open]);

  const setAt = async (at: number | null) => {
    await safe(() => repo.setNoteReminder(note.guid, at));
    if (at != null) void askNotificationPermission();
    setOpen(false);
  };
  const overdue = has && !a.reminderDoneTime && a.reminderTime != null && a.reminderTime < Date.now();

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-label={has ? `리마인더: ${reminderText(note)}` : '리마인더 추가'}
        title={has ? `리마인더: ${reminderText(note)}` : '리마인더 추가'}
        className={`flex h-7 items-center gap-1 rounded-md px-1.5 text-[12px] hover:bg-surface disabled:opacity-40 ${has && !a.reminderDoneTime ? (overdue ? 'text-danger' : 'text-accent') : 'text-ink-2'}`}
      >
        {has && !a.reminderDoneTime ? <BellRing size={15} /> : <Bell size={15} />}
        {has && <span className={a.reminderDoneTime ? 'line-through' : ''}>{reminderText(note)}</span>}
      </button>
      {open && (
        <div role="dialog" aria-label="리마인더" className="absolute bottom-9 left-0 z-30 w-[280px] rounded-xl border border-line bg-editor p-2 shadow-pop">
          <div className="px-2 pb-1 pt-1 text-[12px] font-semibold text-ink-2">리마인더</div>
          {quickTimes().map((q) => (
            <button key={q.label} onClick={() => void setAt(q.at)} className="flex w-full items-center justify-between rounded-md px-2.5 py-1.5 text-left text-[14px] font-medium text-ink-menu hover:bg-surface">
              {q.label} <span className="text-[12px] font-normal text-ink-3">{dateLabel(q.at)}</span>
            </button>
          ))}
          <form
            onSubmit={(e) => { e.preventDefault(); const at = fromInputs(date, time); if (at != null) void setAt(at); }}
            className="mt-1 flex items-center gap-1 border-t border-line px-1 pt-2"
          >
            <input type="date" aria-label="리마인더 날짜" value={date} onChange={(e) => setDate(e.target.value)} className="h-8 min-w-0 flex-1 rounded-md border border-line bg-panel px-1.5 text-[12px] text-ink outline-none" />
            <input type="time" aria-label="리마인더 시각" value={time} onChange={(e) => setTime(e.target.value)} className="h-8 w-[88px] rounded-md border border-line bg-panel px-1.5 text-[12px] text-ink outline-none" />
            <button type="submit" className="h-8 rounded-md bg-primary px-2 text-[12px] font-semibold text-on-primary">설정</button>
          </form>
          <div className="mt-2 border-t border-line pt-1">
            {(!has || a.reminderTime != null) && (
              <button onClick={() => void setAt(null)} className="block w-full rounded-md px-2.5 py-1.5 text-left text-[14px] font-medium text-ink-menu hover:bg-surface">날짜 없이 리마인더 목록에</button>
            )}
            {has && (
              <button onClick={() => { void safe(() => repo.setNoteReminderDone(note.guid, !a.reminderDoneTime)); setOpen(false); }} className="block w-full rounded-md px-2.5 py-1.5 text-left text-[14px] font-medium text-ink-menu hover:bg-surface">
                {a.reminderDoneTime ? '완료 취소' : '완료로 표시'}
              </button>
            )}
            {has && (
              <button onClick={() => { void safe(() => repo.clearNoteReminder(note.guid)); setOpen(false); }} className="block w-full rounded-md px-2.5 py-1.5 text-left text-[14px] font-medium text-danger hover:bg-surface">리마인더 지우기</button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
