/**
 * 본문 안 작업 줄 (noteTaskNode.ts의 웹 그림). 편집기 노드 뷰는 DOM 상자만 만들고 여기에 등록하면,
 * 편집기가 <BodyTaskPortals/>로 그 상자에 React 줄을 그린다(포털이라 작업 창·알림 같은 컨텍스트를 그대로 쓴다).
 * Evernote 작업 줄: ○ 제목 · 마감 칩 · 반복·알림 표시 · 깃발 — 누르면 작업 창. 제목이 비었으면 그 자리에서 입력.
 */
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, Flag, Repeat as RepeatIcon, UserRound } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { assigneeLabel } from '../../core/assign';
import { dueBucket, dueLabel } from '../../core/tasks';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import type { TaskLineControl } from '../noteTaskNode';
import { useSafe } from '../dialogs';
import { usePlanner } from './Planner';
import { TaskCheck } from './TaskRow';

interface Slot { id: number; dom: HTMLElement; guid: string; title: string; ctl: TaskLineControl }

/** 편집기마다 하나: 노드 뷰가 등록한 상자들 */
export function createTaskSlots() {
  let slots: Slot[] = [];
  let next = 1;
  const subs = new Set<() => void>();
  const emit = () => subs.forEach((f) => f());
  return {
    render(dom: HTMLElement, attrs: { guid: string; title: string }, ctl: TaskLineControl) {
      const slot: Slot = { id: next++, dom, guid: attrs.guid, title: attrs.title, ctl };
      slots = [...slots, slot];
      emit();
      return () => { slots = slots.filter((s) => s !== slot); emit(); };
    },
    use: () => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => slots),
  };
}
export type TaskSlots = ReturnType<typeof createTaskSlots>;

export function BodyTaskPortals({ slots, readOnly }: { slots: TaskSlots; readOnly: boolean }) {
  const list = slots.use();
  return <>{list.map((s) => createPortal(<BodyTaskLine key={s.id} guid={s.guid} copy={s.title} ctl={s.ctl} readOnly={readOnly} />, s.dom, String(s.id)))}</>;
}

function BodyTaskLine({ guid, copy, ctl, readOnly }: { guid: string; copy: string; ctl: TaskLineControl; readOnly: boolean }) {
  const task = useLiveQuery(() => db.tasks.get(guid), [guid]);
  const planner = usePlanner();
  const safe = useSafe();
  const [draft, setDraft] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // 작업 제목이 바뀌면 본문 사본도 (휴대폰·내보내기·검색용)
  useEffect(() => { if (task && task.title !== copy) ctl.setTitle(task.title); }, [task?.title, copy]);
  // 막 만든 빈 작업은 그 자리에서 제목 입력
  useEffect(() => { if (task && !task.title && !readOnly && draft === null) { setDraft(''); setTimeout(() => input.current?.focus()); } }, [task?.guid]);
  if (task === undefined && copy === undefined) return null;
  if (!task) {
    return (
      <div className="flex items-center gap-2.5 py-0.5 text-ink-3" title="작업이 지워졌거나 아직 동기화되지 않았습니다">
        <span className="h-[18px] w-[18px] shrink-0 rounded-full border-[1.5px] border-dashed border-ink-3" />
        <span className="line-through">{copy || '제목 없는 작업'}</span>
      </div>
    );
  }
  const done = !!task.completed;
  const bucket = dueBucket(task);
  const commit = async () => {
    const t = (draft ?? '').trim();
    setDraft(null);
    if (!t) { ctl.remove(); await safe(() => repo.deleteTask(task.guid)); return; }
    await safe(() => repo.updateTask(task.guid, { title: t }));
    ctl.focusAfter();
  };
  return (
    <div className="group flex min-h-[30px] items-center gap-2.5 rounded-md py-0.5 pr-1" data-task-line={task.guid}>
      <span onMouseDown={(e) => e.stopPropagation()}><TaskCheck task={task} /></span>
      {draft !== null ? (
        <input ref={input} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="작업 입력" aria-label="작업 이름"
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void commit(); }
            if (e.key === 'Escape') { e.preventDefault(); void commit(); }
          }}
          onBlur={() => void commit()}
          className="h-7 min-w-0 flex-1 bg-transparent text-[16px] text-ink outline-none placeholder:text-ink-3" />
      ) : (
        <button type="button" onClick={() => planner?.openTask(task.guid)} title="작업 열기"
          className={`min-w-0 truncate text-left text-[16px] ${done ? 'text-ink-3 line-through' : 'text-ink'} hover:underline decoration-ink-3`}>
          {task.title || '제목 없는 작업'}
        </button>
      )}
      <span className="flex shrink-0 items-center gap-2 text-[12px] text-ink-2">
        {task.due != null && (
          <span className={`rounded-md px-1.5 py-0.5 ${bucket === 'overdue' && !done ? 'bg-danger/10 font-medium text-danger' : bucket === 'today' && !done ? 'bg-task/10 font-medium text-task' : 'bg-surface'}`}>{dueLabel(task)}</span>
        )}
        {task.repeat && <RepeatIcon size={12} aria-label="반복" />}
        {(task.reminders.length > 0 || (task.remindAt != null && !done)) && <Bell size={12} aria-label="알림" />}
        {task.assignee && <span className="flex items-center gap-1" title={task.assignee.email}><UserRound size={12} /> {assigneeLabel(task.assignee)}</span>}
      </span>
      <span className="flex-1" />
      {!readOnly && (
        <button type="button" aria-label={task.flagged ? '플래그 빼기' : '플래그'} aria-pressed={task.flagged}
          onClick={() => void safe(() => repo.updateTask(task.guid, { flagged: !task.flagged }))}
          className={`flex h-6 w-6 shrink-0 items-center justify-center rounded ${task.flagged ? 'text-danger' : 'text-ink-3 opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100'}`}>
          <Flag size={14} fill={task.flagged ? 'currentColor' : 'none'} />
        </button>
      )}
    </div>
  );
}
