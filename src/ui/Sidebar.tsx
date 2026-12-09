import { useLiveQuery } from 'dexie-react-hooks';
import { keyLabel } from '../desktop/platform';
import { useState, type ReactNode, forwardRef } from 'react';
import { Boxes, BookOpen, CalendarDays, CalendarPlus, CheckCircle2, ChevronDown, ChevronRight, FilePlus2, FileText, Hash, House, Layers, LayoutTemplate, ListPlus, MoreHorizontal, PanelLeftClose, PanelLeftOpen, Paperclip, Plus, Search, Star, Trash2, Users, X } from 'lucide-react';
import { db } from '../db/db';
import { repo } from '../db/repo';
import type { Shortcut } from '../core/types';
import { useDialogs, useSafe } from './dialogs';
import { Menu } from './Menu';
import { AccountBar, type Account, type AccountExtras } from './Account';
import { exportNotesToEnex, importEnex } from '../db/enexIO';
import type { View } from './view';
import { tagIconStyle } from './tagStyle';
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
}

const HINT_KEY = 'sn.shortcutHintClosed';

/**
 * 왼쪽 사이드바 (명세 ④ 사이드바 구성):
 * 검색 → 새 노트·빠른 단추 → 바로가기 → 노트·작업·파일·캘린더·템플릿 → 노트북·태그·나와 공유됨 → 스페이스 → (맨 아래 고정) 계정 줄.
 * 가운데만 스크롤되고, 계정 줄은 어느 화면에서나 사이드바 맨 아래에 붙어 있다.
 */
