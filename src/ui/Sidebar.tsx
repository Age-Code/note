import { noteTitle } from '../core/diary';
import { useLiveQuery } from 'dexie-react-hooks';
import { isDesktop, keyLabel } from '../desktop/platform';
import { useMemo, useState, type ReactNode, forwardRef } from 'react';
import { canRecord } from './ai/Recorder';
import { useAppSettings } from './settingsStore';
import type { SidebarItem } from '../core/settings';
import type { NoteIntent } from './noteIntent';
import { NotebookPen, Book, Boxes, BookOpen, Image as ImageIcon, Mic, PenLine, Sparkles, Sun, Tag, CalendarDays, CalendarPlus, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, CirclePlus, FilePlus2, FileText, Hash, House, Layers, LayoutTemplate, ListPlus, MoreHorizontal, CircleX, CircleEllipsis, AudioLines, SlidersHorizontal, Trash2, Paperclip, Plus, Search, Star, Users, X, PanelLeftOpen } from 'lucide-react';
import { importEnexFiles as importEnexFileList, importMessage } from '../db/enexIO';
import { db } from '../db/db';
import { useActiveNotes, useAllNotes } from '../db/liveNotes';
import { repo } from '../db/repo';
import type { Shortcut } from '../core/types';
import { useSafe } from './dialogs';
import { Menu } from './Menu';
import { AccountBar, type Account, type AccountExtras } from './Account';
import type { View } from './view';
import { tagIconStyle } from './tagStyle';
import { toggleStack, useClosedStacks } from './stackFold';
import { hasShortcut, useOrgMenus, type NotebookShareHook } from './orgMenus';

interface Props {
  view: View;
  setView(v: View): void;
  onNewNote(): void;
  onNewTask(): void;
  onNewEvent(): void;
  /** 템플릿 골라 새 노트 */
  onNewFromTemplate(): void;
  /** 오늘 노트(데일리 노트) 열기 */
  onDaily(): void;
  /** 새 노트를 만들고 바로 녹음·사진·파일·스케치 */
  onNewWith?(kind: NoteIntent): void;
  /** 새 템플릿 만들기 */
  onNewTemplate?(): void;
  /** AI 비서(프롬프트) 열기 */
  onAiPrompt?(): void;
  /** 계정 줄의 테마·환경설정·새 소식 */
  extras: AccountExtras;
  query: string;
  setQuery(q: string): void;
  /** 접기 (휴대폰에서는 서랍 닫기) */
  onCollapse(): void;
  account: Account;
  /** 로그인했을 때만: 노트북 공유 */
  notebookShare?: NotebookShareHook;
  /** 로그인했을 때만: 스페이스 목록과 만들기 */
  spaces?: { list: { id: string; name: string }[]; create(): void };
  /** 휴대폰 서랍으로 띄웠을 때 */
  drawer?: boolean;
  /** 최근 노트 열기 */
  onOpenNote(guid: string): void;
  /** 있으면 검색 칸을 누를 때 칸에서 입력받는 대신 가운데 검색 창을 연다 */
  onOpenSearch?(): void;
}

const HINT_KEY = 'sn.shortcutHintClosed';

/**
 * 왼쪽 사이드바 (명세 ④ 사이드바 구성):
 * 검색 → 새 노트·빠른 단추 → 바로가기 → 노트·작업·파일·캘린더·템플릿 → 노트북·태그·나와 공유됨 → 스페이스 → (맨 아래 고정) 계정 줄.
 * 가운데만 스크롤되고, 계정 줄은 어느 화면에서나 사이드바 맨 아래에 붙어 있다.
 */
