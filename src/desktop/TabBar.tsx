/**
 * 데스크톱 탭 바 (창 맨 위). 탭 = 보고 있던 화면 + 연 노트.
 * 클릭으로 바꾸고, 끌어서 순서를 바꾸고, 가운데 클릭이나 X로 닫고, 우클릭 메뉴로 복제·고정·새 창.
 * Evernote 데스크톱 탭 줄처럼: 왼쪽 ← → (뒤로·앞으로) · 알약 모양 탭(지금 탭만 어두운 바탕) · + (새 탭: 빠른 열기).
 */
import { noteTitle } from '../core/diary';
import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Boxes, BookOpen, CalendarDays, CheckCircle2, FileText, Hash, House, Layers, LayoutTemplate, Paperclip, Pin, Plus, Search, Trash2, Users, X , NotebookPen } from 'lucide-react';
import { db } from '../db/db';
import type { View } from '../ui/view';
import { canGoBack, canGoForward, type Tab, type TabsState } from './tabs';
import { keyLabel } from './platform';

export interface TabActions {
  activate(id: string): void;
  close(id: string): void;
  closeOthers(id: string): void;
  closeRight(id: string): void;
  back(): void;
  forward(): void;
  duplicate(id: string): void;
  togglePin(id: string): void;
  move(id: string, toIndex: number): void;
  newTab(): void;
  openInWindow(tab: Tab): void;
}

const VIEW_ICON: Record<View['type'], typeof FileText> = {
  all: FileText,
  diary: NotebookPen,
  notebook: BookOpen,
  stack: Layers,
  tag: Hash,
  trash: Trash2,
  shared: Users,
  search: Search,
  tasks: CheckCircle2,
  calendar: CalendarDays,
  home: House,
  templates: LayoutTemplate,
  files: Paperclip,
  space: Boxes,
  notebooks: BookOpen,
  tags: Hash,
};

/** 탭에 적을 이름: 노트를 열었으면 노트 제목, 아니면 화면 이름 */
export function useTabTitle(tab: Tab): string {
  return (
    useLiveQuery(async () => {
      if (tab.selected) {
        const n = await db.notes.get(tab.selected);
        if (n) return noteTitle(n);
      }
      const v = tab.view;
      switch (v.type) {
        case 'all': return '노트';
        case 'notebook': return (await db.notebooks.get(v.guid))?.name ?? '노트북';
        case 'stack': return v.name;
        case 'tag': return `#${(await db.tags.get(v.guid))?.name ?? '태그'}`;
        case 'trash': return '휴지통';
        case 'shared': return '나와 공유됨';
        case 'search': return `검색: ${v.query}`;
        case 'tasks': return '작업';
        case 'calendar': return '캘린더';
        case 'diary': return '일기';
        case 'home': return '홈';
        case 'templates': return '템플릿';
        case 'files': return '파일';
        case 'space': return '스페이스';
        case 'notebooks': return '노트북';
        case 'tags': return '태그';
      }
    }, [tab.selected, JSON.stringify(tab.view)]) ?? ''
  );
}

function TabItem({ tab, active, index, actions, onMenu, dragging, setDragging }: {
  tab: Tab;
  active: boolean;
  index: number;
  actions: TabActions;
  onMenu(tab: Tab, x: number, y: number): void;
  dragging: string | null;
  setDragging(id: string | null): void;
}) {
  const title = useTabTitle(tab);
  const Icon = tab.selected ? FileText : VIEW_ICON[tab.view.type];
  const [over, setOver] = useState(false);
  return (
    <div
      role="tab"
      aria-selected={active}
      title={title}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData('application/x-note-tab', tab.id); e.dataTransfer.effectAllowed = 'move'; setDragging(tab.id); }}
      onDragEnd={() => setDragging(null)}
      onDragOver={(e) => { if (dragging && dragging !== tab.id) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const id = e.dataTransfer.getData('application/x-note-tab'); if (id) actions.move(id, index); }}
      onMouseDown={(e) => { if (e.button === 0) actions.activate(tab.id); }}
      onAuxClick={(e) => { if (e.button === 1 && !tab.pinned) { e.preventDefault(); actions.close(tab.id); } }}
      onContextMenu={(e) => { e.preventDefault(); onMenu(tab, e.clientX, e.clientY); }}
      className={`group relative flex h-[33px] shrink-0 cursor-default select-none items-center gap-1.5 rounded-full px-3 text-[13px] ${
        tab.pinned ? 'w-10 justify-center' : 'w-[195px] min-w-[96px] shrink'
      } ${active ? 'bg-editor text-ink' : 'text-ink-2 hover:bg-surface/70 hover:text-ink'} ${over ? 'ring-1 ring-accent' : ''}`}
    >
      <Icon size={13} className="shrink-0" />
      {!tab.pinned && <span className="min-w-0 flex-1 truncate">{title}</span>}
      {!tab.pinned && (
        <button
          aria-label={`${title} 탭 닫기`}
          title={`탭 닫기 (${keyLabel('⌘W', 'Ctrl+W')})`}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => { e.stopPropagation(); actions.close(tab.id); }}
          className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full opacity-0 hover:bg-surface group-hover:opacity-70"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );
}

