/**
 * 노트 속 작업 (제목 아래). 노트 본문의 체크박스와 달리 마감·알림·플래그를 가진 작업이고,
 * 작업 화면과 캘린더에도 나온다. 툴바의 '작업 추가'나 /작업 으로 입력 칸을 연다.
 */
import { useEffect, useRef, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { CalendarDays, ChevronDown, ChevronRight, Plus } from 'lucide-react';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import { dateLabel, occurrences, timeLabel } from '../../core/tasks';
import { useSafe } from '../dialogs';
import { TaskRow } from './TaskRow';
import { usePlanner } from './Planner';

export function NoteTasks({ noteGuid, readOnly, focusKey }: { noteGuid: string; readOnly: boolean; focusKey: number }) {
  const tasks = useLiveQuery(() => db.tasks.where('noteGuid').equals(noteGuid).sortBy('order'), [noteGuid]) ?? [];
  const events = useLiveQuery(() => db.events.where('noteGuid').equals(noteGuid).toArray(), [noteGuid]) ?? [];
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const safe = useSafe();
  const planner = usePlanner();

  useEffect(() => {
    if (!focusKey || readOnly) return;
    setOpen(true);
    setAdding(true);
    setTimeout(() => input.current?.focus());
  }, [focusKey, readOnly]);

  const add = async () => {
    const title = draft.trim();
    if (!title) { setAdding(false); return; }
    if (await safe(() => repo.createTask({ title, noteGuid }))) setDraft('');
  };

  if (!tasks.length && !events.length && !adding) return null;
  const done = tasks.filter((t) => t.completed).length;
  const now = Date.now();

  return (
    <div className="mb-3 rounded-lg border border-line px-2 py-1.5" aria-label="노트의 작업">
      {events.map((e) => {
        const next = occurrences(e, now - 86_400_000, now + 400 * 86_400_000, 1)[0] ?? { start: e.start };
        return (
          <button key={e.guid} onClick={() => planner?.openEvent(e.guid)} className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-surface/60">
            <CalendarDays size={15} className="shrink-0 text-event" />
            <span className="truncate font-medium text-ink">{e.title || '제목 없는 일정'}</span>
            <span className="shrink-0 text-ink-2">{dateLabel(next.start)}{e.allDay ? '' : ` ${timeLabel(next.start)}`}</span>
          </button>
        );
      })}
      {tasks.length > 0 && (
        <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-1 px-2 py-1 text-left text-[12px] font-semibold text-ink-2">
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} 작업 <span className="font-normal text-ink-3">{done}/{tasks.length}</span>
        </button>
      )}
      {open && tasks.map((t) => <TaskRow key={t.guid} task={t} showNote={false} compact />)}
      {!readOnly && (adding ? (
        <form onSubmit={(e) => { e.preventDefault(); void add(); }} className="flex items-center gap-2.5 px-2 py-1">
          <span className="h-[18px] w-[18px] shrink-0 rounded-full border-[1.5px] border-dashed border-ink-3" />
          <input
            ref={input}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => { if (!draft.trim()) setAdding(false); }}
            onKeyDown={(e) => { if (e.key === 'Escape') { setDraft(''); setAdding(false); } }}
            placeholder="작업 이름 (Enter로 추가)"
            aria-label="노트에 작업 추가"
            className="h-7 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3"
          />
        </form>
      ) : tasks.length > 0 && (
        <button onClick={() => { setAdding(true); setOpen(true); setTimeout(() => input.current?.focus()); }} className="flex items-center gap-2 px-2 py-1 text-[13px] text-ink-3 hover:text-ink">
          <Plus size={14} /> 작업 추가
        </button>
      ))}
    </div>
  );
}
