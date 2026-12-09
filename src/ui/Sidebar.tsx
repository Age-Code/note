import { useLiveQuery } from 'dexie-react-hooks';
import { keyLabel } from '../desktop/platform';
import { useState, type ReactNode, forwardRef } from 'react';
import { Bot, Megaphone, SlidersHorizontal } from 'lucide-react';
import { useAi } from './ai/AiContext';
import { ArrowDownUp, Boxes, BookOpen, CalendarDays, CheckCircle2, ChevronDown, ChevronRight, FileText, Hash, House, Layers, LayoutTemplate, Moon, Paperclip, PanelLeftClose, PanelLeftOpen, Plus, Search, Settings, Star, Sun, Trash2, Users, X } from 'lucide-react';
import { db } from '../db/db';
import { repo } from '../db/repo';
import type { Notebook, Shortcut, Tag } from '../core/types';
import { useDialogs, useSafe } from './dialogs';
import { Menu } from './Menu';
import { AccountBar, type Account } from './Account';
import { exportNotesToEnex, importEnex } from '../db/enexIO';
import type { View } from './view';
import { TagColorPicker, tagIconStyle } from './tagStyle';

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
  theme: 'dark' | 'light';
  toggleTheme(): void;
  /** 환경설정 열기 (news: 새 소식 탭) */
  onPrefs?(tab?: 'news'): void;
  /** AI 비서 열기·닫기 (AI가 켜져 있을 때만 단추) */
  onAssistant?(): void;
  /** 새 소식에 안 본 것이 있음 */
  newsDot?: boolean;
  query: string;
  setQuery(q: string): void;
  onCollapse(): void;
  account: Account;
  /** 로그인했을 때만: 노트북 공유 */
  notebookShare?: { isShared(guid: string): boolean; open(nb: Notebook): void };
  /** 데스크톱: 설정 창 열기 */
  onSettings?(): void;
  /** 로그인했을 때만: 스페이스 목록과 만들기 */
  spaces?: { list: { id: string; name: string }[]; create(): void };
}