export const Sidebar = forwardRef<HTMLInputElement, Props>(function Sidebar({ view, setView, onNewNote, onNewTask, onNewEvent, onNewFromTemplate, onDaily, extras, query, setQuery, onCollapse, account, notebookShare, spaces, drawer }, searchRef) {
  const notebooks = useLiveQuery(() => db.notebooks.orderBy('name').toArray(), []) ?? [];
  const tags = useLiveQuery(() => db.tags.orderBy('name').toArray(), []) ?? [];
  const searches = useLiveQuery(() => db.searches.orderBy('name').toArray(), []) ?? [];
  const counts = useLiveQuery(async () => {
    const all = await db.notes.toArray();
    const byNb = new Map<string, number>();
    let active = 0;
    for (const n of all) if (n.active) { active++; byNb.set(n.notebookGuid, (byNb.get(n.notebookGuid) ?? 0) + 1); }
    return { active, trash: all.length - active, byNb };
  }, []);
  const openTasks = useLiveQuery(() => db.tasks.filter((t) => !t.completed).count(), []) ?? 0;
  const notes = useLiveQuery(() => db.notes.filter((n) => n.active).toArray(), []) ?? [];
  const { toast } = useDialogs();
  const safe = useSafe();
  const { notebookMenu, tagMenu, colorDialog, newNotebook, newTag, shortcuts } = useOrgMenus({ view, setView, notebookShare });
  const [hintClosed, setHintClosed] = useState(() => localStorage.getItem(HINT_KEY) === '1');

  const importFile = () => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.enex,application/enex+xml,application/xml,text/xml', multiple: true });
    input.onchange = async () => {
      for (const f of [...(input.files ?? [])]) {
        toast(`'${f.name}' 가져오는 중…`);
        const r = await safe(async () => importEnex(await f.text(), f.name));
        if (r) {
          toast(`노트 ${r.notes.toLocaleString('ko-KR')}개${r.files ? `, 첨부 ${r.files.toLocaleString('ko-KR')}개` : ''}를 '${r.notebookName}' 노트북으로 가져왔습니다.`);
          setView({ type: 'notebook', guid: r.notebookGuid });
        }
      }
    };
    input.click();
  };
  const exportAll = async () => {
    const all = await db.notes.filter((n) => n.active).primaryKeys();
    if (!all.length) return toast('내보낼 노트가 없습니다.');
    await safe(() => exportNotesToEnex(all, `note-전체-${new Date().toISOString().slice(0, 10)}`));
  };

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
    if (s.kind === 'note') { const n = notes.find((x) => x.guid === s.id); return n ? { label: n.title || '제목 없음', view: { type: 'all' }, icon: <FileText size={14} /> } : null; }
    return null;
  };
  const shortcutItems = shortcuts.map((s) => ({ s, info: shortcutLabel(s) })).filter((x) => x.info);

  const roundBtn = 'flex h-[38px] w-[38px] shrink-0 items-center justify-center rounded-full border border-line text-ink-2 hover:bg-surface hover:text-ink';

  return (
    <aside className={`flex h-full w-[256px] shrink-0 flex-col ${drawer ? 'bg-app shadow-modal' : ''}`} aria-label="사이드바">
      {/* 가운데만 스크롤 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-3 pb-3 pt-3">
        {/* 우리 이름표: 로고·이름 + 접기 */}
        <div className="group/brand mb-2.5 flex h-7 items-center justify-between px-1">
          <div className="flex items-center gap-2">
            <img src="/logo.svg" alt="" className="h-[22px] w-[22px]" />
            <span className="text-[15px] font-semibold tracking-tight text-ink">note</span>
          </div>
          <button onClick={onCollapse} title={drawer ? '닫기' : `사이드바 접기 (${keyLabel('⌥⌘S', 'Ctrl+Alt+S')})`} aria-label={drawer ? '사이드바 닫기' : '사이드바 접기'}
            className={`flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink ${drawer ? '' : 'opacity-0 focus:opacity-100 group-hover/brand:opacity-100'}`}>
            {drawer ? <X size={16} /> : <PanelLeftClose size={15} />}
          </button>
        </div>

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

        {/* 새 노트 + 빠른 단추 (새 작업 · 새 일정 · 더보기) */}
        <div className="mt-2.5 flex items-center gap-1.5">
          <button onClick={onNewNote} title={`새 노트 (${keyLabel('⌥N', 'Alt+N')})`} className="flex h-10 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full bg-primary pl-3 pr-3.5 text-[14px] font-semibold text-on-primary hover:brightness-105">
            <FilePlus2 size={17} /> 새 노트
          </button>
          <button onClick={onNewTask} title="새 작업" aria-label="새 작업" className={roundBtn}><ListPlus size={17} /></button>
          <button onClick={onNewEvent} title="새 일정" aria-label="새 일정" className={roundBtn}><CalendarPlus size={17} /></button>
          {/* Menu 단추 모양을 둥근 단추로 맞춘다 */}
          <div className="[&>div>button]:h-[38px] [&>div>button]:w-[38px] [&>div>button]:rounded-full [&>div>button]:border [&>div>button]:border-line">
          <Menu label="새로 만들기·가져오기" align="left" trigger={<MoreHorizontal size={17} />} items={[
            { label: '템플릿으로 새 노트…', onSelect: onNewFromTemplate },
            { label: '오늘 노트', onSelect: onDaily },
            { label: '새 노트북…', onSelect: newNotebook },
            { label: '새 태그…', onSelect: newTag },
            { label: 'ENEX 파일 가져오기…', onSelect: importFile, separatorBefore: true },
            { label: '모든 노트 ENEX로 내보내기', onSelect: exportAll },
          ]} />
          </div>
        </div>

        <nav className="mt-5 flex flex-col gap-px" aria-label="메뉴">
          {/* 바로가기: 비어 있으면 안내 카드 */}
          <SectionTitle icon={<Star size={16} />} label="바로가기" />
          {shortcutItems.length > 0
            ? shortcutItems.map(({ s, info }, i) => <NavItem key={i} depth={1} icon={info!.icon} label={info!.label} active={isActive(info!.view)} onClick={() => setView(info!.view)}
                menu={[{ label: '바로가기에서 빼기', onSelect: () => safe(() => repo.toggleShortcut({ kind: s.kind, id: s.id })) }]} />)
            : !hintClosed && (
              <div className="relative mb-1 ml-6 mr-1 mt-1 rounded-md bg-surface px-3 py-2.5">
                <button onClick={() => { localStorage.setItem(HINT_KEY, '1'); setHintClosed(true); }} aria-label="안내 닫기" title="닫기" className="absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full text-ink-3 hover:text-ink"><X size={13} /></button>
                <p className="pr-4 text-[13px] font-semibold text-ink">첫 바로가기를 추가하세요</p>
                <p className="mt-1 text-[12px] leading-[18px] text-ink-2">노트·노트북·태그의 ··· 메뉴에서 ‘바로가기에 추가’를 누르면 여기에 모입니다.</p>
              </div>
            )}

          <div className="mt-4 flex flex-col gap-px">
            <NavItem icon={<House size={16} />} label="홈" active={isActive({ type: 'home' })} onClick={() => setView({ type: 'home' })} />
            <NavItem icon={<FileText size={16} />} label="노트" count={counts?.active} active={isActive({ type: 'all' })} onClick={() => setView({ type: 'all' })} />
            <NavItem icon={<CheckCircle2 size={16} />} label="작업" count={openTasks || undefined} active={isActive({ type: 'tasks' })} onClick={() => setView({ type: 'tasks' })} />
            <NavItem icon={<Paperclip size={16} />} label="파일" active={isActive({ type: 'files' })} onClick={() => setView({ type: 'files' })} />
            <NavItem icon={<CalendarDays size={16} />} label="캘린더" active={isActive({ type: 'calendar' })} onClick={() => setView({ type: 'calendar' })} />
            <NavItem icon={<LayoutTemplate size={16} />} label="템플릿" active={isActive({ type: 'templates' })} onClick={() => setView({ type: 'templates' })} />
          </div>

          <div className="mt-4 flex flex-col gap-px">
            <Group title="노트북" icon={<BookOpen size={16} />} onAdd={newNotebook} onOpen={() => setView({ type: 'notebooks' })}>
              {[...stacks.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([stack, nbs]) => (
                <div key={stack}>
                  <NavItem depth={1} icon={<Layers size={14} />} label={stack} active={isActive({ type: 'stack', name: stack })} onClick={() => setView({ type: 'stack', name: stack })} />
                  {nbs.map((nb) => (
                    <NavItem key={nb.guid} depth={2} icon={notebookShare?.isShared(nb.guid) ? <Users size={13} aria-label="공유 중" /> : undefined} label={nb.name + (nb.isDefault ? ' (기본)' : '')} count={counts?.byNb.get(nb.guid)} active={isActive({ type: 'notebook', guid: nb.guid })} onClick={() => setView({ type: 'notebook', guid: nb.guid })} menu={notebookMenu(nb)} />
                  ))}
                </div>
              ))}
              {loose.map((nb) => (
                <NavItem key={nb.guid} depth={1} icon={notebookShare?.isShared(nb.guid) ? <Users size={13} aria-label="공유 중" /> : undefined} label={nb.name + (nb.isDefault ? ' (기본)' : '')} count={counts?.byNb.get(nb.guid)} active={isActive({ type: 'notebook', guid: nb.guid })} onClick={() => setView({ type: 'notebook', guid: nb.guid })} menu={notebookMenu(nb)} />
              ))}
            </Group>
            <Group title="태그" icon={<Hash size={16} />} onAdd={newTag} onOpen={() => setView({ type: 'tags' })} defaultOpen={false}>
              {tags.length === 0 ? <p className="py-1 pl-9 text-[12px] text-ink-3">태그가 없습니다</p> : renderTags(null, 1)}
            </Group>
            {account.kind === 'user' && <NavItem icon={<Users size={16} />} label="나와 공유됨" active={isActive({ type: 'shared' })} onClick={() => setView({ type: 'shared' })} />}
            {searches.length > 0 && (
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
            <NavItem icon={<Trash2 size={16} />} label="휴지통" count={counts?.trash || undefined} active={isActive({ type: 'trash' })} onClick={() => setView({ type: 'trash' })} />
          </div>

          {spaces && (
            <div className="mt-4 flex flex-col gap-px">
              <SectionTitle icon={<Boxes size={16} />} label="스페이스" />
              {spaces.list.map((s) => <NavItem key={s.id} depth={1} label={s.name} active={isActive({ type: 'space', id: s.id })} onClick={() => setView({ type: 'space', id: s.id })} />)}
              <button onClick={spaces.create} className="flex h-[30px] items-center gap-2 rounded-md pl-6 pr-2 text-left text-[13px] text-accent hover:bg-surface/60">
                <Plus size={15} /> 새 스페이스
              </button>
            </div>
          )}
        </nav>
      </div>

      {/* 맨 아래 고정: 계정 줄 */}
      <div className="shrink-0 px-3 pb-3 pt-2">
        <AccountBar account={account} extras={extras} />
      </div>
      {colorDialog}
    </aside>
  );
});

