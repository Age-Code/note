/**
 * 작업 화면 (명세 ④ §7 Tasks: 탭 · 새 작업 · 필터 · 'Find tasks…').
 * 탭: 전체 · 오늘 · 다가오는 7일 · 플래그 · 완료됨. 묶기: 마감일 · 노트 · 묶지 않음.
 */
import { useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, CheckCircle2, Plus, Search } from 'lucide-react';
import { db } from '../../db/db';
import { repo } from '../../db/repo';
import type { Task } from '../../core/types';
import { addDays, BUCKET_LABEL, compareTasks, dueBucket, startOfDay, type DueBucket } from '../../core/tasks';
import { useSafe } from '../dialogs';
import { Menu } from '../Menu';
import { TaskRow } from './TaskRow';
import { usePlanner } from './Planner';
import { askNotificationPermission } from './alerts';
import { isDesktop } from '../../desktop/platform';

type Tab = 'all' | 'today' | 'upcoming' | 'flagged' | 'done';
type Group = 'due' | 'note' | 'none';
const TABS: { id: Tab; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'today', label: '오늘' },
  { id: 'upcoming', label: '다가오는 7일' },
  { id: 'flagged', label: '플래그' },
  { id: 'done', label: '완료됨' },
];
const GROUP_LABEL: Record<Group, string> = { due: '마감일로 묶기', note: '노트로 묶기', none: '묶지 않기' };
const BUCKET_ORDER: DueBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'none', 'done'];

