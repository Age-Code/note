/**
 * 작업 화면 (Evernote Tasks: 탭 내 작업·노트북·노트·오늘 / 새 작업 · 필터 · 정렬 · 작업 찾기 / 표: 제목·마감일·노트·담당자).
 */
import { noteTitle as titleOf } from '../../core/diary';
import { stripMd } from '../../core/mdText';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Bell, CheckCircle2, ChevronDown, ChevronRight, FileText, Filter, Flag, Loader2, Plus, Repeat as RepeatIcon, RotateCw, Search, UserRound } from 'lucide-react';
import type { AssignedTask } from '../../core/assign';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import type { Priority, Task } from '../../core/types';
import { dueBucket, dueLabel, PRIORITY_LABEL, startOfDay } from '../../core/tasks';
import { DEFAULT_TASK_SORT, DUE_FILTER_LABEL, EMPTY_TASK_FILTER, TASK_SORT_LABEL, matchTask, sortTasks, taskFilterCount, type DueFilter, type TaskFilter, type TaskSort, type TaskSortKey, type TaskTab, spaceGroups } from '../../core/taskView';
import { assigneeLabel } from '../../core/assign';
import { useSafe } from '../dialogs';
import { Menu } from '../Menu';
import { TaskCheck } from './TaskRow';
import { usePlanner } from './Planner';
import { askNotificationPermission } from './alerts';
import { isDesktop } from '../../desktop/platform';

type Tab = TaskTab;
const TABS: { id: Tab; label: string }[] = [
  { id: 'mine', label: '내 작업' },
  { id: 'notebooks', label: '노트북' },
  { id: 'spaces', label: '스페이스' },
  { id: 'notes', label: '노트' },
  { id: 'today', label: '오늘' },
];
const SHARED_TABS: { id: Tab; label: string }[] = [
  { id: 'delegated', label: '내가 맡긴 작업' },
  { id: 'assigned', label: '나에게 맡겨진 작업' },
];
const OLD_TAB: Record<string, Tab> = { all: 'mine', upcoming: 'mine', flagged: 'mine', done: 'mine' };

/** 로그인했을 때: 남이 나에게 맡긴 작업 (서버) */
export interface AssignedHook {
  myEmail: string;
  load(): Promise<AssignedTask[]>;
  complete(t: AssignedTask, done: boolean): Promise<void>;
  openNote(owner: string, guid: string): void;
}

const load = <T,>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) ?? '{}') }; } catch { return d; } };

/** 스페이스 탭: 내 노트북이 든 스페이스 (로그인했을 때 서버에서) */
export type SpacesHook = () => Promise<{ name: string; notebookGuids: string[] }[]>;

