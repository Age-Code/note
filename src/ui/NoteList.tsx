import { useGrowing } from './useGrowing';
import { noteTitle } from '../core/diary';
import { useLiveQuery } from 'dexie-react-hooks';
import { tagChipStyle } from './tagStyle';
import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowDownWideNarrow, ArrowUpNarrowWide, Bell, Sparkles, CheckCircle2, ChevronDown, ChevronRight, SlidersHorizontal } from 'lucide-react';
import { EmptyNotesArt } from './EmptyArt';
import { db } from '../db/db';
import { useAllNotes } from '../db/liveNotes';
import { repo } from '../db/repo';
import type { Note, Tag, Task } from '../core/types';
import { applyFilter, pinnedFirst } from '../core/noteFilter';
import { DEFAULT_SHOW, useListPrefs, type ListShow } from './listPrefs';
import { groupNotes, type GroupBy } from '../core/noteGroups';
import { myFiles } from './Editor';
import { NoteContextMenu, NoteFilterBar, NoteFilterButton, PinMark } from './NoteFilter';
import { setListPrefs } from './listPrefs';
import { EMPTY_FILTER } from '../core/noteFilter';
import { compareReminders, hasOpenReminder } from '../core/tasks';
import { reminderText } from './planner/ReminderButton';
import { matchNote, parseQuery } from '../core/search';
import { clearMulti, rangeMulti, setMulti, toggleMulti, useMultiSelect } from './multiSelect';
import { useDialogs, useSafe } from './dialogs';
import { useAi } from './ai/AiContext';
import { AiSearchCard } from './ai/AiSearchCard';
import { SemanticSearchCard } from './SemanticNotes';
import { useAppSettings } from './settingsStore';
import { OrganizeDialog } from './ai/OrganizeDialog';
import { relTime, type ListMode, type SortKey, type View } from './view';

interface Props {
  view: View;
  selected: string | null;
  onSelect(guid: string | null): void;
  /** 데스크톱: 가운데 클릭(또는 오른쪽 클릭 메뉴)하면 새 탭에서 */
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
  const all = useAllNotes();
  const rest = useLiveQuery(async () => ({
    notebooks: await db.notebooks.toArray(),
    tags: await db.tags.toArray(),
    tasks: await db.tasks.toArray(),
    eventNotes: new Set((await db.events.toArray()).map((e) => e.noteGuid).filter(Boolean) as string[]),
  }), []);
  const data = useMemo(() => (all && rest ? { ...rest, notes: all } : undefined), [all, rest]);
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
      title: (a, b) => (noteTitle(a)).localeCompare(noteTitle(b)),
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
  const { show, group } = useListPrefs();
  const shortcuts = useLiveQuery(() => repo.getShortcuts(), []) ?? [];
  const [ctx, setCtx] = useState<null | { note: Note; x: number; y: number }>(null);
  // 다른 목록으로 가면 필터를 비운다 (Evernote처럼 목록마다 새로)
  const viewKey = JSON.stringify(view);
  useEffect(() => { setListPrefs({ filter: EMPTY_FILTER }); clearMulti(); }, [viewKey]);
  const multi = useMultiSelect();
  const { prompt, confirm, toast } = useDialogs();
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