export const Sidebar = forwardRef<HTMLInputElement, Props>(function Sidebar({ view, setView, onNewNote, onNewTask, onNewEvent, onNewFromTemplate, onDaily, onNewWith, onNewTemplate, onAiPrompt, extras, query, setQuery, onCollapse, account, notebookShare, spaces, drawer, onOpenNote, onOpenSearch }, searchRef) {
  const sb = useAppSettings().sidebar;
  const hidden = sb?.hide ?? [];
  const showCounts = !!sb?.counts;
  const quick = sb?.quick !== false;
  const [scOpen, setScOpen] = useState(() => localStorage.getItem('sn.group.바로가기') === '1');
  const show = (k: SidebarItem) => !hidden.includes(k);
  const notebooks = useLiveQuery(() => db.notebooks.orderBy('name').toArray(), []) ?? [];
  const tags = useLiveQuery(() => db.tags.orderBy('name').toArray(), []) ?? [];
  const searches = useLiveQuery(() => db.searches.orderBy('name').toArray(), []) ?? [];
  const all = useAllNotes();
  const counts = useMemo(() => {
    if (!all) return undefined;
    const byNb = new Map<string, number>();
    let active = 0;
    for (const n of all) if (n.active) { active++; byNb.set(n.notebookGuid, (byNb.get(n.notebookGuid) ?? 0) + 1); }
    return { active, trash: all.length - active, byNb };
  }, [all]);
  const openTasks = useLiveQuery(() => db.tasks.filter((t) => !t.completed).count(), []) ?? 0;
  const notes = useActiveNotes();
  const safe = useSafe();
  const { notebookMenu, tagMenu, colorDialog, newNotebook, newTag, shortcuts } = useOrgMenus({ view, setView, notebookShare });
  const [hintClosed, setHintClosed] = useState(() => localStorage.getItem(HINT_KEY) === '1');

  const closed = useClosedStacks();
  const stacks = new Map<string, typeof notebooks>();
  const loose: typeof notebooks = [];
  for (const nb of notebooks) {
    if (nb.stack) stacks.set(nb.stack, [...(stacks.get(nb.stack) ?? []), nb]);
    else loose.push(nb);
  }

  const isActive = (v: View) => JSON.stringify(v) === JSON.stringify(view);

  const renderTags = (parent: string | null, depth: number): ReactNode =>
    tags.filter((t) => t.parentGuid === parent).map((t) => (
      <div key={t.guid}>
        <NavItem depth={depth} icon={<Hash size={14} style={tagIconStyle(t)} />} label={t.name} active={isActive({ type: 'tag', guid: t.guid })} onClick={() => setView({ type: 'tag', guid: t.guid })} menu={tagMenu(t)} />
        {renderTags(t.guid, depth + 1)}
      </div>
    ));

  const shortcutLabel = (s: Shortcut): { label: string; view: View; icon: ReactNode } | null => {
    if (s.kind === 'notebook') { const nb = notebooks.find((n) => n.guid === s.id); return nb ? { label: nb.name, view: { type: 'notebook', guid: nb.guid }, icon: <BookOpen size={14} /> } : null; }
    if (s.kind === 'tag') { const t = tags.find((n) => n.guid === s.id); return t ? { label: t.name, view: { type: 'tag', guid: t.guid }, icon: <Hash size={14} style={tagIconStyle(t)} /> } : null; }
    if (s.kind === 'search') { const q = searches.find((n) => n.guid === s.id); return q ? { label: q.name, view: { type: 'search', query: q.query, savedGuid: q.guid }, icon: <Search size={14} /> } : null; }
    if (s.kind === 'note') { const n = notes.find((x) => x.guid === s.id); return n ? { label: noteTitle(n), view: { type: 'all' }, icon: <FileText size={14} /> } : null; }
    return null;
  };
  const recent = [...notes].sort((a, b) => b.updated - a.updated).slice(0, 3);
  const shortcutItems = shortcuts.map((s) => ({ s, info: shortcutLabel(s) })).filter((x) => x.info);

  const roundBtn = 'flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border border-line text-ink-2 hover:bg-surface hover:text-ink';

  return (
    <aside className={`group/side relative flex h-full w-[240px] shrink-0 flex-col ${drawer ? 'bg-app shadow-modal' : ''}`} aria-label="사이드바">
      {/* 위 고정: 이름표·검색·만들기 줄 (세로로 넘쳐도 찌그러지지 않게) */}
      <div className="shrink-0 px-3 pt-3">
        {/* 우리 이름표 (로고·이름) */}
        <div className="mb-2 flex h-7 items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <img src="/logo.svg" alt="" className="h-[22px] w-[22px]" />
            <span className="text-[15px] font-semibold tracking-tight text-ink">note</span>
          </div>
          {drawer && (
            <button onClick={onCollapse} title="닫기" aria-label="사이드바 닫기" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"><X size={16} /></button>
          )}
        </div>

        {onOpenSearch ? (
          <button type="button" onClick={onOpenSearch} aria-label="노트 검색" className="relative flex h-10 w-full items-center rounded-lg bg-surface pl-9 pr-3 text-left text-[14px] text-ink-2 hover:text-ink focus:outline-none focus:ring-1 focus:ring-accent">
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2" />
            {/* Evernote 데스크톱: '검색' 왼쪽, 단축키는 오른쪽 끝 회색 */}
            {isDesktop ? <><span className="flex-1">검색</span><span className="text-[13px] text-ink-3">{keyLabel('⌘K', 'Ctrl+K')}</span></> : `검색 (${keyLabel('⌘K', 'Ctrl+K')})`}
          </button>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (query.trim()) setView({ type: 'search', query: query.trim() });
            }}
            className="relative"
            role="search"
          >
            <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-2" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setQuery('')}
              placeholder={`검색 (${keyLabel('⌘K', 'Ctrl+K')})`}
              aria-label="노트 검색"
              className="h-10 w-full rounded-lg bg-surface pl-9 pr-8 text-[14px] text-ink outline-none placeholder:text-ink-2 focus:ring-1 focus:ring-accent"
            />
            {query && (
              <button type="button" onClick={() => setQuery('')} aria-label="검색어 지우기" className="absolute right-2 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded text-ink-2 hover:text-ink">
                <X size={14} />
              </button>
            )}
          </form>
        )}

        {/* 만들기 줄: 새 노트 알약 + 둥근 단추(새 작업 · 새 일정 · 새로 만들기) — 간격 6px */}
        <div className="mt-2.5 flex items-center gap-1.5">
          <button onClick={onNewNote} title={`새 노트 (${keyLabel('⌥N', 'Alt+N')})`} className="flex h-10 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-primary pl-2.5 pr-3 text-[14px] font-semibold text-on-primary hover:brightness-105">
            <FilePlus2 size={16} /> 새 노트
          </button>
          {quick && <button onClick={onNewTask} title="새 작업" aria-label="새 작업" className={roundBtn}><ListPlus size={17} className="text-task" /></button>}
          {/* Evernote: 작업 · 회의 녹음 · 더보기 (녹음을 못 하는 브라우저면 새 일정) */}
          {quick && (onNewWith && canRecord()
            ? <button onClick={() => onNewWith('record')} title="회의 녹음" aria-label="회의 녹음" className={roundBtn}><AudioLines size={17} className="text-accent" /></button>
            : <button onClick={onNewEvent} title="새 일정" aria-label="새 일정" className={roundBtn}><CalendarPlus size={17} className="text-accent" /></button>)}
          {/* Menu 단추 모양을 둥근 단추로 맞춘다 */}
          <div className="[&>div>button]:h-[38px] [&>div>button]:w-[38px] [&>div>button]:rounded-full [&>div>button]:border [&>div>button]:border-line">
            <Menu label="새로 만들기" header="새로 만들기" align="left" trigger={<MoreHorizontal size={17} />} items={[
              { label: '일정', icon: <CalendarPlus />, onSelect: onNewEvent },
              ...(onNewWith ? [
                ...(canRecord() ? [{ label: '음성 메모', icon: <Mic />, onSelect: () => onNewWith('record'), separatorBefore: true }] : []),
                { label: '사진', icon: <ImageIcon />, onSelect: () => onNewWith('image'), separatorBefore: !canRecord() },
                { label: '파일', icon: <Paperclip />, onSelect: () => onNewWith('file') },
                { label: '스케치', icon: <PenLine />, onSelect: () => onNewWith('sketch') },
              ] : []),
              { label: '템플릿으로 노트', icon: <LayoutTemplate />, onSelect: onNewFromTemplate, separatorBefore: true },
              ...(onNewTemplate ? [{ label: '새 템플릿', icon: <FileText />, onSelect: onNewTemplate }] : []),
              { label: '오늘 노트', icon: <Sun />, onSelect: onDaily },
              { label: '노트북', icon: <Book />, onSelect: newNotebook, separatorBefore: true },
              ...(spaces ? [{ label: '스페이스', icon: <Boxes />, onSelect: spaces.create }] : []),
              { label: '태그', icon: <Tag />, onSelect: newTag },
              ...(onAiPrompt ? [{ label: 'AI 프롬프트', icon: <Sparkles />, onSelect: onAiPrompt, separatorBefore: true }] : []),
            ]} />
          </div>
        </div>

      </div>

      {/* 가운데만 스크롤 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3">
        <nav className="mt-5 flex flex-col gap-px" aria-label="메뉴">
          <NavItem icon={<House size={16} />} label="홈" active={isActive({ type: 'home' })} onClick={() => setView({ type: 'home' })} />
          {/* 바로가기: 누르면 사이드바 안에서 펼침 — 바로가기(없으면 안내 카드)와 최근 노트 */}
          {show('shortcuts') && (
            <div className="group flex h-[30px] items-center rounded-md hover:bg-surface/60">
              <button onClick={() => setScOpen((o) => { localStorage.setItem('sn.group.바로가기', o ? '0' : '1'); return !o; })} aria-expanded={scOpen}
                className="flex min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[14px] font-medium text-ink">
                <span className="flex w-4 justify-center text-ink-2">
                  {scOpen ? <ChevronDown size={16} /> : <><span className="group-hover:hidden"><Star size={16} /></span><span className="hidden group-hover:inline"><ChevronRight size={16} /></span></>}
                </span>
                <span className="flex-1 truncate">바로가기</span>
              </button>
            </div>
          )}
          {show('shortcuts') && scOpen && (shortcutItems.length > 0
            ? shortcutItems.map(({ s, info }, i) => <NavItem key={i} depth={1} icon={info!.icon} label={info!.label} active={isActive(info!.view)} onClick={() => setView(info!.view)}
                menu={[{ label: '바로가기에서 빼기', onSelect: () => safe(() => repo.toggleShortcut({ kind: s.kind, id: s.id })) }]} />)
            : !hintClosed && (
              <div className="relative mb-1 ml-[22px] mr-0.5 mt-0.5 rounded-lg bg-surface px-3 py-2.5">
                <button onClick={() => { localStorage.setItem(HINT_KEY, '1'); setHintClosed(true); }} aria-label="안내 닫기" title="닫기" className="absolute right-2 top-2.5 flex h-4 w-4 items-center justify-center rounded-full text-ink-3 hover:text-ink"><CircleX size={14} /></button>
                <p className="pr-5 text-[13px] font-semibold text-ink">첫 바로가기 추가</p>
                <p className="mt-1 text-[13px] leading-[18px] text-ink-2">노트·노트북·스택·태그의 ··· 단추를 눌러 여기에 더하세요.</p>
              </div>
            ))}
          {/* 최근 노트 (바로가기를 펼쳤을 때, 노트가 있을 때만) */}
          {show('shortcuts') && scOpen && show('recent') && recent.length > 0 && (
            <div className="mt-2">
              <div className="pb-1 pl-5 pr-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-ink-2">최근 노트</div>
              {recent.map((n) => (
                <NavItem key={n.guid} depth={1} icon={<FileText size={14} />} label={noteTitle(n)} active={false} onClick={() => onOpenNote(n.guid)} />
              ))}
            </div>
          )}

          <div className="mt-2.5 flex flex-col gap-px">
            <NavItem icon={<FileText size={16} />} label="노트" count={showCounts ? counts?.active : undefined} active={isActive({ type: 'all' })} onClick={() => setView({ type: 'all' })} />
            {show('tasks') && <NavItem icon={<CheckCircle2 size={16} />} label="작업" count={showCounts ? openTasks || undefined : undefined} active={isActive({ type: 'tasks' })} onClick={() => setView({ type: 'tasks' })} />}
            {show('files') && <NavItem icon={<Paperclip size={16} />} label="파일" active={isActive({ type: 'files' })} onClick={() => setView({ type: 'files' })} />}
            {show('calendar') && <NavItem icon={<CalendarDays size={16} />} label="캘린더" active={isActive({ type: 'calendar' })} onClick={() => setView({ type: 'calendar' })} />}
            {show('diary') && <NavItem icon={<NotebookPen size={16} />} label="일기" active={isActive({ type: 'diary' })} onClick={() => setView({ type: 'diary' })} />}
            {show('templates') && <NavItem icon={<LayoutTemplate size={16} />} label="템플릿" active={isActive({ type: 'templates' })} onClick={() => setView({ type: 'templates' })} />}
          </div>

          <div className="mt-2.5 flex flex-col gap-px">
            <Group title="노트북" icon={<BookOpen size={16} />} onAdd={newNotebook} addLabel="새 노트북" onOpen={() => setView({ type: 'notebooks' })} defaultOpen={false}>
              {[...stacks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([stack, nbs]) => (
                <div key={stack}>
                  <NavItem depth={1} icon={<Layers size={14} />} label={stack} active={isActive({ type: 'stack', name: stack })} onClick={() => setView({ type: 'stack', name: stack })} fold={{ open: !closed.has(stack), toggle: () => toggleStack(stack) }} />
                  {!closed.has(stack) && nbs.map((nb) => (
                    <NavItem key={nb.guid} depth={2} icon={notebookShare?.isShared(nb.guid) ? <Users size={13} aria-label="공유 중" /> : nb.isDefault ? <BookOpen size={13} aria-label="기본 노트북" /> : undefined} label={nb.name} count={showCounts ? counts?.byNb.get(nb.guid) : undefined} active={isActive({ type: 'notebook', guid: nb.guid })} onClick={() => setView({ type: 'notebook', guid: nb.guid })} menu={notebookMenu(nb)} />
                  ))}
                </div>
              ))}
              {loose.map((nb) => (
                <NavItem key={nb.guid} depth={1} icon={notebookShare?.isShared(nb.guid) ? <Users size={13} aria-label="공유 중" /> : nb.isDefault ? <BookOpen size={13} aria-label="기본 노트북" /> : undefined} label={nb.name} count={showCounts ? counts?.byNb.get(nb.guid) : undefined} active={isActive({ type: 'notebook', guid: nb.guid })} onClick={() => setView({ type: 'notebook', guid: nb.guid })} menu={notebookMenu(nb)} />
              ))}
            </Group>
            {show('tags') && <Group title="태그" icon={<Hash size={16} />} onAdd={newTag} addLabel="새 태그" onOpen={() => setView({ type: 'tags' })} defaultOpen={false}>
              {renderTags(null, 1)}
            </Group>}
            {show('shared') && account.kind === 'user' && <NavItem icon={<Users size={16} />} label="나와 공유됨" active={isActive({ type: 'shared' })} onClick={() => setView({ type: 'shared' })} />}
            {show('searches') && searches.length > 0 && (
              <Group title="저장된 검색" icon={<Search size={16} />} defaultOpen={false}>
                {searches.map((s) => (
                  <NavItem key={s.guid} depth={1} label={s.name} active={view.type === 'search' && view.savedGuid === s.guid} onClick={() => { setQuery(s.query); setView({ type: 'search', query: s.query, savedGuid: s.guid }); }}
                    menu={[
                      { label: hasShortcut(shortcuts, 'search', s.guid) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'search', id: s.guid })) },
                      { label: '삭제', danger: true, onSelect: () => safe(() => repo.deleteSearch(s.guid)) },
                    ]} />
                ))}
              </Group>
            )}
          </div>

          {spaces && show('spaces') && (
            <div className="mt-2.5 flex flex-col gap-px">
              <Group title="스페이스" icon={<Boxes size={16} />} onAdd={spaces.create} addLabel="새 스페이스" defaultOpen={false}>
                {spaces.list.map((s) => <NavItem key={s.id} depth={1} label={s.name} active={isActive({ type: 'space', id: s.id })} onClick={() => setView({ type: 'space', id: s.id })} />)}
              </Group>
            </div>
          )}

          {/* 더보기: 휴지통 · 사이드바 꾸미기 (오른쪽에 붙어 열림) */}
          <div className="mt-2.5 [&>div]:w-full [&>div>button]:h-[30px] [&>div>button]:w-full [&>div>button]:justify-start [&>div>button]:px-2 [&>div>button]:text-ink">
            <Menu label="더보기" align="side" trigger={
              <span className="flex w-full items-center gap-2.5 text-[14px] font-medium">
                <span className="text-ink-2"><CircleEllipsis size={16} /></span>
                <span>더보기</span>
                {isActive({ type: 'trash' }) && <span className="ml-auto text-[11px] text-ink-3">휴지통</span>}
              </span>
            } items={[
              { label: `휴지통${showCounts && counts?.trash ? ` (${counts.trash})` : ''}`, icon: <Trash2 />, onSelect: () => setView({ type: 'trash' }) },
              { label: '사이드바 꾸미기', icon: <SlidersHorizontal />, accent: true, onSelect: () => extras.onPrefs?.('sidebar'), separatorBefore: true },
            ]} />
          </div>
        </nav>
      </div>

      {/* 맨 아래 고정: 계정 줄 */}
      <div className="shrink-0 px-3 pb-3 pt-2">
        <AccountBar account={account} extras={extras} />
      </div>
      {/* 오른쪽 아래 경계의 접기 단추 */}
      {!drawer && (
        <button onClick={onCollapse} title={`사이드바 접기 (${keyLabel('⌥⌘S', 'Ctrl+Alt+S')})`} aria-label="사이드바 접기"
          className="absolute bottom-16 right-0 flex h-[30px] w-5 translate-x-1/2 items-center justify-center rounded-md bg-surface text-ink-2 opacity-0 transition-opacity hover:text-ink focus:opacity-100 group-hover/side:opacity-100">
          <ChevronLeft size={14} />
        </button>
      )}
      {colorDialog}
    </aside>
  );
});