export function TabBar({ state, actions }: { state: TabsState; actions: TabActions }) {
  const [menu, setMenu] = useState<{ tab: Tab; x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => !menuRef.current?.contains(e.target as Node) && setMenu(null);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setMenu(null);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', esc); };
  }, [menu]);

  // Evernote 탭 우클릭: 탭 고정 / 탭 복제 | 탭 닫기 / 다른 탭 닫기 / 오른쪽 탭 닫기 (+ 노트 탭은 새 창에서 열기)
  const items = menu
    ? [
        { label: menu.tab.pinned ? '탭 고정 해제' : '탭 고정', onSelect: () => actions.togglePin(menu.tab.id) },
        { label: '탭 복제', onSelect: () => actions.duplicate(menu.tab.id) },
        ...(menu.tab.selected ? [{ label: '새 창에서 열기', onSelect: () => actions.openInWindow(menu.tab) }] : []),
        { label: '탭 닫기', sep: true, onSelect: () => actions.close(menu.tab.id) },
        { label: '다른 탭 닫기', onSelect: () => actions.closeOthers(menu.tab.id) },
        { label: '오른쪽 탭 닫기', disabled: state.tabs.findIndex((t) => t.id === menu.tab.id) === state.tabs.length - 1, onSelect: () => actions.closeRight(menu.tab.id) },
      ]
    : [];
  const navBtn = 'flex h-[33px] w-7 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-surface hover:text-ink disabled:pointer-events-none disabled:opacity-35';

  return (
    <div className="flex h-[45px] shrink-0 items-start px-2 pt-1">
      <button aria-label="뒤로" title={`뒤로 (${keyLabel('⌘[', 'Alt+←')})`} disabled={!canGoBack(state)} onClick={actions.back} className={navBtn}><ArrowLeft size={16} /></button>
      <button aria-label="앞으로" title={`앞으로 (${keyLabel('⌘]', 'Alt+→')})`} disabled={!canGoForward(state)} onClick={actions.forward} className={navBtn}><ArrowRight size={16} /></button>
    <div role="tablist" aria-label="탭" className="flex min-w-0 flex-1 items-center gap-1 sn-noscrollbar overflow-x-auto pl-2" onDoubleClick={(e) => e.target === e.currentTarget && actions.newTab()}>
      {state.tabs.map((t, i) => (
        <TabItem key={t.id} tab={t} index={i} active={t.id === state.active} actions={actions} onMenu={(tab, x, y) => setMenu({ tab, x, y })} dragging={dragging} setDragging={setDragging} />
      ))}
      <button
        aria-label="새 탭 추가"
        title={`새 탭 추가 (${keyLabel('⇧⌘T', 'Alt+Shift+T')})`}
        onClick={actions.newTab}
        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-surface hover:text-ink"
      >
        <Plus size={16} />
      </button>
    </div>
      {menu && (
        <div ref={menuRef} role="menu" style={{ left: menu.x, top: menu.y }} className="fixed z-40 min-w-[180px] rounded-xl border border-line bg-editor p-2 shadow-pop">
          {menu.tab.pinned && <div className="flex items-center gap-1 px-2.5 pb-1 text-[11px] text-ink-3"><Pin size={11} /> 고정된 탭</div>}
          {items.map((it, i) => (
            <div key={i}>
              {it.sep && <div className="my-1.5 border-t border-line" />}
              <button role="menuitem" disabled={'disabled' in it && it.disabled} onClick={() => { setMenu(null); it.onSelect(); }} className="block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] font-medium text-ink-menu hover:bg-surface disabled:opacity-40">
                {it.label}
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