export function TasksPane({ assigned, spaces }: { assigned?: AssignedHook; spaces?: SpacesHook }) {
  const [tab, setTab] = useState<Tab>(() => {
    const raw = localStorage.getItem('sn.tasks.tab') ?? 'mine';
    const t = (OLD_TAB[raw] ?? raw) as Tab;
    return !assigned && (t === 'assigned' || t === 'delegated') ? 'mine' : t;
  });
  const [filter, setFilterRaw] = useState<TaskFilter>(() => load('sn.tasks.filter', EMPTY_TASK_FILTER));
  const [sort, setSortRaw] = useState<TaskSort>(() => load('sn.tasks.sort', DEFAULT_TASK_SORT));
  const setFilter = (f: TaskFilter) => { setFilterRaw(f); localStorage.setItem('sn.tasks.filter', JSON.stringify(f)); };
  const setSort = (x: TaskSort) => { setSortRaw(x); localStorage.setItem('sn.tasks.sort', JSON.stringify(x)); };
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState('');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const safe = useSafe();
  const planner = usePlanner();
  const data = useLiveQuery(async () => ({ tasks: await db.tasks.toArray(), notes: await db.notes.toArray(), notebooks: await db.notebooks.toArray() }), []);
  const notifyState = isDesktop || typeof Notification === 'undefined' ? 'granted' : Notification.permission;

  const pick = (t: Tab) => { setTab(t); localStorage.setItem('sn.tasks.tab', t); };
  // 스페이스 탭을 열 때 한 번 불러온다 (오프라인·서버 없음이면 모두 '스페이스 없음')
  const [spaceOf, setSpaceOf] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    if (tab !== 'spaces' || !spaces) return;
    let live = true;
    spaces().then((l) => live && setSpaceOf(spaceGroups(l)), () => undefined);
    return () => { live = false; };
  }, [tab, spaces]);

  const { groups, total } = useMemo(() => {
    if (!data) return { groups: [] as { key: string; label: string; tasks: Task[] }[], total: 0 };
    const noteMap = new Map(data.notes.map((n) => [n.guid, n]));
    const nbMap = new Map(data.notebooks.map((n) => [n.guid, n]));
    const needle = q.trim().toLocaleLowerCase();
    const list = sortTasks(data.tasks
      .filter((t) => !t.noteGuid || noteMap.get(t.noteGuid)?.active !== false) // 휴지통 노트의 작업은 숨김
      .filter((t) => (tab === 'delegated' ? !!t.assignee && t.assignee.email !== assigned?.myEmail.toLowerCase() && (filter.completed || !t.completed) : tab === 'assigned' ? false : matchTask(t, tab, filter)))
      .filter((t) => !needle || t.title.toLocaleLowerCase().includes(needle) || t.description.toLocaleLowerCase().includes(needle)), sort);
    const out: { key: string; label: string; tasks: Task[] }[] = [];
    const groupBy = (keyOf: (t: Task) => string, labelOf: (k: string) => string, emptyLabel: string) => {
      const by = new Map<string, Task[]>();
      for (const t of list) { const k = keyOf(t); by.set(k, [...(by.get(k) ?? []), t]); }
      const keys = [...by.keys()].sort((x, y) => (x === '' ? 1 : y === '' ? -1 : labelOf(x).localeCompare(labelOf(y), 'ko')));
      for (const k of keys) out.push({ key: k || 'none', label: k ? labelOf(k) : emptyLabel, tasks: by.get(k)! });
    };
    if (tab === 'notes') groupBy((t) => t.noteGuid ?? '', (k) => titleOf(noteMap.get(k) ?? { title: '' }), '노트 없는 작업');
    else if (tab === 'spaces') groupBy((t) => (t.noteGuid ? spaceOf.get(noteMap.get(t.noteGuid)?.notebookGuid ?? '') ?? '' : ''), (k) => k, '스페이스 없음');
    else if (tab === 'notebooks') groupBy((t) => (t.noteGuid ? noteMap.get(t.noteGuid)?.notebookGuid ?? '' : ''), (k) => nbMap.get(k)?.name ?? '노트북 없음', '노트 없는 작업');
    else out.push({ key: 'all', label: '', tasks: list });
    return { groups: out, total: list.length };
  }, [data, tab, filter, sort, q, assigned, spaceOf]);

  const noteTitle = (g: string | null) => (g ? (data?.notes.find((n) => n.guid === g)?.title ?? '') : undefined);

  const quickAdd = async () => {
    const title = draft.trim();
    if (!title) return;
    const init: Partial<Task> = { title };
    if (tab === 'today') Object.assign(init, { due: startOfDay(Date.now()), dueAllDay: true });
    if (filter.flagged) init.flagged = true;
    if (await safe(() => repo.createTask(init))) setDraft('');
  };
  const fc = taskFilterCount(filter);
  const tog = (k: 'recurring' | 'flagged' | 'completed') => setFilter({ ...filter, [k]: !filter[k] });

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-panel">
      <header className="px-5 pb-2 pt-[22px]">
        <div className="flex items-center gap-2">
          <h1 className="text-[20px] font-semibold leading-7 text-ink">작업</h1>
          <span className="text-[13px] text-ink-2">{total}</span>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <nav className="flex flex-wrap gap-1.5" role="tablist" aria-label="작업 보기">
            {[...TABS, ...(assigned ? SHARED_TABS : [])].map((t) => (
              <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => pick(t.id)}
                className={`h-8 rounded-full px-3 text-[13px] font-medium ${tab === t.id ? 'text-ink ring-1 ring-line' : 'text-ink-2 hover:text-ink'}`}>
                {t.label}
              </button>
            ))}
          </nav>
          <span className="flex-1" />
          <button onClick={() => planner?.newTask(tab === 'today' ? { due: startOfDay(Date.now()), dueAllDay: true } : filter.flagged ? { flagged: true } : {})}
            className="flex h-8 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-ink ring-1 ring-line hover:bg-surface">
            <CheckCircle2 size={15} className="text-task" /> 새 작업
          </button>
          <Menu label={fc ? `필터 ${fc}개` : '필터'} trigger={<span className="relative flex items-center px-1"><Filter size={17} />{fc > 0 && <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-semibold text-on-primary">{fc}</span>}</span>}
            items={[
              { label: (filter.recurring ? '✓ ' : '   ') + '반복 작업만', onSelect: () => tog('recurring') },
              { label: (filter.flagged ? '✓ ' : '   ') + '플래그 단 작업만', onSelect: () => tog('flagged') },
              { label: (filter.completed ? '✓ ' : '   ') + '완료한 작업도 보기', onSelect: () => tog('completed') },
              ...(Object.keys(DUE_FILTER_LABEL) as DueFilter[]).map((d, i) => ({ label: (filter.due === d ? '✓ ' : '   ') + `마감일: ${DUE_FILTER_LABEL[d]}`, separatorBefore: i === 0, onSelect: () => setFilter({ ...filter, due: filter.due === d ? null : d }) })),
              ...(['high', 'medium', 'low'] as Priority[]).map((p, i) => ({ label: (filter.priority === p ? '✓ ' : '   ') + `우선순위: ${PRIORITY_LABEL[p]}`, separatorBefore: i === 0, onSelect: () => setFilter({ ...filter, priority: filter.priority === p ? null : p }) })),
              ...(fc ? [{ label: '필터 지우기', separatorBefore: true, onSelect: () => setFilter(EMPTY_TASK_FILTER) }] : []),
            ]} />
          <Menu label={`정렬 (${TASK_SORT_LABEL[sort.key]})`} trigger={<span className="flex items-center px-1">{sort.dir === 'asc' ? <ArrowUpNarrowWide size={17} /> : <ArrowDownWideNarrow size={17} />}</span>}
            items={[
              ...(Object.keys(TASK_SORT_LABEL) as TaskSortKey[]).map((k) => ({ label: (sort.key === k ? '✓ ' : '   ') + TASK_SORT_LABEL[k], onSelect: () => setSort({ ...sort, key: k }) })),
              { label: (sort.dir === 'asc' ? '✓ ' : '   ') + '오름차순', separatorBefore: true, onSelect: () => setSort({ ...sort, dir: 'asc' }) },
              { label: (sort.dir === 'desc' ? '✓ ' : '   ') + '내림차순', onSelect: () => setSort({ ...sort, dir: 'desc' }) },
              { label: (sort.completedLast ? '✓ ' : '   ') + '완료한 작업은 아래로', separatorBefore: true, onSelect: () => setSort({ ...sort, completedLast: !sort.completedLast }) },
            ]} />
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-2" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="작업 찾기…" aria-label="작업 찾기" className="h-9 w-[202px] rounded-lg border border-line bg-editor pl-2.5 pr-8 text-[13px] text-ink outline-none placeholder:text-ink-3 focus:border-accent" />
          </div>
        </div>
      </header>

      <div className="flex flex-1 flex-col overflow-y-auto px-5 pb-5 pt-5">
        {notifyState === 'default' && (
          <div className="mb-3 flex items-center gap-2 rounded-lg bg-surface px-3 py-2 text-[13px] text-ink-2">
            <Bell size={14} /> 알림을 받으려면 브라우저 알림을 허용하세요.
            <button onClick={() => void askNotificationPermission()} className="ml-auto font-semibold text-link">알림 허용</button>
          </div>
        )}
        {tab === 'assigned' && assigned && <AssignedList hook={assigned} q={q} />}
        {tab !== 'assigned' && (
          <div className={`flex flex-col overflow-hidden rounded-xl bg-app ring-1 ring-line/60 ${total === 0 ? '' : 'flex-1'}`} role="table" aria-label="작업">
            <div className={`${COLS} px-1.5 text-[12px] font-semibold text-ink`} role="row">
              <div role="columnheader" className="px-3 py-2.5">제목</div>
              <div role="columnheader" className="my-2 border-l border-line/70 px-2 py-0.5">마감일</div>
              <div role="columnheader" className="my-2 border-l border-line/70 px-2 py-0.5 max-md:hidden">노트</div>
              <div role="columnheader" className="my-2 border-l border-line/70 px-2 py-0.5 max-md:hidden">담당자</div>
            </div>
            <div className="mx-1.5 mb-1.5 flex-1 rounded-lg bg-editor px-1.5 py-0.5">
              {groups.map((g) => (
                <div key={g.key} role="rowgroup">
                  {g.label && (
                    <button onClick={() => setClosed((c) => { const n = new Set(c); if (n.has(g.key)) n.delete(g.key); else n.add(g.key); return n; })}
                      className="flex w-full items-center gap-1.5 border-b border-line/60 px-1.5 py-2 text-left text-[13px] font-semibold text-ink">
                      {closed.has(g.key) ? <ChevronRight size={14} /> : <ChevronDown size={14} />} <span className={tab === 'spaces' && g.key === 'none' ? 'italic' : ''}>{g.label}</span> <span className="font-normal text-ink-3">{g.tasks.length}</span>
                    </button>
                  )}
                  {!closed.has(g.key) && g.tasks.map((t) => <TaskTableRow key={t.guid} task={t} noteTitle={noteTitle(t.noteGuid)} />)}
                </div>
              ))}
              {tab !== 'delegated' && (
                <form onSubmit={(e) => { e.preventDefault(); void quickAdd(); }} className="flex items-center gap-2 px-1.5 py-1">
                  <Plus size={15} className="text-ink-3" />
                  <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={tab === 'today' ? '오늘 할 작업 추가' : '작업 추가'} aria-label="작업 추가" className="h-8 flex-1 bg-transparent text-[13px] text-ink outline-none placeholder:text-ink-3" />
                </form>
              )}
            </div>
          </div>
        )}
        {total === 0 && tab !== 'assigned' && (
          <div className="mt-16 flex flex-col items-center text-center">
            <CheckCircle2 size={36} className="text-ink-3" />
            <p className="mt-3 text-[14px] font-semibold text-ink">{q ? '찾는 작업이 없습니다' : tab === 'delegated' ? '다른 사람에게 맡긴 작업이 없습니다' : fc ? '필터에 맞는 작업이 없습니다' : '작업을 한곳에서 관리하세요'}</p>
            {tab === 'delegated' && !q && <p className="mt-1 text-[13px] text-ink-2">작업을 열어 '담당자'에 이메일을 넣으면 그 사람에게 맡겨집니다.</p>}
            {tab !== 'delegated' && !q && !fc && <p className="mt-1 text-[13px] text-ink-2">마감일·노트·담당자로 정렬하고 걸러 볼 수 있어요. 위 칸에 적거나 노트에서 /작업 으로 만드세요.</p>}
          </div>
        )}
      </div>
    </section>
  );
}

