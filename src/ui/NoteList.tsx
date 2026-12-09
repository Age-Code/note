import { useLiveQuery } from 'dexie-react-hooks';
import { tagChipStyle } from './tagStyle';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Bell, Sparkles, CheckCircle2, CheckSquare, ChevronDown, ChevronRight, Save, SlidersHorizontal } from 'lucide-react';
import { EmptyNotesArt } from './EmptyArt';
import { db } from '../db/db';
import { repo } from '../db/repo';
import type { Note, Tag, Task } from '../core/types';
import { applyFilter, pinnedFirst } from '../core/noteFilter';
import { useListPrefs } from './listPrefs';
import { NoteContextMenu, NoteFilterBar, NoteFilterButton, PinMark } from './NoteFilter';
import { setListPrefs } from './listPrefs';
import { EMPTY_FILTER } from '../core/noteFilter';
import { compareReminders, hasOpenReminder } from '../core/tasks';
import { reminderText } from './planner/ReminderButton';
import { matchNote, parseQuery } from '../core/search';
import { useDialogs, useSafe } from './dialogs';
import { Menu } from './Menu';
import { useAi } from './ai/AiContext';
import { AiSearchCard } from './ai/AiSearchCard';
import { SemanticSearchCard } from './SemanticNotes';
import { useAppSettings } from './Settings';
import { OrganizeDialog } from './ai/OrganizeDialog';
import { relTime, type ListMode, type SortKey, type View } from './view';

interface Props {
  view: View;
  selected: string | null;
  onSelect(guid: string | null): void;
  /** 데스크톱: ⌘/Ctrl+클릭하면 새 탭에서 */
  onOpenInNewTab?(guid: string): void;
  sort: SortKey;
  setSort(s: SortKey): void;
  mode: ListMode;
  setMode(m: ListMode): void;
  onNewNote(): void;
  /** 휴대폰 웹·좁은 창: 목록이 화면 너비를 다 쓴다 */
  narrow?: boolean;
}

const SORT_LABEL: Record<SortKey, string> = { updated: '수정한 날짜', created: '만든 날짜', title: '제목' };

export function taskCounts(tasks: Task[]): Map<string, { open: number; done: number }> {
  const m = new Map<string, { open: number; done: number }>();
  for (const t of tasks) {
    if (!t.noteGuid) continue;
    const c = m.get(t.noteGuid) ?? { open: 0, done: 0 };
    if (t.completed) c.done++;
    else c.open++;
    m.set(t.noteGuid, c);
  }
  return m;
}

/** 태그와 그 아래 모든 하위 태그 */
export function tagWithChildren(tags: Tag[], guid: string): Set<string> {
  const ids = new Set([guid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const t of tags) if (t.parentGuid && ids.has(t.parentGuid) && !ids.has(t.guid)) { ids.add(t.guid); grew = true; }
  }
  return ids;
}