/** 접힌 사이드바: 펼치기 · 새 노트 · 검색 */
export function SidebarRail({ onExpand, onNewNote, onSearch, setView }: { onExpand(): void; onNewNote(): void; onSearch(): void; setView(v: View): void }) {
  return (
    <aside className="flex w-14 shrink-0 flex-col items-center gap-2 pt-4">
      <img src="/logo.svg" alt="note" className="mb-2 h-6 w-6" />
      <button onClick={onExpand} title={`사이드바 펼치기 (${keyLabel('⌥⌘S', 'Ctrl+Alt+S')})`} aria-label="사이드바 펼치기" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface"><PanelLeftOpen size={17} /></button>
      <button onClick={onSearch} title="검색" aria-label="검색" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface"><Search size={17} /></button>
      <button onClick={onNewNote} title="새 노트" aria-label="새 노트" className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-on-primary"><Plus size={18} strokeWidth={2.5} /></button>
      <button onClick={() => setView({ type: 'home' })} title="홈" aria-label="홈" className="mt-2 flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface"><House size={17} /></button>
      <button onClick={() => setView({ type: 'all' })} title="노트" aria-label="노트" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface"><FileText size={17} /></button>
      <button onClick={() => setView({ type: 'tasks' })} title="작업" aria-label="작업" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface"><CheckCircle2 size={17} /></button>
      <button onClick={() => setView({ type: 'calendar' })} title="캘린더" aria-label="캘린더" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink-2 hover:bg-surface"><CalendarDays size={17} /></button>
    </aside>
  );
}

