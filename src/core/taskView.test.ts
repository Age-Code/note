import { describe, expect, it } from 'vitest';
import type { Task } from './types';
import { DEFAULT_TASK_SORT, EMPTY_TASK_FILTER, matchTask, sortTasks, taskFilterCount } from './taskView';

const now = new Date(2026, 11, 10, 12).getTime();
const day = 86_400_000;
const T = (p: Partial<Task>): Task => ({ guid: Math.random().toString(36), title: '', description: '', noteGuid: null, due: null, dueAllDay: false, repeat: null, reminders: [], flagged: false, priority: null, completed: null, order: 0, created: 0, updated: 0, usn: 0, dirty: false, ...p } as Task);

describe('작업 보기', () => {
  it('탭과 필터', () => {
    const a = T({ title: 'a', due: now - day });
    const b = T({ title: 'b', due: now + 3 * day, flagged: true, priority: 'high' });
    const c = T({ title: 'c', completed: now });
    const d = T({ title: 'd', repeat: { freq: 'daily', interval: 1 } as Task['repeat'] });
    const all = [a, b, c, d];
    const f = EMPTY_TASK_FILTER;
    expect(all.filter((t) => matchTask(t, 'mine', f, now)).map((t) => t.title)).toEqual(['a', 'b', 'd']);
    expect(all.filter((t) => matchTask(t, 'today', f, now)).map((t) => t.title)).toEqual(['a']);
    expect(all.filter((t) => matchTask(t, 'mine', { ...f, completed: true }, now)).length).toBe(4);
    expect(all.filter((t) => matchTask(t, 'mine', { ...f, flagged: true }, now)).map((t) => t.title)).toEqual(['b']);
    expect(all.filter((t) => matchTask(t, 'mine', { ...f, recurring: true }, now)).map((t) => t.title)).toEqual(['d']);
    expect(all.filter((t) => matchTask(t, 'mine', { ...f, due: 'overdue' }, now)).map((t) => t.title)).toEqual(['a']);
    expect(all.filter((t) => matchTask(t, 'mine', { ...f, due: 'none' }, now)).map((t) => t.title)).toEqual(['d']);
    expect(all.filter((t) => matchTask(t, 'mine', { ...f, priority: 'high' }, now)).map((t) => t.title)).toEqual(['b']);
    expect(taskFilterCount({ ...f, flagged: true, due: 'week' })).toBe(2);
  });
  it('정렬', () => {
    const list = [T({ title: '나', created: 2 }), T({ title: '가', created: 3, completed: 5 }), T({ title: '다', created: 1 })];
    expect(sortTasks(list, { ...DEFAULT_TASK_SORT, key: 'title' }).map((t) => t.title)).toEqual(['나', '다', '가']);
    expect(sortTasks(list, { key: 'title', dir: 'asc', completedLast: false }).map((t) => t.title)).toEqual(['가', '나', '다']);
    expect(sortTasks(list, { key: 'created', dir: 'desc', completedLast: true }).map((t) => t.title)).toEqual(['나', '다', '가']);
  });
});

describe('스페이스 탭 묶음', () => {
  it('노트북마다 이름순 첫 스페이스', async () => {
    const { spaceGroups } = await import('./taskView');
    const m = spaceGroups([{ name: '팀B', notebookGuids: ['n1'] }, { name: '팀A', notebookGuids: ['n1', 'n2'] }]);
    expect(m.get('n1')).toBe('팀A');
    expect(m.get('n2')).toBe('팀A');
    expect(m.get('n3')).toBeUndefined();
  });
});