export const Sidebar = forwardRef<HTMLInputElement, Props>(function Sidebar({ view, setView, onNewNote, onNewTask, onNewEvent, onNewFromTemplate, onDaily, theme, toggleTheme, onPrefs, onAssistant, newsDot, query, setQuery, onCollapse, account, notebookShare, onSettings, spaces }, searchRef) {
  const ai = useAi();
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
  const shortcuts = useLiveQuery(() => repo.getShortcuts(), []) ?? [];
  const openTasks = useLiveQuery(() => db.tasks.filter((t) => !t.completed).count(), []) ?? 0;
  const templateCount = useLiveQuery(() => db.templates.count(), []) ?? 0;
  const notes = useLiveQuery(() => db.notes.filter((n) => n.active).toArray(), []) ?? [];
  const { prompt, confirm, toast } = useDialogs();
  const safe = useSafe();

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

  const stacks = new Map<string, Notebook[]>();
  const loose: Notebook[] = [];
  for (const nb of notebooks) {
    if (nb.stack) stacks.set(nb.stack, [...(stacks.get(nb.stack) ?? []), nb]);
    else loose.push(nb);
  }

  const isActive = (v: View) => JSON.stringify(v) === JSON.stringify(view);
  const [colorFor, setColorFor] = useState<Tag | null>(null);

  const notebookMenu = (nb: Notebook) => [
    { label: '이름 바꾸기', onSelect: async () => { const n = await prompt({ title: '노트북 이름 바꾸기', initial: nb.name }); if (n != null) safe(() => repo.renameNotebook(nb.guid, n)); } },
    { label: nb.stack ? '스택 바꾸기·빼기' : '스택에 넣기', onSelect: async () => { const s = await prompt({ title: '스택', label: '스택 이름 (비우면 스택에서 뺌)', initial: nb.stack ?? '' }); if (s != null) safe(() => repo.setNotebookStack(nb.guid, s)); } },
    { label: '기본 노트북으로 지정', disabled: nb.isDefault, onSelect: () => safe(() => repo.setDefaultNotebook(nb.guid)) },
    { label: hasShortcut(shortcuts, 'notebook', nb.guid) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'notebook', id: nb.guid })) },
    ...(notebookShare ? [{ label: notebookShare.isShared(nb.guid) ? '노트북 공유 설정' : '노트북 공유', onSelect: () => notebookShare.open(nb) }] : []),
    { label: 'ENEX로 내보내기', onSelect: async () => {
      const guids = await db.notes.where('notebookGuid').equals(nb.guid).filter((n) => n.active).primaryKeys();
      if (!guids.length) return toast('이 노트북에 노트가 없습니다.');
      await safe(() => exportNotesToEnex(guids, nb.name));
    } },
    { label: 'HTML로 내보내기', onSelect: async () => {
      const notes = (await db.notes.where('notebookGuid').equals(nb.guid).filter((n) => n.active).toArray()).sort((a, b) => b.updated - a.updated);
      if (!notes.length) return toast('이 노트북에 노트가 없습니다.');
      const { exportNotesHtml } = await import('./exportHtml');
      await safe(() => exportNotesHtml(nb.name, notes));
    } },
    { label: 'PDF로 내보내기 (인쇄)', onSelect: async () => {
      const notes = (await db.notes.where('notebookGuid').equals(nb.guid).filter((n) => n.active).toArray()).sort((a, b) => b.updated - a.updated);
      if (!notes.length) return toast('이 노트북에 노트가 없습니다.');
      toast("인쇄 창의 '대상'에서 'PDF로 저장'을 고르세요.");
      const { printNotebook } = await import('./exportHtml');
      await safe(() => printNotebook(nb.name, notes));
    } },
    { label: '노트북 삭제', danger: true, separatorBefore: true, onSelect: async () => {
      if (await confirm({ title: `'${nb.name}' 삭제`, body: '노트북 안의 노트는 휴지통으로 이동합니다.', confirmText: '삭제', danger: true })) {
        await safe(() => repo.deleteNotebook(nb.guid));
        if (isActive({ type: 'notebook', guid: nb.guid })) setView({ type: 'all' });
      }
    } },
  ];

  const tagMenu = (t: Tag) => [
    { label: '색 정하기…', onSelect: () => setColorFor(t) },
    { label: '이름 바꾸기', onSelect: async () => { const n = await prompt({ title: '태그 이름 바꾸기', initial: t.name }); if (n != null) safe(() => repo.renameTag(t.guid, n)); } },
    { label: '하위 태그 만들기', onSelect: async () => { const n = await prompt({ title: `'${t.name}' 아래 새 태그` }); if (n) safe(() => repo.createTag(n, t.guid)); } },
    { label: '상위 태그 바꾸기', onSelect: async () => {
      const n = await prompt({ title: '상위 태그', label: '상위 태그 이름 (비우면 맨 위로)', initial: tags.find((x) => x.guid === t.parentGuid)?.name ?? '' });
      if (n == null) return;
      const parent = n.trim() ? tags.find((x) => x.name.toLocaleLowerCase() === n.trim().toLocaleLowerCase()) : null;
      if (n.trim() && !parent) return safe(async () => { throw new Error(`'${n}' 태그가 없습니다.`); });
      safe(() => repo.setTagParent(t.guid, parent?.guid ?? null));
    } },
    { label: hasShortcut(shortcuts, 'tag', t.guid) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'tag', id: t.guid })) },
    { label: '태그 삭제', danger: true, separatorBefore: true, onSelect: async () => {
      if (await confirm({ title: `'${t.name}' 태그 삭제`, body: '노트에서 이 태그가 떨어집니다. 노트는 지워지지 않습니다.', confirmText: '삭제', danger: true })) {
        await safe(() => repo.deleteTag(t.guid));
        if (isActive({ type: 'tag', guid: t.guid })) setView({ type: 'all' });
      }
    } },
  ];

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

  return (
    <aside className="flex w-[246px] shrink-0 flex-col overflow-y-auto px-3.5 pb-3 pt-4">
      <div className="mb-4 flex items-center justify-between px-1">
        <div className="flex items-center gap-2">
          <img src="/logo.svg" alt="" className="h-6 w-6" />
          <span className="text-[16px] font-semibold tracking-tight text-ink">note</span>
        </div>
        <div className="flex items-center">
        <button onClick={onCollapse} title={`사이드바 접기 (${keyLabel('⌥⌘S', 'Ctrl+Alt+S')})`} aria-label="사이드바 접기" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface">
          <PanelLeftClose size={15} />
        </button>
        <button onClick={toggleTheme} title={theme === 'dark' ? '라이트 테마' : '다크 테마'} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface">
          {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
        </button>
        {onPrefs && (
          <button onClick={() => onPrefs('news')} title="새 소식" aria-label="새 소식" className="relative flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface">
            <Megaphone size={15} />
            {newsDot && <span className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary" />}
          </button>
        )}
        {onPrefs && (
          <button onClick={() => onPrefs()} title="환경설정 (AI 기능·편집기·단축키)" aria-label="환경설정" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface">
            <SlidersHorizontal size={15} />
          </button>
        )}
        {onSettings && (
          <button onClick={onSettings} title="데스크톱 설정" aria-label="데스크톱 설정" className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface">
            <Settings size={15} />
          </button>
        )}
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (query.trim()) setView({ type: 'search', query: query.trim() });
        }}
        className="relative mb-2.5"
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

      {/* + 새로 만들기: 새 노트 / 새 작업 / 새 일정 (명세 ③ §1) */}
      <div className="mb-4 flex w-fit items-center rounded-full bg-primary text-on-primary">
        <button onClick={onNewNote} className="flex h-10 items-center gap-1.5 rounded-l-full pl-4 pr-3 text-[14px] font-semibold hover:brightness-105">
          <Plus size={16} strokeWidth={2.5} /> 새 노트
        </button>
        <span className="h-5 w-px bg-on-primary/25" />
        <div className="pr-1 [&>div>button]:text-on-primary [&>div>button:hover]:bg-black/10">
          <Menu label="새로 만들기" align="left" trigger={<ChevronDown size={16} />} items={[
            { label: '새 노트', onSelect: onNewNote },
            { label: '템플릿으로 새 노트…', onSelect: onNewFromTemplate },
            { label: '오늘 노트', onSelect: onDaily },
            { label: '새 작업', onSelect: onNewTask, separatorBefore: true },
            { label: '새 일정', onSelect: onNewEvent },
          ]} />
        </div>
      </div>

      <nav className="flex flex-col gap-px">
        <NavItem icon={<House size={16} />} label="홈" active={isActive({ type: 'home' })} onClick={() => setView({ type: 'home' })} />
        {shortcuts.length > 0 && (
          <Group title="바로가기" icon={<Star size={14} />}>
            {shortcuts.map((s, i) => {
              const info = shortcutLabel(s);
              return info && <NavItem key={i} depth={1} icon={info.icon} label={info.label} active={isActive(info.view)} onClick={() => setView(info.view)} />;
            })}
          </Group>
        )}
        <NavItem icon={<FileText size={16} />} label="노트" count={counts?.active} active={isActive({ type: 'all' })} onClick={() => setView({ type: 'all' })} />
        <NavItem icon={<CheckCircle2 size={16} />} label="작업" count={openTasks || undefined} active={isActive({ type: 'tasks' })} onClick={() => setView({ type: 'tasks' })} />
        <NavItem icon={<CalendarDays size={16} />} label="캘린더" active={isActive({ type: 'calendar' })} onClick={() => setView({ type: 'calendar' })} />
        <NavItem icon={<Paperclip size={16} />} label="첨부" active={isActive({ type: 'files' })} onClick={() => setView({ type: 'files' })} />
        <NavItem icon={<LayoutTemplate size={16} />} label="템플릿" count={templateCount || undefined} active={isActive({ type: 'templates' })} onClick={() => setView({ type: 'templates' })} />
        {onAssistant && ai.on.assistant && <NavItem icon={<Bot size={16} className="text-primary" />} label="AI 비서" active={false} onClick={onAssistant} />}

        <Group
          title="노트북"
          icon={<BookOpen size={16} />}
          onOpen={() => setView({ type: 'notebooks' })}
          onAdd={async () => { const n = await prompt({ title: '새 노트북', label: '이름' }); if (n) { const nb = await safe(() => repo.createNotebook(n)); if (nb) setView({ type: 'notebook', guid: nb.guid }); } }}
        >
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

        <Group title="태그" icon={<Hash size={16} />} onOpen={() => setView({ type: 'tags' })} onAdd={async () => { const n = await prompt({ title: '새 태그', label: '이름 (쉼표 불가)' }); if (n) safe(() => repo.createTag(n)); }}>
          {tags.length === 0 ? <p className="px-2 py-1 pl-8 text-[12px] text-ink-3">태그가 없습니다</p> : renderTags(null, 1)}
        </Group>

        {spaces && (
          <Group title="스페이스" icon={<Boxes size={16} />} onAdd={spaces.create}>
            {spaces.list.length === 0
              ? <p className="px-2 py-1 pl-8 text-[12px] text-ink-3">+ 를 눌러 같이 쓰는 공간 만들기</p>
              : spaces.list.map((s) => <NavItem key={s.id} depth={1} label={s.name} active={isActive({ type: 'space', id: s.id })} onClick={() => setView({ type: 'space', id: s.id })} />)}
          </Group>
        )}

        {searches.length > 0 && (
          <Group title="저장된 검색" icon={<Search size={16} />}>
            {searches.map((s) => (
              <NavItem key={s.guid} depth={1} label={s.name} active={view.type === 'search' && view.savedGuid === s.guid} onClick={() => { setQuery(s.query); setView({ type: 'search', query: s.query, savedGuid: s.guid }); }}
                menu={[
                  { label: hasShortcut(shortcuts, 'search', s.guid) ? '바로가기에서 빼기' : '바로가기에 추가', onSelect: () => safe(() => repo.toggleShortcut({ kind: 'search', id: s.guid })) },
                  { label: '삭제', danger: true, onSelect: () => safe(() => repo.deleteSearch(s.guid)) },
                ]} />
            ))}
          </Group>
        )}

        <div className="mt-2">
          {account.kind === 'user' && <NavItem icon={<Users size={16} />} label="나와 공유됨" active={isActive({ type: 'shared' })} onClick={() => setView({ type: 'shared' })} />}
          <NavItem icon={<Trash2 size={16} />} label="휴지통" count={counts?.trash || undefined} active={isActive({ type: 'trash' })} onClick={() => setView({ type: 'trash' })} />
          <NavItem
            icon={<ArrowDownUp size={16} />}
            label="가져오기·내보내기"
            active={false}
            onClick={importFile}
            menu={[
              { label: 'ENEX 파일 가져오기…', onSelect: importFile },
              { label: '모든 노트 ENEX로 내보내기', onSelect: exportAll },
            ]}
          />
        </div>
      </nav>

      <AccountBar account={account} />
      {colorFor && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40" onMouseDown={(e) => { if (e.target === e.currentTarget) setColorFor(null); }}
          onKeyDown={(e) => { if (e.key === 'Escape') setColorFor(null); }} role="dialog" aria-label={`'${colorFor.name}' 태그 색`}>
          <div className="w-[340px] rounded-xl bg-app p-4 shadow-xl">
            <div className="mb-3 text-[15px] font-semibold text-ink">‘{colorFor.name}’ 태그 색</div>
            <TagColorPicker value={tags.find((x) => x.guid === colorFor.guid)?.color ?? null} onPick={(c) => { const g = colorFor.guid; setColorFor(null); safe(() => repo.setTagColor(g, c)); }} />
            <div className="mt-4 flex justify-end"><button type="button" autoFocus onClick={() => setColorFor(null)} className="h-8 rounded-md px-3 text-[13px] text-ink-2 hover:bg-surface">닫기</button></div>
          </div>
        </div>
      )}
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