  const top = mode === 'top' && !narrow;
  const listMode: ListMode = mode === 'top' && narrow ? 'side' : mode;
  const timeOf = (n: Note) => (sort === 'created' ? n.created : n.updated);
  const groups = useMemo(() => {
    const rest = notes.slice(pinnedCount);
    const gs = groupNotes(rest, group, { time: timeOf, notebook: (n) => nbName(n.notebookGuid) });
    if (pinnedCount > 0 && gs.length === 1 && !gs[0].label) gs[0].label = '노트';
    return [...(pinnedCount > 0 ? [{ key: 'pinned', label: `고정됨 ${pinnedCount}`, items: notes.slice(0, pinnedCount) }] : []), ...gs.filter((g) => g.items.length)];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [notes, pinnedCount, group, sort, data]);

  // 노트 수천 개를 한꺼번에 그리지 않는다 (고른 노트와 그 아래 몇 개는 꼭 그린다: '다음 노트로'가 쓴다)
  const selectedAt = useMemo(() => (selected ? notes.findIndex((n) => n.guid === selected) + 30 : 0), [notes, selected]);
  const grow = useGrowing(notes.length, 150, `${viewKey}|${sort}|${mode}`, selectedAt);
  const drawn = useMemo(() => {
    let room = grow.limit;
    return groups.flatMap((g) => {
      if (room <= 0) return [];
      const items = g.items.slice(0, room);
      room -= items.length;
      return [{ ...g, items, count: g.items.length }];
    });
  }, [groups, grow.limit]);

  const highlightWords = view.type === 'search' ? parseQuery(view.query).terms.filter((t) => t.kind === 'word' && !t.negate).map((t) => t.value.replace(/\*$/, '')) : [];

  return (
    <section
      onKeyDown={(e) => {
        // 목록에 포커스가 있을 때 Ctrl/⌘+A = 목록 노트 모두 고르기
        if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a' && view.type !== 'trash' && !(e.target as HTMLElement).closest('input,textarea,[contenteditable="true"]')) {
          e.preventDefault();
          setMulti(notes.map((x) => x.guid));
        }
        // Delete(맥은 ⌘+Backspace도) = 고른 노트를 휴지통으로. 목록 안에서만 받아 편집기의 지우기와 겹치지 않는다
        const del = e.key === 'Delete' || (e.key === 'Backspace' && e.metaKey);
        if (del && view.type !== 'trash' && !e.altKey && !(e.target as HTMLElement).closest('input,textarea,[contenteditable="true"],[role="menu"],[role="dialog"]')) {
          const ids = multi.length > 1 ? multi : selected ? [selected] : [];
          if (!ids.length) return;
          e.preventDefault();
          const order = notes.map((x) => x.guid);
          const next = order.find((g, i) => !ids.includes(g) && i > Math.max(...ids.map((x) => order.indexOf(x)))) ?? order.filter((g) => !ids.includes(g)).pop() ?? null;
          void (async () => {
            const ok = await safe(async () => { for (const g of ids) await repo.trashNote(g); return true; });
            if (!ok) return;
            clearMulti();
            onSelect(next);
            const one = ids.length === 1 ? notes.find((x) => x.guid === ids[0]) : null;
            toast(one ? `'${noteTitle(one)}'을(를) 휴지통으로 옮겼습니다` : `노트 ${ids.length}개를 휴지통으로 옮겼습니다`, {
              label: '실행 취소', run: () => { void (async () => { for (const g of ids) await repo.restoreNote(g); onSelect(ids[0]); })(); },
            });
          })();
        }
      }}
      className={`flex shrink-0 flex-col ${narrow ? 'w-full px-3' : top ? 'mx-2 h-[42%] min-h-[220px] w-auto' : 'ml-2 w-[clamp(264px,calc(100vw-556px),348px)]'}`} aria-label="노트 목록">
      <header className="pb-3 pt-[22px]">
        <div className="flex items-baseline gap-2 px-1">
          <h1 className="truncate text-[22px] font-semibold leading-8 text-ink">{title}</h1>
          <span className="text-[13px] text-ink-3" aria-label={`노트 ${notes.length}개`}>{notes.length}</span>
          {view.type === 'search' && !view.savedGuid && (
            // Evernote 'Save search': 제목 옆 파란 글자. 저장한 검색은 바로가기에 들어간다
            <button
              onClick={async () => { const n = await prompt({ title: '검색 저장', label: '이름', initial: view.query }); if (n && (await safe(() => repo.saveSearchToShortcuts(n, view.query)))) toast(`'${n}' 검색을 바로가기에 저장했습니다`); }}
              className="ml-1 shrink-0 text-[12px] font-medium text-primary hover:underline"
            >
              검색 저장
            </button>
          )}
        </div>
        {view.type === 'search' && <p className="mt-1 truncate px-1 text-[12px] text-ink-2">{view.query}</p>}
        <div className="mt-3 flex items-center justify-end gap-1">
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
          <SortViewButton sort={sort} setSort={setSort} mode={mode} setMode={setMode} narrow={narrow} canSort={view.type !== 'trash'} />
        </div>
      </header>

      {view.type !== 'trash' && <NoteFilterBar />}
      {ctx && <NoteContextMenu note={ctx.note} x={ctx.x} y={ctx.y} onClose={() => setCtx(null)} onOpenInNewTab={onOpenInNewTab} onOpen={(g) => onSelect(g)} isShortcut={shortcuts.some((x) => x.kind === 'note' && x.id === ctx.note.guid)} />}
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
                    <input type="checkbox" aria-label={`'${noteTitle(n)}' 리마인더 완료`} onChange={() => safe(() => repo.setNoteReminderDone(n.guid, true))} className="h-3.5 w-3.5 shrink-0" />
                    <button onClick={() => onSelect(n.guid)} className="min-w-0 flex-1 truncate text-left text-[13px] text-ink">{noteTitle(n)}</button>
                    {n.attributes.reminderTime != null && <span className={`shrink-0 text-[11px] ${late ? 'text-danger' : 'text-ink-3'}`}>{reminderText(n)}</span>}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      <div className={`flex-1 overflow-y-auto pb-4 ${listMode === 'cards' && notes.length > 0 ? 'grid auto-rows-min grid-cols-2 gap-2' : 'flex flex-col'}`}>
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
        {listMode === 'side' && !top && notes.length > 0 && (
          <div className="sticky top-0 z-[1] grid grid-cols-[minmax(0,1fr)_84px_64px] gap-2 border-b border-line bg-app px-3 py-2 text-[12px] font-semibold text-ink-2" role="row">
            <span>제목</span><span>{sort === 'created' ? '만든 날짜' : sort === 'title' ? '수정한 날짜' : '수정한 날짜 ↓'}</span><span>태그</span>
          </div>
        )}
        {top && notes.length > 0 && (
          <div className="sticky top-0 z-[1] grid grid-cols-[minmax(0,3fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)] gap-3 border-b border-line bg-app px-3 py-1.5 text-[12px] font-semibold text-ink-3" role="row">
            <span>제목</span><span>{sort === 'created' ? '만든 날짜' : '수정한 날짜'}</span><span>{sort === 'created' ? '수정한 날짜' : '만든 날짜'}</span><span>노트북</span><span>태그</span>
          </div>
        )}
        {drawn.map((g) => (
          <Fragment key={g.key}>
            {g.label && (
              <div className={`col-span-2 px-1 text-[12px] font-semibold text-ink-2 ${listMode === 'snippets' || listMode === 'cards' ? 'pt-1' : 'pb-1 pt-3'}`}>
                {g.key === 'pinned' && <PinMark />} {g.label}{g.key !== 'pinned' && group !== 'none' && <span className="ml-1 font-normal text-ink-3">{g.count}</span>}
              </div>
            )}
            {g.items.map((n) => {
              const tags = n.tagGuids.map((t) => data?.tags.find((x) => x.guid === t)).filter((t): t is Tag => !!t);
              const pinned = n.attributes.pinned != null && view.type !== 'trash';
              const when = view.type === 'trash' && n.deleted ? `${relTime(n.deleted)} 삭제` : relTime(timeOf(n));
              const common = {
                onContextMenu: (e: React.MouseEvent) => { if (view.type === 'trash') return; e.preventDefault(); setCtx({ note: n, x: e.clientX, y: e.clientY }); },
                // Evernote: Ctrl/⌘+클릭 = 하나씩 더 고르기, Shift+클릭 = 범위 고르기 (새 탭은 가운데 클릭·오른쪽 클릭 메뉴)
                onClick: (e: React.MouseEvent) => {
                  if (view.type !== 'trash' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); toggleMulti(n.guid, selected); return; }
                  if (view.type !== 'trash' && e.shiftKey) { e.preventDefault(); window.getSelection()?.removeAllRanges(); rangeMulti(n.guid, selected, notes.map((x) => x.guid)); return; }
                  clearMulti();
                  onSelect(n.guid);
                },
                onAuxClick: (e: React.MouseEvent) => { if (e.button === 1 && onOpenInNewTab) { e.preventDefault(); onOpenInNewTab(n.guid); } },
              };
              const sel = multi.length > 1 ? multi.includes(n.guid) : selected === n.guid;
              if (top) return <TopRow key={n.guid} note={n} selected={sel} pinned={pinned} first={when} second={relTime(sort === 'created' ? n.updated : n.created)} notebook={nbName(n.notebookGuid)} tags={tags} show={show} {...common} />;
              if (listMode === 'side') return <SideRow key={n.guid} note={n} selected={sel} pinned={pinned} when={when} tags={tags} show={show} highlight={highlightWords} {...common} />;
              return (
                <NoteCard key={n.guid} note={n} selected={sel} mode={listMode} pinned={pinned} show={show}
                  meta={[view.type === 'notebook' || !show.notebook || listMode === 'cards' ? '' : nbName(n.notebookGuid), show.date ? when : '', show.created && view.type !== 'trash' ? `만듦 ${relTime(n.created)}` : ''].filter(Boolean).join(' · ')}
                  tasks={taskCount.get(n.guid)} tags={tags} highlight={highlightWords} {...common} />
              );
            })}
          </Fragment>
        ))}
        {grow.hasMore && <button ref={grow.ref} onClick={grow.more} className="col-span-2 mx-auto my-3 block h-8 shrink-0 rounded-full border border-line px-4 text-[13px] text-ink hover:bg-surface">더 보기 ({grow.left})</button>}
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
export function NoteCard({ note: n, selected, mode, meta, tasks, tags, highlight, onClick, onAuxClick, onContextMenu, pinned, show = DEFAULT_SHOW }: {
  note: Note; selected: boolean; mode: ListMode; meta: string; pinned?: boolean; onContextMenu?(e: React.MouseEvent): void; show?: ListShow;
  tasks?: { open: number; done: number }; tags: Tag[]; highlight: string[];
  onClick(e: React.MouseEvent): void; onAuxClick?(e: React.MouseEvent): void;
}) {
  const cards = mode === 'cards';
  const rem = show.reminders && hasOpenReminder(n);
  const badges = (show.tasks && tasks) || rem || (show.tags && tags.length > 0);
  return (
    <button
      onClick={onClick}
      onAuxClick={onAuxClick}
      onContextMenu={onContextMenu}
      data-note-guid={n.guid}
      aria-current={selected ? 'true' : undefined}
      className={cards
        ? `flex min-h-[255px] flex-col rounded-lg bg-editor p-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected ? 'ring-1 ring-accent/80' : 'hover:ring-1 hover:ring-line'}`
        : `flex flex-col border-b border-line/60 px-4 pb-4 pt-4 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent ${selected ? 'rounded-t-lg bg-editor' : 'hover:bg-editor/50'}`}
    >
      {show.image && cards && <Thumb note={n} className="-mx-4 -mt-4 mb-3 h-[96px] rounded-t-lg" />}
      <div className="flex min-h-0 flex-1 gap-3">
        <div className="flex min-w-0 flex-1 flex-col">
          {!cards && (meta || pinned) && <div className="mb-1 flex items-center gap-1 truncate text-[12px] text-ink-2">{pinned && <PinMark />}{meta}</div>}
          <div className={`text-[13px] font-semibold text-ink ${cards ? 'sn-ko line-clamp-2' : 'truncate'}`}>{shownTitle(n)}</div>
          {show.body && n.contentText && (
            <p className={`mt-1 text-[13px] leading-[18px] text-ink-2 ${cards ? 'sn-ko line-clamp-6' : 'truncate'}`}>
              <Highlight text={n.contentText.slice(0, 300)} words={highlight} />
            </p>
          )}
          {cards && <span className="flex-1" />}
          {badges && (
            <div className="mt-2 flex flex-wrap items-center gap-1">
              {show.tasks && tasks && (
                <span className="sn-task-badge inline-flex h-[18px] items-center gap-1 rounded-full px-1.5 text-[11px] font-medium" title="작업 (완료/전체)">
                  <CheckCircle2 size={11} /> {tasks.done}/{tasks.open + tasks.done}
                </span>
              )}
              {rem && (
                <span className="inline-flex h-[18px] items-center gap-1 rounded-full bg-surface px-1.5 text-[11px] text-ink-2" title="리마인더">
                  <Bell size={11} /> {reminderText(n)}
                </span>
              )}
              {show.tags && tags.slice(0, 3).map((t) => (
                <span key={t.guid} className="inline-flex h-[18px] max-w-[120px] items-center truncate rounded-full bg-surface px-1.5 text-[11px] font-medium text-ink" style={tagChipStyle(t)}>{t.name}</span>
              ))}
              {show.tags && tags.length > 3 && <span className="text-[11px] text-ink-3">+{tags.length - 3}</span>}
            </div>
          )}
          {cards && meta && <div className="mt-3 truncate text-[12px] text-ink-2">{pinned && <PinMark />}{meta}</div>}
        </div>
        {show.image && !cards && <Thumb note={n} className="h-[64px] w-[64px] shrink-0 rounded-md" />}
      </div>
    </button>
  );
}

const MODES: [ListMode, string][] = [['snippets', '스니펫'], ['cards', '카드'], ['side', '옆 목록'], ['top', '위 목록']];
const SHOW_ITEMS: [keyof ListShow, string][] = [['image', '사진'], ['body', '본문'], ['tags', '태그'], ['reminders', '리마인더'], ['tasks', '작업'], ['notebook', '노트북'], ['date', '수정한 날짜'], ['created', '만든 날짜']];
const GROUPS: [GroupBy, string][] = [['none', '묶지 않기'], ['date', '날짜로 묶기'], ['notebook', '노트북으로 묶기']];

/** 노트의 첫 사진 (없으면 아무것도 그리지 않는다) */
function Thumb({ note, className }: { note: Note; className: string }) {
  const img = note.resources?.find((r) => r.mime.startsWith('image/'));
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!img) return;
    let alive = true;
    myFiles.url(img.hash, img.mime).then((u) => alive && setUrl(u), () => {});
    return () => { alive = false; };
  }, [img?.hash, img?.mime]);
  if (!img || !url) return null;
  return <img src={url} alt="" loading="lazy" className={`object-cover ${className}`} />;
}