export function useVisibleNotes(view: View, sort: SortKey) {
  const ai = useAi();
  const { dir, filter } = useListPrefs();
  const data = useLiveQuery(async () => ({
    notes: await db.notes.toArray(),
    notebooks: await db.notebooks.toArray(),
    tags: await db.tags.toArray(),
    tasks: await db.tasks.toArray(),
    eventNotes: new Set((await db.events.toArray()).map((e) => e.noteGuid).filter(Boolean) as string[]),
  }), []);
  return useMemo(() => {
    if (!data) return { notes: [] as Note[], data, pinnedCount: 0 };
    const nbMap = new Map(data.notebooks.map((n) => [n.guid, n]));
    const tagMap = new Map(data.tags.map((t) => [t.guid, t]));
    const taskCount = taskCounts(data.tasks);
    let list: Note[];
    switch (view.type) {
      case 'trash':
        list = data.notes.filter((n) => !n.active);
        break;
      case 'notebook':
        list = data.notes.filter((n) => n.active && n.notebookGuid === view.guid);
        break;
      case 'stack':
        list = data.notes.filter((n) => n.active && nbMap.get(n.notebookGuid)?.stack === view.name);
        break;
      case 'tag': {
        // 하위 태그의 노트도 포함
        const ids = tagWithChildren(data.tags, view.guid);
        list = data.notes.filter((n) => n.active && n.tagGuids.some((g) => ids.has(g)));
        break;
      }
      case 'search': {
        const q = parseQuery(view.query);
        const ctx = {
          now: Date.now(),
          notebookName: (g: string) => nbMap.get(g)?.name ?? '',
          notebookStack: (g: string) => nbMap.get(g)?.stack ?? null,
          tagName: (g: string) => tagMap.get(g)?.name ?? '',
          tasksOf: (g: string) => taskCount.get(g) ?? { open: 0, done: 0 },
          hasEvent: (g: string) => data.eventNotes.has(g),
          attachmentText: (h: string) => ai.texts.text(h),
        };
        list = data.notes.filter((n) => n.active && matchNote(q, n, ctx));
        break;
      }
      default:
        list = data.notes.filter((n) => n.active);
    }
    const cmp: Record<SortKey, (a: Note, b: Note) => number> = {
      updated: (a, b) => b.updated - a.updated,
      created: (a, b) => b.created - a.created,
      title: (a, b) => (a.title || '제목 없음').localeCompare(b.title || '제목 없음'),
    };
    if (view.type === 'trash') list.sort((a, b) => (b.deleted ?? 0) - (a.deleted ?? 0));
    else {
      list.sort(cmp[sort]);
      if (dir === 'asc') list.reverse();
    }
    list = applyFilter(list, filter, {
      notebookStack: (g) => nbMap.get(g)?.stack ?? null,
      withChildren: (g) => tagWithChildren(data.tags, g),
      hasTasks: (g) => taskCount.has(g),
    });
    // 고정한 노트는 목록 맨 위 (휴지통·검색 결과에서는 그대로)
    let pinnedCount = 0;
    if (view.type !== 'trash' && view.type !== 'search') {
      const { pinned, rest } = pinnedFirst(list);
      pinnedCount = pinned.length;
      list = [...pinned, ...rest];
    }
    return { notes: list, data, pinnedCount };
  }, [data, view, sort, dir, filter, ai.texts, ai.version]);
}

