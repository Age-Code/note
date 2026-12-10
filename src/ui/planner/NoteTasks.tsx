/**
 * 노트 속 작업·일정 (제목 아래). 작업은 이제 본문 안 작업 줄(noteTask)로 들어간다 — 여기는
 * 본문에 줄이 없는 작업(예전 노트, 휴대폰·작업 화면에서 노트에 단 작업, 본문에서 줄만 지운 작업)과 연결된 일정만 보인다.
 * '본문에 넣기'로 그 작업들을 본문 끝에 줄로 옮길 수 있다.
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
import type { Editor } from '@tiptap/react';
import { noteTaskGuids } from '../noteTaskNode';

export function NoteTasks({ noteGuid, readOnly, focusKey, editor }: { noteGuid: string; readOnly: boolean; focusKey: number; editor?: Editor | null }) {
  const all = useLiveQuery(() => db.tasks.where('noteGuid').equals(noteGuid).sortBy('order'), [noteGuid]) ?? [];
  const inBody = editor && !editor.isDestroyed ? noteTaskGuids(editor.state.doc) : new Set<string>();
  const tasks = all.filter((t) => !inBody.has(t.guid));
  const toBody = () => {
    if (!editor || editor.isDestroyed) return;
    const end = editor.state.doc.content.size;
    editor.chain().focus().insertContentAt(end, tasks.map((t) => ({ type: 'noteTask', attrs: { guid: t.guid, title: t.title } }))).run();
  };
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
          {open ? <ChevronDown size={13} /> : <ChevronRight size={13} />} 본문 밖 작업 <span className="font-normal text-ink-3">{done}/{tasks.length}</span>
          {!readOnly && editor && <span role="button" tabIndex={0} onClick={(e) => { e.stopPropagation(); toBody(); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); toBody(); } }}
            className="ml-auto rounded px-1.5 py-0.5 font-medium text-link hover:bg-surface">본문에 넣기</span>}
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