/**
 * 접힌 사이드바 (Evernote: 폭 72 — 검색 원 · 새 노트 원 · 메뉴 아이콘들 · 아래 펼치기 손잡이).
 * 1000px 이하 창에서는 저절로 이 모양이 된다.
 */
export function SidebarRail(props: { onExpand(): void; onNewNote(): void; onSearch(): void; setView(v: View): void; view?: View; /** 로그인했을 때만 '나와 공유됨' */ shared?: boolean }) {
  if (isDesktop) return <DesktopRail {...props} />;
  const { onExpand, onNewNote, onSearch, setView, view, shared } = props;
  const items: [string, ReactNode, View][][] = [
    [['홈', <House size={20} />, { type: 'home' }], ['노트', <FileText size={20} />, { type: 'all' }], ['작업', <CheckCircle2 size={20} />, { type: 'tasks' }], ['파일', <Paperclip size={20} />, { type: 'files' }], ['캘린더', <CalendarDays size={20} />, { type: 'calendar' }], ['일기', <NotebookPen size={20} />, { type: 'diary' }], ['템플릿', <LayoutTemplate size={20} />, { type: 'templates' }]],
    [['노트북', <BookOpen size={20} />, { type: 'notebooks' }], ['태그', <Hash size={20} />, { type: 'tags' }], ...(shared ? [['나와 공유됨', <Users size={20} />, { type: 'shared' }] as [string, ReactNode, View]] : [])],
    [['휴지통', <Trash2 size={20} />, { type: 'trash' }]],
  ];
  const on = (v: View) => !!view && (view.type === v.type || (v.type === 'all' && (view.type === 'notebook' || view.type === 'tag' || view.type === 'stack')));
  return (
    <aside className="relative flex w-[72px] shrink-0 flex-col items-center pt-6" aria-label="사이드바">
      <button onClick={onSearch} title={`검색 (${keyLabel('⌘K', 'Ctrl+K')})`} aria-label="검색" className="flex h-10 w-10 items-center justify-center rounded-full bg-surface text-ink-2 hover:text-ink"><Search size={18} /></button>
      <button onClick={onNewNote} title="새 노트" aria-label="새 노트" className="mt-5 flex h-10 w-10 items-center justify-center rounded-full bg-primary text-on-primary hover:brightness-105"><FilePlus2 size={18} /></button>
      <nav className="mt-5 flex min-h-0 flex-1 flex-col items-center gap-px overflow-y-auto" aria-label="메뉴">
        {items.map((g, gi) => (
          <div key={gi} className={`flex flex-col gap-px ${gi ? 'mt-3' : ''}`}>
            {g.map(([label, icon, v]) => (
              <button key={label} onClick={() => setView(v)} title={label} aria-label={label} aria-current={on(v) ? 'page' : undefined}
                className={`flex h-[30px] w-[52px] items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink [&>svg]:h-5 [&>svg]:w-5 ${on(v) ? 'bg-surface text-ink' : ''}`}>{icon}</button>
            ))}
          </div>
        ))}
      </nav>
      <button onClick={onExpand} title={`사이드바 펼치기 (${keyLabel('⌥⌘S', 'Ctrl+Alt+S')})`} aria-label="사이드바 펼치기"
        className="mb-3 mt-2 flex h-[30px] w-5 items-center justify-center self-end rounded-md bg-surface text-ink-2 hover:text-ink"><ChevronRight size={14} /></button>
    </aside>
  );
}