export function TasksPane() {
  const [tab, setTab] = useState<Tab>(() => (localStorage.getItem('sn.tasks.tab') as Tab) || 'all');
  const [group, setGroup] = useState<Group>(() => (localStorage.getItem('sn.tasks.group') as Group) || 'due');
  const [q, setQ] = useState('');
  const [draft, setDraft] = useState('');
  const safe = useSafe();
  const planner = usePlanner();
  const data = useLiveQuery(async () => ({ tasks: await db.tasks.toArray(), notes: await db.notes.toArray() }), []);
  const notifyState = isDesktop || typeof Notification === 'undefined' ? 'granted' : Notification.permission;

  const pick = (t: Tab) => { setTab(t); localStorage.setItem('sn.tasks.tab', t); };
  const pickGroup = (g: Group) => { setGroup(g); localStorage.setItem('sn.tasks.group', g); };

  const { groups, total } = useMemo(() => {
    if (!data) return { groups: [] as { key: string; label: string; tasks: Task[] }[], total: 0 };
    const noteMap = new Map(data.notes.map((n) => [n.guid, n]));
    const now = Date.now();
    const endToday = addDays(startOfDay(now), 1);
    const end7 = addDays(startOfDay(now), 8);
    const needle = q.trim().toLocaleLowerCase();
    const list = data.tasks
      .filter((t) => !t.noteGuid || noteMap.get(t.noteGuid)?.active !== false) // 휴지통 노트의 작업은 숨김
      .filter((t) => {
        switch (tab) {
          case 'all': return !t.completed;
          case 'today': return !t.completed && t.due != null && t.due < endToday;
          case 'upcoming': return !t.completed && t.due != null && t.due < end7;
          case 'flagged': return !t.completed && t.flagged;
          case 'done': return !!t.completed;
        }
      })
      .filter((t) => !needle || t.title.toLocaleLowerCase().includes(needle) || t.description.toLocaleLowerCase().includes(needle))
      .sort(compareTasks);
    const out: { key: string; label: string; tasks: Task[] }[] = [];
    if (group === 'none' || tab === 'done') out.push({ key: 'all', label: '', tasks: list });
    else if (group === 'due') {
      for (const b of BUCKET_ORDER) {
        const ts = list.filter((t) => dueBucket(t, now) === b);
        if (ts.length) out.push({ key: b, label: BUCKET_LABEL[b], tasks: ts });
      }
    } else {
      const by = new Map<string, Task[]>();
      for (const t of list) by.set(t.noteGuid ?? '', [...(by.get(t.noteGuid ?? '') ?? []), t]);
      const keys = [...by.keys()].sort((a, b) => (a === '' ? 1 : b === '' ? -1 : (noteMap.get(a)?.title || '').localeCompare(noteMap.get(b)?.title || '')));
      for (const k of keys) out.push({ key: k || 'none', label: k ? noteMap.get(k)?.title || '제목 없음' : '노트 없는 작업', tasks: by.get(k)! });
    }
    return { groups: out, total: list.length };
  }, [data, tab, group, q]);

  const noteTitle = (g: string | null) => (g ? (data?.notes.find((n) => n.guid === g)?.title ?? '') : undefined);

  const quickAdd = async () => {
    const title = draft.trim();
    if (!title) return;
    const today = startOfDay(Date.now());
    const init: Partial<Task> = { title };
    if (tab === 'today' || tab === 'upcoming') Object.assign(init, { due: today, dueAllDay: true });
    if (tab === 'flagged') init.flagged = true;
    if (await safe(() => repo.createTask(init))) setDraft('');
  };

  return (
    <section className="flex min-w-0 flex-1 flex-col bg-editor">
      <header className="border-b border-line px-6 pb-0 pt-[18px]">
        <div className="flex items-center gap-2">
          <h1 className="text-[22px] font-semibold leading-7 text-ink">작업</h1>
          <span className="text-[14px] text-ink-2">{total}</span>
          <span className="flex-1" />
          <div className="relative">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="작업 찾기…" aria-label="작업 찾기" className="h-8 w-[200px] rounded-lg bg-surface pl-8 pr-2 text-[13px] text-ink outline-none placeholder:text-ink-3 focus:ring-1 focus:ring-accent" />
          </div>
          {tab !== 'done' && <Menu label="묶기" trigger={<span className="px-1.5 text-[12px]">{GROUP_LABEL[group]}</span>} items={(Object.keys(GROUP_LABEL) as Group[]).map((g) => ({ label: (g === group ? '✓ ' : '   ') + GROUP_LABEL[g], onSelect: () => pickGroup(g) }))} />}
          <button onClick={() => planner?.newTask(tab === 'flagged' ? { flagged: true } : tab === 'today' ? { due: startOfDay(Date.now()), dueAllDay: true } : {})} className="flex h-8 items-center gap-1 rounded-full bg-primary px-3.5 text-[13px] font-semibold text-on-primary">
            <Plus size={14} strokeWidth={2.5} /> 새 작업
          </button>
        </div>
        <nav className="mt-3 flex gap-1" role="tablist" aria-label="작업 보기">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} onClick={() => pick(t.id)} className={`h-9 border-b-2 px-3 text-[13px] font-medium ${tab === t.id ? 'border-task text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}>
              {t.label}
            </button>
          ))}
        </nav>
      </header>

      <div className="flex-1 overflow-y-auto px-6 pb-16 pt-3">
        <div className="mx-auto max-w-[860px]">
          {notifyState === 'default' && (
            <div className="mb-3 flex items-center gap-2 rounded-lg bg-surface px-3 py-2 text-[13px] text-ink-2">
              <Bell size={14} /> 알림을 받으려면 브라우저 알림을 허용하세요.
              <button onClick={() => void askNotificationPermission()} className="ml-auto font-semibold text-link">알림 허용</button>
            </div>
          )}
          {tab !== 'done' && (
            <form onSubmit={(e) => { e.preventDefault(); void quickAdd(); }} className="mb-2 flex items-center gap-2.5 rounded-md px-2 py-1.5 focus-within:bg-surface/60">
              <Plus size={18} className="text-task" />
              <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={tab === 'today' ? '오늘 할 작업 추가 (Enter)' : '작업 추가 (Enter)'} aria-label="작업 추가" className="h-8 flex-1 bg-transparent text-[14px] text-ink outline-none placeholder:text-ink-3" />
            </form>
          )}
          {total === 0 && (
            <div className="mt-20 flex flex-col items-center text-center">
              <CheckCircle2 size={36} className="text-ink-3" />
              <p className="mt-3 text-[14px] font-semibold text-ink">{tab === 'done' ? '완료한 작업이 없습니다' : q ? '찾는 작업이 없습니다' : '할 작업이 없습니다'}</p>
              {tab !== 'done' && !q && <p className="mt-1 text-[13px] text-ink-2">위 칸에 적거나, 노트에서 /작업 으로 노트 속 작업을 만들 수 있습니다.</p>}
            </div>
          )}
          {groups.map((g) => (
            <div key={g.key} className="mb-3">
              {g.label && (
                <h2 className={`sticky top-0 z-10 bg-editor px-2 py-1.5 text-[12px] font-semibold ${g.key === 'overdue' ? 'text-danger' : 'text-ink-2'}`}>
                  {g.label} <span className="font-normal text-ink-3">{g.tasks.length}</span>
                </h2>
              )}
              {g.tasks.map((t) => <TaskRow key={t.guid} task={t} noteTitle={noteTitle(t.noteGuid)} showNote={group !== 'note'} />)}
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
