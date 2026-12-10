/** 작업 화면의 탭·필터·정렬 (Evernote Tasks: My tasks · Notebooks · Notes · Today / Filters / Sort by) */
import type { Priority, Task } from './types';
import { addDays, compareTasks, startOfDay, PRIORITY_RANK } from './tasks';

export type TaskTab = 'mine' | 'notebooks' | 'spaces' | 'notes' | 'today' | 'delegated' | 'assigned';
export type DueFilter = 'overdue' | 'today' | 'week' | 'none';
export interface TaskFilter { recurring: boolean; flagged: boolean; completed: boolean; due: DueFilter | null; priority: Priority | null }
export type TaskSortKey = 'relevance' | 'title' | 'due' | 'priority' | 'created' | 'updated';
export interface TaskSort { key: TaskSortKey; dir: 'asc' | 'desc'; completedLast: boolean }

export const EMPTY_TASK_FILTER: TaskFilter = { recurring: false, flagged: false, completed: false, due: null, priority: null };
export const DEFAULT_TASK_SORT: TaskSort = { key: 'relevance', dir: 'asc', completedLast: true };
export const TASK_SORT_LABEL: Record<TaskSortKey, string> = { relevance: '관련도', title: '작업 이름', due: '마감일', priority: '우선순위', created: '만든 날짜', updated: '고친 날짜' };
export const DUE_FILTER_LABEL: Record<DueFilter, string> = { overdue: '지난 것', today: '오늘까지', week: '7일 안', none: '마감일 없음' };

export const taskFilterCount = (f: TaskFilter) => Number(f.recurring) + Number(f.flagged) + Number(f.completed) + Number(f.due != null) + Number(f.priority != null);

export function matchTask(t: Task, tab: TaskTab, f: TaskFilter, now = Date.now()): boolean {
  const endToday = addDays(startOfDay(now), 1);
  if (!f.completed && t.completed) return false;
  if (tab === 'today' && (t.due == null || t.due >= endToday)) return false;
  if (f.recurring && !t.repeat) return false;
  if (f.flagged && !t.flagged) return false;
  if (f.priority && t.priority !== f.priority) return false;
  if (f.due) {
    if (f.due === 'none') { if (t.due != null) return false; }
    else if (t.due == null) return false;
    else if (f.due === 'overdue' && !(t.due < (t.dueAllDay ? startOfDay(now) : now))) return false;
    else if (f.due === 'today' && t.due >= endToday) return false;
    else if (f.due === 'week' && t.due >= addDays(startOfDay(now), 8)) return false;
  }
  return true;
}

export function sortTasks(list: Task[], s: TaskSort): Task[] {
  const sign = s.dir === 'asc' ? 1 : -1;
  const by = (a: Task, b: Task): number => {
    switch (s.key) {
      case 'relevance': return compareTasks(a, b) * sign;
      case 'title': return (a.title || '').localeCompare(b.title || '', 'ko') * sign;
      case 'due': return ((a.due ?? Infinity) - (b.due ?? Infinity) || 0) * sign || compareTasks(a, b);
      case 'priority': return ((a.priority ? PRIORITY_RANK[a.priority] : 3) - (b.priority ? PRIORITY_RANK[b.priority] : 3)) * sign || compareTasks(a, b);
      case 'created': return (a.created - b.created) * sign;
      case 'updated': return (a.updated - b.updated) * sign;
    }
  };
  return [...list].sort((a, b) => (s.completedLast && !!a.completed !== !!b.completed ? (a.completed ? 1 : -1) : by(a, b)));
}

/** 스페이스 탭: 노트북 guid → 그 노트북이 든 스페이스 이름들 */
export function spaceGroups(spaces: { name: string; notebookGuids: string[] }[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const s of [...spaces].sort((a, b) => a.name.localeCompare(b.name, 'ko'))) for (const g of s.notebookGuids) if (!m.has(g)) m.set(g, s.name);
  return m;
}