/** 데스크톱 접힌 사이드바(데스크톱 캡처 기준 56px): 펼치기 · 새 노트 · 검색 */
function DesktopRail({ onExpand, onNewNote, onSearch, setView, view, shared }: { onExpand(): void; onNewNote(): void; onSearch(): void; setView(v: View): void; view?: View; /** 로그인했을 때만 '나와 공유됨' */ shared?: boolean }) {
  // Evernote 좁은 창 레일과 같은 구성: 검색·새 노트(둥근) → 홈~템플릿 → 노트북·태그·공유 → 맨 아래 펼치기
  const item = (label: string, icon: ReactNode, v: View) => (
    <button key={label} onClick={() => setView(v)} title={label} aria-label={label} aria-current={view?.type === v.type ? 'page' : undefined}
      className={`flex h-8 w-8 items-center justify-center rounded-lg hover:bg-surface ${view?.type === v.type ? 'bg-surface text-ink' : 'text-ink-2'}`}>{icon}</button>
  );
  return (
    <aside aria-label="사이드바(접힘)" className="flex w-14 shrink-0 flex-col items-center gap-1 overflow-y-auto pb-3 pt-3 sn-noscrollbar">
      <button onClick={onSearch} title="검색" aria-label="검색" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface text-ink-2 hover:text-ink"><Search size={16} /></button>
      <button onClick={onNewNote} title="새 노트" aria-label="새 노트" className="mt-2 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary text-on-primary"><FilePlus2 size={17} /></button>
      <div className="mt-3 flex flex-col items-center gap-1">
        {item('홈', <House size={16} />, { type: 'home' })}
        {item('노트', <FileText size={16} />, { type: 'all' })}
        {item('작업', <CheckCircle2 size={16} />, { type: 'tasks' })}
        {item('파일', <Paperclip size={16} />, { type: 'files' })}
        {item('캘린더', <CalendarDays size={16} />, { type: 'calendar' })}
        {item('일기', <NotebookPen size={16} />, { type: 'diary' })}
        {item('템플릿', <LayoutTemplate size={16} />, { type: 'templates' })}
      </div>
      <div className="mt-3 flex flex-col items-center gap-1">
        {item('노트북', <BookOpen size={16} />, { type: 'notebooks' })}
        {item('태그', <Hash size={16} />, { type: 'tags' })}
        {shared && item('나와 공유됨', <Users size={16} />, { type: 'shared' })}
      </div>
      <button onClick={onExpand} title={`사이드바 펼치기 (${keyLabel('⌥⌘S', 'Ctrl+Alt+S')})`} aria-label="사이드바 펼치기" className="mt-auto flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-ink-2 hover:bg-surface"><PanelLeftOpen size={16} /></button>
    </aside>
  );
}