const COLS = 'grid grid-cols-[minmax(0,1.95fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.6fr)] max-md:grid-cols-[minmax(0,1fr)_110px]';

/** 작업 표 한 줄: 체크·제목(아이콘) │ 마감일 │ 노트 │ 담당자 */
function TaskTableRow({ task, noteTitle }: { task: Task; noteTitle?: string }) {
  const planner = usePlanner();
  const bucket = dueBucket(task);
  const done = !!task.completed;
  return (
    <div role="row" tabIndex={0} onClick={() => planner?.openTask(task.guid)} onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) planner?.openTask(task.guid); }}
      className={`${COLS} cursor-pointer border-b border-line/60 text-[13px] hover:bg-surface/60`}>
      <div role="cell" className="flex min-w-0 items-center gap-2 px-1.5 py-2.5">
        <TaskCheck task={task} />
        <span className={`truncate font-medium ${done ? 'text-ink-3 line-through' : 'text-ink'}`}>{task.title || '제목 없는 작업'}</span>
        {task.repeat && <RepeatIcon size={12} className="shrink-0 text-ink-3" aria-label="반복" />}
        {task.reminders.length > 0 && <Bell size={12} className="shrink-0 text-ink-3" aria-label="알림" />}
        {task.flagged && <Flag size={12} className="shrink-0 text-danger" fill="currentColor" aria-label="플래그" />}
        {task.priority && <span className={`shrink-0 rounded px-1 text-[11px] ${task.priority === 'high' ? 'bg-danger/15 text-danger' : 'bg-surface text-ink-2'}`}>{PRIORITY_LABEL[task.priority]}</span>}
      </div>
      <div role="cell" className={`truncate px-3 py-2.5 ${bucket === 'overdue' ? 'font-medium text-danger' : bucket === 'today' ? 'font-medium text-task' : 'text-ink-2'}`}>{task.due != null ? dueLabel(task) : '-'}</div>
      <div role="cell" className="min-w-0 px-3 py-2.5 text-ink-2 max-md:hidden">
        {noteTitle != null ? (
          <button onClick={(e) => { e.stopPropagation(); if (task.noteGuid) planner?.openNote(task.noteGuid); }} className="flex max-w-full items-center gap-1 truncate hover:text-ink hover:underline">
            <FileText size={13} className="shrink-0" /> <span className="truncate">{noteTitle || '제목 없음'}</span>
          </button>
        ) : '-'}
      </div>
      <div role="cell" className="truncate px-3 py-2.5 text-ink-2 max-md:hidden" title={task.assignee?.email}>{task.assignee ? assigneeLabel(task.assignee) : '-'}</div>
    </div>
  );
}