const hasShortcut = (list: Shortcut[], kind: Shortcut['kind'], id: string) => list.some((s) => s.kind === kind && s.id === id);

function Group({ title, icon, children, onAdd, onOpen }: { title: string; icon: ReactNode; children: ReactNode; onAdd?: () => void; onOpen?: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="mt-1">
      <div className="group flex h-[30px] items-center rounded-md pr-1 hover:bg-surface">
        {onOpen ? (
          <>
            <button onClick={onOpen} title={`${title} 모두 보기`} className="flex flex-1 items-center gap-2 px-2 text-left text-[13px] text-ink">
              <span className="text-ink-2">{icon}</span>
              <span className="flex-1">{title}</span>
            </button>
            <button onClick={() => setOpen((o) => !o)} aria-label={open ? `${title} 접기` : `${title} 펼치기`} className="flex h-6 w-6 items-center justify-center rounded text-ink-3 hover:text-ink">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
          </>
        ) : (
          <button onClick={() => setOpen((o) => !o)} className="flex flex-1 items-center gap-2 px-2 text-left text-[13px] text-ink">
            <span className="text-ink-2">{icon}</span>
            <span className="flex-1">{title}</span>
            <span className="text-ink-3">{open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</span>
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
    <div className={`group flex h-[30px] items-center rounded-md pr-1 ${active ? 'bg-surface' : 'hover:bg-surface/60'}`}>
      <button onClick={onClick} className="flex min-w-0 flex-1 items-center gap-2 px-2 text-left text-[13px] text-ink" style={{ paddingLeft: 8 + depth * 16 }}>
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