/**
 * 묶음 머리(노트북·태그·스페이스): 마우스를 올리면 왼쪽 아이콘이 펼침 화살표로, 오른쪽 끝에 ⊕가 나온다.
 * 펼치면 목록 아래에 청록 '+ 새 …' 줄.
 */
function Group({ title, icon, children, onAdd, addLabel, onOpen, defaultOpen = true }: { title: string; icon: ReactNode; children: ReactNode; onAdd?: () => void; addLabel?: string; /** 있으면 이름 = 그 화면으로 이동, 아이콘 자리 화살표 = 펼침/접힘 */ onOpen?: () => void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(() => {
    const v = localStorage.getItem(`sn.group.${title}`);
    return v == null ? defaultOpen : v === '1';
  });
  const toggle = () => setOpen((o) => { localStorage.setItem(`sn.group.${title}`, o ? '0' : '1'); return !o; });
  return (
    <div>
      <div className="group flex h-[30px] items-center rounded-md pr-1 hover:bg-surface/60">
        {onOpen ? (
          <>
            <button onClick={toggle} aria-expanded={open} aria-label={open ? `${title} 접기` : `${title} 펼치기`} className="ml-2 flex h-6 w-4 shrink-0 items-center justify-center text-ink-2">
              <span className="group-hover:hidden">{icon}</span>
              <span className="hidden group-hover:inline">{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
            </button>
            <button onClick={onOpen} title={`${title} 모두 보기`} className="flex min-w-0 flex-1 items-center px-2.5 text-left text-[14px] font-medium text-ink">
              <span className="flex-1 truncate">{title}</span>
            </button>
          </>
        ) : (
          <button onClick={toggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[14px] font-medium text-ink">
            <span className="flex w-4 justify-center text-ink-2">
              <span className="group-hover:hidden">{icon}</span>
              <span className="hidden group-hover:inline">{open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}</span>
            </span>
            <span className="flex-1 truncate">{title}</span>
          </button>
        )}
        {onAdd && (
          <button onClick={onAdd} aria-label={addLabel ?? `새 ${title}`} title={addLabel ?? `새 ${title}`} className="flex h-6 w-6 items-center justify-center rounded text-ink-2 opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100">
            <CirclePlus size={15} />
          </button>
        )}
      </div>
      {open && (
        <div className="flex flex-col gap-px">
          {children}
          {onAdd && addLabel && (
            <button onClick={onAdd} className="flex h-[30px] items-center gap-2 rounded-md pl-6 pr-2 text-left text-[13px] text-accent hover:bg-surface/60">
              <Plus size={15} /> {addLabel}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function NavItem({ icon, label, count, active, onClick, depth = 0, menu, fold }: { icon?: ReactNode; label: string; count?: number; active: boolean; onClick(): void; depth?: number; menu?: Parameters<typeof Menu>[0]['items']; /** 있으면 아이콘 왼쪽에 펼침 화살표 (터치 화면에서도 보이게 늘 표시) */ fold?: { open: boolean; toggle(): void } }) {
  return (
    <div className={`group relative flex h-[30px] items-center rounded-md pr-1 ${active ? 'bg-surface' : 'hover:bg-surface/60'}`}>
      <button onClick={onClick} aria-current={active ? 'page' : undefined} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[14px] font-medium text-ink" style={{ paddingLeft: 8 + depth * 16 }}>
        {icon && <span className="shrink-0 text-ink-2">{icon}</span>}
        <span className="truncate">{label}</span>
        {count != null && <span className="ml-auto text-[12px] text-ink-3">{count}</span>}
      </button>
      {fold && (
        <button onClick={fold.toggle} aria-expanded={fold.open} aria-label={fold.open ? `'${label}' 접기` : `'${label}' 펼치기`} title={fold.open ? '접기' : '펼치기'}
          className="absolute inset-y-0 flex w-[22px] items-center justify-center rounded text-ink-2 hover:text-ink" style={{ left: depth * 16 - 15 }}>
          {fold.open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        </button>
      )}
      {menu && (
        <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <Menu items={menu} align="left" />
        </div>
      )}
    </div>
  );
}

/** ENEX 파일 골라 가져오기 (사이드바 더보기 · 데스크톱 메뉴 파일 › 가져오기) */
export function importEnexFiles({ toast, safe, setView }: { toast(msg: string): void; safe: <T>(f: () => Promise<T>) => Promise<T | undefined>; setView(v: View): void }) {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.enex,application/enex+xml,application/xml,text/xml', multiple: true });
  input.onchange = async () => {
    const rs = await safe(() => importEnexFileList([...(input.files ?? [])], (name) => toast(`'${name}' 가져오는 중…`)));
    for (const r of rs ?? []) toast(importMessage(r));
    const last = rs?.[rs.length - 1];
    if (last) setView({ type: 'notebook', guid: last.notebookGuid });
  };
  input.click();
}