type RowProps = { note: Note; selected: boolean; pinned: boolean; tags: Tag[]; show: ListShow; onClick(e: React.MouseEvent): void; onAuxClick(e: React.MouseEvent): void; onContextMenu(e: React.MouseEvent): void };
const rowCls = (selected: boolean) => `w-full border-b border-line/60 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent ${selected ? 'bg-editor ring-1 ring-inset ring-accent/70' : 'hover:bg-editor/60'}`;

/** 옆 목록: 한 줄에 제목과 날짜 (Evernote Side list) */
function SideRow({ note: n, selected, pinned, when, tags, show, highlight, onClick, onAuxClick, onContextMenu }: RowProps & { when: string; highlight: string[] }) {
  return (
    <button onClick={onClick} onAuxClick={onAuxClick} onContextMenu={onContextMenu} aria-current={selected ? 'true' : undefined} className={`${rowCls(selected)} flex items-center gap-2 rounded-md px-3 py-2`}>
      {show.image && <Thumb note={n} className="h-7 w-7 shrink-0 rounded" />}
      {pinned && <PinMark />}
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-ink"><Highlight text={shownTitle(n)} words={highlight} /></span>
      {show.tags && tags[0] && <span className="max-w-[72px] shrink-0 truncate rounded-full bg-surface px-2 py-0.5 text-[11px] text-ink-2" style={tagChipStyle(tags[0])}>{tags[0].name}</span>}
      {show.date && <span className="shrink-0 text-[12px] text-ink-3">{when}</span>}
    </button>
  );
}