export function NoteList({ view, selected, onSelect, onOpenInNewTab, sort, setSort, mode, setMode, onNewNote, narrow }: Props) {
  const ai = useAi();
  const settings = useAppSettings();
  const [organize, setOrganize] = useState(false);
  const { notes, data, pinnedCount } = useVisibleNotes(view, sort);
  const { dir } = useListPrefs();
  const shortcuts = useLiveQuery(() => repo.getShortcuts(), []) ?? [];
  const [ctx, setCtx] = useState<null | { note: Note; x: number; y: number }>(null);
  // 다른 목록으로 가면 필터를 비운다 (Evernote처럼 목록마다 새로)
  const viewKey = JSON.stringify(view);
  useEffect(() => { setListPrefs({ filter: EMPTY_FILTER }); }, [viewKey]);
  const { prompt, confirm } = useDialogs();
  const safe = useSafe();
  const nbName = (g: string) => data?.notebooks.find((n) => n.guid === g)?.name ?? '';
  const taskCount = useMemo(() => taskCounts(data?.tasks ?? []), [data]);
  // 리마인더 목록 (명세: 노트 목록 위 리마인더 구역). 휴지통·검색에서는 숨긴다
  const reminders = view.type === 'trash' || view.type === 'search' ? [] : notes.filter(hasOpenReminder).sort(compareReminders);
  const [remindersOpen, setRemindersOpen] = useState(true);

  const title =
    view.type === 'all' ? '노트'
    : view.type === 'trash' ? '휴지통'
    : view.type === 'notebook' ? nbName(view.guid)
    : view.type === 'stack' ? view.name
    : view.type === 'tag' ? `# ${data?.tags.find((t) => t.guid === view.guid)?.name ?? ''}`
    : '검색 결과';

  const highlightWords = view.type === 'search' ? parseQuery(view.query).terms.filter((t) => t.kind === 'word' && !t.negate).map((t) => t.value.replace(/\*$/, '')) : [];

  return (
    <section className={`flex shrink-0 flex-col ${narrow ? 'w-full px-3' : 'ml-2 w-[348px]'}`} aria-label="노트 목록">
      <header className="pb-2 pt-5">
        <div className="flex items-baseline gap-2 px-1">
          <h1 className="truncate text-[22px] font-semibold leading-8 text-ink">{title}</h1>
          {notes.length > 0 && <span className="text-[13px] text-ink-3" aria-label={`노트 ${notes.length}개`}>{notes.length}</span>}
        </div>
        {view.type === 'search' && <p className="mt-1 truncate px-1 text-[12px] text-ink-2">{view.query}</p>}
        <div className="mt-2 flex items-center justify-end gap-1">
          {view.type === 'search' && !view.savedGuid && (
            <button
              onClick={async () => { const n = await prompt({ title: '검색 저장', label: '이름', initial: view.query }); if (n) safe(() => repo.saveSearch(n, view.query)); }}
              className="mr-auto flex h-8 items-center gap-1 rounded-md px-2 text-[12px] text-ink-2 hover:bg-surface hover:text-ink"
            >
              <Save size={14} /> 검색 저장
            </button>
          )}
          {view.type === 'trash' && notes.length > 0 && (
            <button
              onClick={async () => {
                if (await confirm({ title: '휴지통 비우기', body: `노트 ${notes.length}개를 영구 삭제합니다. 되돌릴 수 없습니다.`, confirmText: '영구 삭제', danger: true })) {
                  await safe(() => repo.emptyTrash());
                  onSelect(null);
                }
              }}
              className="h-8 rounded-md px-2 text-[13px] font-medium text-accent hover:bg-surface"
            >
              휴지통 비우기
            </button>
          )}
          {view.type !== 'trash' && ai.on.organize && notes.length > 0 && (
            <button title="AI 정리 비서 — 이 목록의 노트에 노트북·태그·제목 제안" aria-label="AI 정리 비서" onClick={() => setOrganize(true)} className="flex h-8 items-center gap-1 rounded-md px-2 text-[12px] text-ink-2 hover:bg-surface hover:text-ink">
              <Sparkles size={14} className="text-primary" /> 정리
            </button>
          )}
          {view.type !== 'trash' && <NoteFilterButton />}
          {view.type !== 'trash' && (
            <div className="[&>div>button]:h-8 [&>div>button]:w-8" title={`정렬: ${SORT_LABEL[sort]}`}>
              <Menu label={`정렬 (${SORT_LABEL[sort]})`} trigger={dir === 'asc' ? <ArrowUpNarrowWide size={18} /> : <ArrowDownWideNarrow size={18} />}
                items={[
                  ...(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({ label: (k === sort ? '✓ ' : '   ') + SORT_LABEL[k], onSelect: () => setSort(k) })),
                  ...(sort === 'title'
                    ? [{ label: (dir === 'desc' ? '✓ ' : '   ') + '가나다순', separatorBefore: true, onSelect: () => setListPrefs({ dir: 'desc' }) }, { label: (dir === 'asc' ? '✓ ' : '   ') + '가나다 역순', onSelect: () => setListPrefs({ dir: 'asc' }) }]
                    : [{ label: (dir === 'desc' ? '✓ ' : '   ') + '최근 것부터', separatorBefore: true, onSelect: () => setListPrefs({ dir: 'desc' }) }, { label: (dir === 'asc' ? '✓ ' : '   ') + '오래된 것부터', onSelect: () => setListPrefs({ dir: 'asc' }) }]),
                ]} />
            </div>
          )}
          <div className="[&>div>button]:h-8 [&>div>button]:w-8">
            <Menu label="보기 옵션" trigger={<SlidersHorizontal size={17} />} items={[
              { label: (mode === 'snippets' ? '✓ ' : '   ') + '스니펫 (목록)', onSelect: () => setMode('snippets') },
              { label: (mode === 'cards' ? '✓ ' : '   ') + '카드', onSelect: () => setMode('cards') },
            ]} />
          </div>
        </div>
      </header>

      {view.type !== 'trash' && <NoteFilterBar />}
      {ctx && <NoteContextMenu note={ctx.note} x={ctx.x} y={ctx.y} onClose={() => setCtx(null)} onOpenInNewTab={onOpenInNewTab} isShortcut={shortcuts.some((x) => x.kind === 'note' && x.id === ctx.note.guid)} />}
      {organize && <OrganizeDialog guids={notes.map((n) => n.guid)} onClose={() => setOrganize(false)} />}
      {view.type === 'search' && (
        <>
          <AiSearchCard query={view.query} onOpen={(g) => onSelect(g)} exists={(g) => !!data?.notes.some((n) => n.guid === g && n.active)} />
          {settings.ai.search && <SemanticSearchCard query={view.query} shown={new Set(notes.map((n) => n.guid))} onOpen={(g) => onSelect(g)} />}
        </>
      )}

      {reminders.length > 0 && (
        <div className="mx-3 mb-2 rounded-lg bg-editor px-1 py-1" aria-label="리마인더">
          <button onClick={() => setRemindersOpen((o) => !o)} className="flex w-full items-center gap-1 px-2 py-1 text-left text-[12px] font-semibold text-ink-2">
            {remindersOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />} <Bell size={12} /> 리마인더 <span className="font-normal text-ink-3">{reminders.length}</span>
          </button>
          {remindersOpen && (
            <div className="max-h-[180px] overflow-y-auto">
              {reminders.map((n) => {
                const late = n.attributes.reminderTime != null && n.attributes.reminderTime < Date.now();
                return (
                  <div key={n.guid} className={`flex items-center gap-2 rounded-md px-2 py-1 ${selected === n.guid ? 'bg-surface' : 'hover:bg-surface/60'}`}>
                    <input type="checkbox" aria-label={`'${n.title || '제목 없음'}' 리마인더 완료`} onChange={() => safe(() => repo.setNoteReminderDone(n.guid, true))} className="h-3.5 w-3.5 shrink-0" />
                    <button onClick={() => onSelect(n.guid)} className="min-w-0 flex-1 truncate text-left text-[13px] text-ink">{n.title || '제목 없음'}</button>
                    {n.attributes.reminderTime != null && <span className={`shrink-0 text-[11px] ${late ? 'text-danger' : 'text-ink-3'}`}>{reminderText(n)}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className={`flex-1 overflow-y-auto pb-4 ${mode === 'cards' && notes.length > 0 ? 'grid auto-rows-min grid-cols-2 gap-2' : 'flex flex-col gap-2'}`}>
        {notes.length === 0 && (
          <div className="col-span-2 flex flex-1 flex-col items-center justify-center px-6 pb-16 text-center">
            {view.type !== 'search' && view.type !== 'trash' && <EmptyNotesArt className="mb-6 h-[124px] w-[156px]" />}
            <p className="text-[15px] font-semibold text-ink">{view.type === 'trash' ? '휴지통이 비어 있습니다' : view.type === 'search' ? '찾는 노트가 없습니다' : '첫 노트를 만들어 보세요'}</p>
            {view.type === 'search' && <p className="mt-2 text-[12px] leading-5 text-ink-2">intitle: notebook: stack: tag: created:day-7 todo:false resource:image/* contains:task reminderOrder:* any: "구절" -제외 단어* (A OR B) NOT</p>}
            {view.type !== 'search' && view.type !== 'trash' && (
              <p className="mt-3 text-[14px] leading-6 text-ink-2">
                {narrow ? '오른쪽 위' : '사이드바'}의 <button onClick={onNewNote} className="font-medium text-primary hover:underline">새 노트</button> 단추를 눌러 시작하세요.
              </p>
            )}
          </div>
        )}
        {notes.map((n, i) => (
          <Fragment key={n.guid}>
          {pinnedCount > 0 && (i === 0 || i === pinnedCount) && (
            <div className="col-span-2 px-1 pt-1 text-[12px] font-semibold text-ink-2">{i === 0 ? `고정됨 ${pinnedCount}` : '노트'}</div>
          )}
          <NoteCard note={n} selected={selected === n.guid} mode={mode} pinned={n.attributes.pinned != null && view.type !== 'trash'}
            meta={`${view.type === 'notebook' ? '' : `${nbName(n.notebookGuid)} · `}${view.type === 'trash' && n.deleted ? `${relTime(n.deleted)} 삭제` : relTime(sort === 'created' ? n.created : n.updated)}`}
            tasks={taskCount.get(n.guid)} tags={n.tagGuids.map((g) => data?.tags.find((t) => t.guid === g)).filter((t): t is Tag => !!t)} highlight={highlightWords}
            onContextMenu={(e) => { if (view.type === 'trash') return; e.preventDefault(); setCtx({ note: n, x: e.clientX, y: e.clientY }); }}
            onClick={(e) => ((e.metaKey || e.ctrlKey) && onOpenInNewTab ? onOpenInNewTab(n.guid) : onSelect(n.guid))}
            onAuxClick={(e) => { if (e.button === 1 && onOpenInNewTab) { e.preventDefault(); onOpenInNewTab(n.guid); } }} />
          </Fragment>
        ))}
      </div>
    </section>
  );
}

function Highlight({ text, words }: { text: string; words: string[] }) {
  if (!words.length) return <>{text}</>;
  const re = new RegExp(`(${words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi');
  return <>{text.split(re).map((part, i) => (i % 2 ? <mark key={i} className="sn-hit">{part}</mark> : part))}</>;
}

/**
 * 노트 카드 (명세 ② 스니펫 카드): 편집기색 바탕, 모서리 8, 안쪽 16.
 * 1줄 '노트북 · 시간'(12/500 보조색) → 제목(13/600) → 미리보기 2줄(13 보조색) → 체크리스트·작업·리마인더 배지 → 태그.
 * '보기 방식'(카드·스니펫·옆 목록·위 목록)에서도 이 카드를 그대로 쓴다.
 */
export function NoteCard({ note: n, selected, mode, meta, tasks, tags, highlight, onClick, onAuxClick, onContextMenu, pinned }: {
  note: Note; selected: boolean; mode: ListMode; meta: string; pinned?: boolean; onContextMenu?(e: React.MouseEvent): void;
  tasks?: { open: number; done: number }; tags: Tag[]; highlight: string[];
  onClick(e: React.MouseEvent): void; onAuxClick?(e: React.MouseEvent): void;
}) {
  return (
    <button
      onClick={onClick}
      onAuxClick={onAuxClick}
      onContextMenu={onContextMenu}
      aria-current={selected ? 'true' : undefined}
      className={`rounded-lg bg-editor p-4 text-left outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-accent ${selected ? 'ring-1 ring-accent/70' : 'hover:ring-1 hover:ring-line'} ${mode === 'cards' ? 'min-h-[150px]' : ''}`}
    >
      <div className="mb-1 flex items-center gap-1 truncate text-[12px] font-medium text-ink-2">{pinned && <PinMark />}{meta}</div>
      <div className="truncate text-[13px] font-semibold text-ink">{n.title || '제목 없음'}</div>
      <p className={`mt-1 text-[13px] leading-[18px] text-ink-2 ${mode === 'cards' ? 'line-clamp-5' : 'line-clamp-2'}`}>
        <Highlight text={n.contentText.slice(0, 300) || ' '} words={highlight} />
      </p>
      {((n.todoTotal ?? 0) > 0 || tasks || hasOpenReminder(n)) && (
        <div className="mt-2 flex flex-wrap gap-1">
          {tasks && (
            <span className="sn-task-badge inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[12px] font-medium" title="작업 (완료/전체)">
              <CheckCircle2 size={12} /> {tasks.done}/{tasks.open + tasks.done}
            </span>
          )}
          {(n.todoTotal ?? 0) > 0 && (
            <span className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[12px] font-medium ${n.todoDone === n.todoTotal ? 'bg-accent/15 text-accent' : 'bg-surface text-ink-2'}`} title="체크리스트">
              <CheckSquare size={12} /> {n.todoDone}/{n.todoTotal}
            </span>
          )}
          {hasOpenReminder(n) && (
            <span className="inline-flex items-center gap-1 rounded-lg bg-surface px-2 py-0.5 text-[12px] text-ink-2" title="리마인더">
              <Bell size={12} /> {reminderText(n)}
            </span>
          )}
        </div>
      )}
      {tags.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1">
          {tags.slice(0, 3).map((t) => (
            <span key={t.guid} className="rounded-full bg-surface px-2 py-0.5 text-[11px] text-ink-2" style={tagChipStyle(t)}>{t.name}</span>
          ))}
          {tags.length > 3 && <span className="text-[11px] text-ink-3">+{tags.length - 3}</span>}
        </div>
      )}
    </button>
  );
}