function SectionTitle({ icon, label }: { icon: ReactNode; label: string }) {
  return (
    <div className="flex h-[31px] items-center gap-2.5 px-2 text-[14px] text-ink">
      <span className="text-ink-2">{icon}</span>
      <span>{label}</span>
    </div>
  );
}

function Group({ title, icon, children, onAdd, onOpen, defaultOpen = true }: { title: string; icon: ReactNode; children: ReactNode; onAdd?: () => void; onOpen?: () => void; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(() => {
    const v = localStorage.getItem(`sn.group.${title}`);
    return v == null ? defaultOpen : v === '1';
  });
  const toggle = () => setOpen((o) => { localStorage.setItem(`sn.group.${title}`, o ? '0' : '1'); return !o; });
  return (
    <div>
      <div className="group flex h-[31px] items-center rounded-md pr-1 hover:bg-surface/60">
        {onOpen ? (
          // Evernote처럼: 아이콘 자리의 화살표 = 펼침/접힘, 이름 = 그 화면(노트북·태그 모두 보기)으로
          <>
            <button onClick={toggle} aria-expanded={open} aria-label={open ? `${title} 접기` : `${title} 펼치기`} className="relative ml-2 flex h-6 w-5 shrink-0 items-center justify-center text-ink-2">
              <span className="group-hover:opacity-0">{icon}</span>
              <span className="absolute inset-0 flex items-center justify-center text-ink-3 opacity-0 group-hover:opacity-100">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
            </button>
            <button onClick={onOpen} title={`${title} 모두 보기`} className="flex min-w-0 flex-1 items-center px-2.5 text-left text-[14px] text-ink">
              <span className="flex-1 truncate">{title}</span>
            </button>
          </>
        ) : (
          <button onClick={toggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[14px] text-ink">
            <span className="text-ink-2">{icon}</span>
            <span className="flex-1 truncate">{title}</span>
            <span className="text-ink-3 opacity-0 group-hover:opacity-100">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
          </button>
        )}
        {onAdd && (
          <button onClick={onAdd} aria-label={`새 ${title}`} title={`새 ${title}`} className="flex h-6 w-6 items-center justify-center rounded text-ink-2 opacity-0 hover:text-ink group-hover:opacity-100 focus:opacity-100">
            <Plus size={14} />
          </button>
        )}
      </div>
      {open && <div className="flex flex-col gap-px">{children}</div>}
    </div>
  );
}

function NavItem({ icon, label, count, active, onClick, depth = 0, menu }: { icon?: ReactNode; label: string; count?: number; active: boolean; onClick(): void; depth?: number; menu?: Parameters<typeof Menu>[0]['items'] }) {
  return (
    <div className={`group flex h-[31px] items-center rounded-md pr-1 ${active ? 'bg-surface' : 'hover:bg-surface/60'}`}>
      <button onClick={onClick} aria-current={active ? 'page' : undefined} className="flex min-w-0 flex-1 items-center gap-2.5 px-2 text-left text-[14px] text-ink" style={{ paddingLeft: 8 + depth * 16 }}>
        {icon && <span className="shrink-0 text-ink-2">{icon}</span>}
        <span className="truncate">{label}</span>
        {count != null && <span className="ml-auto text-[12px] text-ink-3">{count}</span>}
      </button>
      {menu && (
        <div className="opacity-0 group-hover:opacity-100 focus-within:opacity-100">
          <Menu items={menu} align="left" />
        </div>
      )}
    </div>
  );
}