/** 위 목록: 편집기 위에 표 (제목·날짜 둘·노트북·태그) */
function TopRow({ note: n, selected, pinned, first, second, notebook, tags, show, onClick, onAuxClick, onContextMenu }: RowProps & { first: string; second: string; notebook: string }) {
  return (
    <button onClick={onClick} onAuxClick={onAuxClick} onContextMenu={onContextMenu} aria-current={selected ? 'true' : undefined} role="row"
      className={`${rowCls(selected)} grid grid-cols-[minmax(0,3fr)_minmax(0,1.2fr)_minmax(0,1.2fr)_minmax(0,1.4fr)_minmax(0,1.6fr)] items-center gap-3 px-3 py-1.5 text-[13px]`}>
      <span className="flex min-w-0 items-center gap-2">{show.image && <Thumb note={n} className="h-6 w-6 shrink-0 rounded" />}{pinned && <PinMark />}<span className="truncate font-medium text-ink">{shownTitle(n)}</span></span>
      <span className="truncate text-ink-2">{show.date ? first : ''}</span>
      <span className="truncate text-ink-2">{show.date ? second : ''}</span>
      <span className="truncate text-ink-2">{notebook}</span>
      <span className="truncate text-ink-3">{show.tags ? tags.map((t) => t.name).join(', ') : ''}</span>
    </button>
  );
}