/** 남이 나에게 맡긴 작업 (서버에서 읽고, 끝냄 표시만 한다) */
function AssignedList({ hook, q }: { hook: AssignedHook; q: string }) {
  const [items, setItems] = useState<AssignedTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);
  const load = useCallback(() => hook.load().then((x) => { setItems(x); setError(null); }, (e) => setError(e instanceof Error ? e.message : String(e))), [hook]);
  useEffect(() => {
    void load();
    const t = setInterval(() => !document.hidden && void load(), 60_000);
    return () => clearInterval(t);
  }, [load]);
  if (error) return <p className="px-2 py-4 text-[13px] text-danger">{error}</p>;
  if (!items) return <div className="flex justify-center py-8 text-ink-2"><Loader2 size={18} className="animate-spin" /></div>;
  const needle = q.trim().toLocaleLowerCase();
  const list = items.filter((t) => (showDone || !t.completed) && (!needle || t.title.toLocaleLowerCase().includes(needle)));
  const now = Date.now();
  return (
    <div>
      <div className="mb-2 flex items-center gap-2 px-2 text-[12px] text-ink-3">
        <span className="flex-1">다른 사람이 나에게 맡긴 작업입니다. 끝내면 맡긴 사람에게도 끝난 것으로 보입니다.</span>
        <label className="flex items-center gap-1"><input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} /> 끝낸 것도 보기</label>
        <button onClick={() => void load()} aria-label="새로 고침" className="rounded p-1 hover:bg-surface"><RotateCw size={13} /></button>
      </div>
      {list.length === 0 && (
        <div className="mt-16 flex flex-col items-center text-center">
          <UserRound size={36} className="text-ink-3" />
          <p className="mt-3 text-[14px] font-semibold text-ink">맡겨진 작업이 없습니다</p>
          <p className="mt-1 text-[13px] text-ink-2">다른 사람이 {hook.myEmail} 주소로 작업을 맡기면 여기에 보입니다.</p>
        </div>
      )}
      {list.map((t) => {
        const done = !!t.completed;
        const overdue = !done && t.due != null && t.due < now;
        return (
          <div key={`${t.owner}/${t.guid}`} className="flex items-start gap-2.5 rounded-md px-2 py-2 hover:bg-surface/60">
            <button
              role="checkbox"
              aria-checked={done}
              aria-label={done ? `'${t.title}' 완료 취소` : `'${t.title}' 완료`}
              onClick={() => void hook.complete(t, !done).then(load, (e) => setError(e instanceof Error ? e.message : String(e)))}
              className={`mt-[1px] flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border-[1.5px] ${done ? 'border-task bg-task text-white' : 'border-ink-3 hover:border-task'}`}
            >
              {done && <svg viewBox="0 0 12 12" width={10} height={10} aria-hidden><path d="M2.5 6.2 5 8.5l4.5-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" /></svg>}
            </button>
            <div className="min-w-0 flex-1">
              <div className={`truncate text-[14px] ${done ? 'text-ink-3 line-through' : 'text-ink'}`}>{t.title || '제목 없는 작업'}</div>
              {t.description && <div className="truncate text-[12px] text-ink-3">{stripMd(t.description)}</div>}
              <div className="flex flex-wrap items-center gap-x-2.5 text-[12px] text-ink-2">
                <span>{t.ownerEmail} 님이 맡김</span>
                {t.due != null && <span className={overdue ? 'font-medium text-danger' : ''}>{dueLabel({ due: t.due, dueAllDay: t.dueAllDay, completed: t.completed } as Task)}</span>}
                {t.repeat && <RepeatIcon size={12} aria-label="반복" />}
                {t.flagged && <Flag size={12} className="text-danger" aria-label="플래그" />}
                {t.note && (
                  <button onClick={() => hook.openNote(t.owner, t.note!.guid)} className="flex max-w-[220px] items-center gap-1 truncate hover:text-ink hover:underline">
                    <FileText size={12} className="shrink-0" /> <span className="truncate">{t.note.title}</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
