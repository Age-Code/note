import { Bell, Flag, Repeat as RepeatIcon, FileText, UserRound } from 'lucide-react';
import { assigneeLabel } from '../../core/assign';
import type { Task } from '../../core/types';
import { dueBucket, dueLabel, PRIORITY_LABEL } from '../../core/tasks';
import { repo } from '../../db/repo';
import { useSafe } from '../dialogs';
import { usePlanner } from './Planner';

/** 동그란 완료 체크 (작업 색) */
export function TaskCheck({ task, size = 18 }: { task: Task; size?: number }) {
  const safe = useSafe();
  const done = !!task.completed;
  return (
    <button
      role="checkbox"
      aria-checked={done}
      aria-label={done ? `'${task.title}' 완료 취소` : `'${task.title}' 완료`}
      title={task.repeat && !done ? '완료하면 다음 회차로 넘어갑니다' : undefined}
      onClick={(e) => { e.stopPropagation(); void safe(() => repo.setTaskDone(task.guid, !done)); }}
      className={`flex shrink-0 items-center justify-center rounded-full border-[1.5px] ${done ? 'border-task bg-task text-white' : 'border-ink-3 hover:border-task'}`}
      style={{ width: size, height: size }}
    >
      {done && <svg viewBox="0 0 12 12" width={size - 8} height={size - 8} aria-hidden><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
    </button>
  );
}

/** 작업 한 줄: 체크 · 제목(설명) · 노트 · 마감 · 반복·알림·플래그 */
export function TaskRow({ task, noteTitle, showNote = true, compact = false }: { task: Task; noteTitle?: string; showNote?: boolean; compact?: boolean }) {
  const planner = usePlanner();
  const safe = useSafe();
  const bucket = dueBucket(task);
  const done = !!task.completed;
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => planner?.openTask(task.guid)}
      onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) planner?.openTask(task.guid); }}
      className={`group flex cursor-pointer items-start gap-2.5 rounded-md px-2 ${compact ? 'py-1' : 'py-2'} hover:bg-surface/60`}
    >
      <span className="mt-[1px]"><TaskCheck task={task} /></span>
      <div className="min-w-0 flex-1">
        <div className={`truncate text-[14px] ${done ? 'text-ink-3 line-through' : 'text-ink'}`}>{task.title || '제목 없는 작업'}</div>
        {!compact && task.description && <div className="truncate text-[12px] text-ink-3">{task.description}</div>}
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[12px] text-ink-2 empty:hidden">
          {task.due != null && <span className={bucket === 'overdue' ? 'font-medium text-danger' : bucket === 'today' ? 'font-medium text-task' : ''}>{dueLabel(task)}</span>}
          {task.repeat && <RepeatIcon size={12} aria-label="반복" />}
          {(task.reminders.length > 0 || (task.remindAt != null && !task.completed)) && <Bell size={12} aria-label="알림" />}
          {task.priority && <span>우선순위 {PRIORITY_LABEL[task.priority]}</span>}
          {task.assignee && <span className="flex items-center gap-1" title={task.assignee.email}><UserRound size={12} /> {assigneeLabel(task.assignee)}</span>}
          {showNote && noteTitle != null && (
            <button
              onClick={(e) => { e.stopPropagation(); if (task.noteGuid) planner?.openNote(task.noteGuid); }}
              className="flex max-w-[220px] items-center gap-1 truncate hover:text-ink hover:underline"
            >
              <FileText size={12} className="shrink-0" /> <span className="truncate">{noteTitle || '제목 없음'}</span>
            </button>
          )}
        </div>
      </div>
      <button
        aria-label={task.flagged ? '플래그 빼기' : '플래그'}
        aria-pressed={task.flagged}
        onClick={(e) => { e.stopPropagation(); void safe(() => repo.updateTask(task.guid, { flagged: !task.flagged })); }}
        className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded ${task.flagged ? 'text-danger' : 'text-ink-3 opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100'}`}
      >
        <Flag size={14} fill={task.flagged ? 'currentColor' : 'none'} />
      </button>
    </div>
  );
}