/** Evernote '정렬 및 표시 옵션' 창: 정렬 기준 · 보기 방식 · 미리보기에 표시 · 묶어 보기를 한 창에 */
function SortViewButton({ sort, setSort, mode, setMode, narrow, canSort }: { sort: SortKey; setSort(k: SortKey): void; mode: ListMode; setMode(m: ListMode): void; narrow?: boolean; canSort: boolean }) {
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={btn} onClick={() => setOpen((o) => !o)} title="정렬 및 표시 옵션" aria-label="정렬 및 표시 옵션" aria-expanded={open}
        className={`flex h-7 w-7 items-center justify-center rounded-md hover:bg-surface hover:text-ink ${open ? 'bg-surface text-ink' : 'text-ink-2'}`}>
        <SlidersHorizontal size={16} />
      </button>
      {open && <SortViewPanel anchor={btn.current} onClose={() => setOpen(false)} {...{ sort, setSort, mode, setMode, narrow, canSort }} />}
    </>
  );
}

function SortViewPanel({ anchor, onClose, sort, setSort, mode, setMode, narrow, canSort }: { anchor: HTMLElement | null; onClose(): void; sort: SortKey; setSort(k: SortKey): void; mode: ListMode; setMode(m: ListMode): void; narrow?: boolean; canSort: boolean }) {
  const { dir, show, group } = useListPrefs();
  const pop = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ top: -9999, left: -9999 });
  const [sub, setSub] = useState<null | 'mode' | 'group'>(null);
  useLayoutEffect(() => {
    const r = anchor?.getBoundingClientRect();
    if (!r) return;
    const w = 252;
    setPos({ top: Math.min(r.bottom + 6, window.innerHeight - 40), left: Math.min(Math.max(8, r.left), window.innerWidth - w - 8) });
  }, [anchor]);
  useEffect(() => {
    const down = (e: MouseEvent) => { if (!pop.current?.contains(e.target as Node) && !anchor?.contains(e.target as Node)) onClose(); };
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('mousedown', down);
    document.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); document.removeEventListener('keydown', key); };
  }, [anchor, onClose]);
  const modes = narrow ? MODES.filter(([m]) => m !== 'top') : MODES;
  const row = 'flex h-9 w-full items-center gap-2 rounded-md px-2 text-left text-[14px] font-medium hover:bg-surface';
  const head = 'px-2 pb-1 pt-1.5 text-[12px] font-medium text-ink-2';
  const sep = <div className="-mx-2 my-1.5 border-t border-line/70" />;
  return createPortal(
    <div ref={pop} role="dialog" aria-label="정렬 및 표시 옵션" className="fixed z-[80] w-[252px] rounded-lg border border-line/70 bg-editor p-2 shadow-pop" style={pos}>
      {canSort && (
        <>
          <div className={head}>정렬 기준</div>
          {(['title', 'updated', 'created'] as SortKey[]).map((k) => (
            <button key={k} role="menuitemradio" aria-checked={sort === k} onClick={() => (sort === k ? setListPrefs({ dir: dir === 'desc' ? 'asc' : 'desc' }) : setSort(k))}
              className={`${row} ${sort === k ? 'text-accent' : 'text-ink'}`}>
              <span className="flex-1">{SORT_LABEL[k]}</span>
              {sort === k && <span title={k === 'title' ? (dir === 'desc' ? '가나다순' : '가나다 역순') : dir === 'desc' ? '최근 것부터' : '오래된 것부터'}>{dir === 'asc' ? <ArrowUpNarrowWide size={15} /> : <ArrowDownWideNarrow size={15} />}</span>}
            </button>
          ))}
          {sep}
        </>
      )}
      <button onClick={() => setSub(sub === 'mode' ? null : 'mode')} aria-expanded={sub === 'mode'} className={`${row} text-ink`}>
        <span className="flex-1 text-accent">보기 방식</span>
        <span className="text-[13px] font-normal text-ink-2">{modes.find(([m]) => m === mode)?.[1]}</span>
        <ChevronRight size={15} className={`text-ink-2 transition-transform ${sub === 'mode' ? 'rotate-90' : ''}`} />
      </button>
      {sub === 'mode' && (
        <div className="mb-1 ml-2 border-l border-line/70 pl-1.5">
          {modes.map(([m, l]) => (
            <button key={m} role="menuitemradio" aria-checked={mode === m} onClick={() => setMode(m)} className={`${row} h-8 ${mode === m ? 'text-accent' : 'text-ink'}`}>{l}</button>
          ))}
        </div>
      )}
      {sep}
      <div className={head}>미리보기에 표시</div>
      <div className="flex flex-wrap gap-1.5 px-2 pb-1.5 pt-0.5">
        {SHOW_ITEMS.map(([k, l]) => {
          const disabled = (mode === 'side' || mode === 'top') && !['date', 'created', 'tags', 'image', 'notebook'].includes(k);
          return (
            <button key={k} role="checkbox" aria-checked={show[k]} disabled={disabled} onClick={() => setListPrefs({ show: { ...show, [k]: !show[k] } })}
              className={`h-7 rounded-full border px-2.5 text-[12px] font-medium disabled:opacity-40 ${show[k] ? 'border-line text-ink' : 'border-transparent text-ink-2 hover:text-ink'}`}>{l}</button>
          );
        })}
      </div>
      {sep}
      <button onClick={() => setSub(sub === 'group' ? null : 'group')} aria-expanded={sub === 'group'} className={`${row} text-ink`}>
        <span className="flex-1">묶어 보기</span>
        <span className="text-[13px] font-normal text-ink-2">{GROUPS.find(([g]) => g === group)?.[1]}</span>
        <ChevronRight size={15} className={`text-ink-2 transition-transform ${sub === 'group' ? 'rotate-90' : ''}`} />
      </button>
      {sub === 'group' && (
        <div className="ml-2 border-l border-line/70 pl-1.5">
          {GROUPS.map(([g, l]) => (
            <button key={g} role="menuitemradio" aria-checked={group === g} onClick={() => setListPrefs({ group: g })} className={`${row} h-8 ${group === g ? 'text-accent' : 'text-ink'}`}>{l}</button>
          ))}
        </div>
      )}
    </div>,
    document.body,
  );
}

/** 목록에 보일 제목: 제목 없는 일기는 '날짜 장소' */
const shownTitle = noteTitle;
