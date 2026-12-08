import { useEffect, useRef, useState } from 'react';
import { Sidebar, SidebarRail } from './ui/Sidebar';
import { NoteList, useVisibleNotes } from './ui/NoteList';
import { Empty, NoteEditor } from './ui/Editor';
import { DialogProvider } from './ui/dialogs';
import { repo } from './db/repo';
import type { ListMode, SortKey, View } from './ui/view';

type Theme = 'dark' | 'light';
const load = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(`sn.${k}`);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
};
const useStored = <T,>(k: string, d: T) => {
  const [v, setV] = useState<T>(() => load(k, d));
  useEffect(() => localStorage.setItem(`sn.${k}`, JSON.stringify(v)), [k, v]);
  return [v, setV] as const;
};

export default function App() {
  return (
    <DialogProvider>
      <Shell />
    </DialogProvider>
  );
}

function Shell() {
  const [theme, setTheme] = useStored<Theme>('theme', window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const [view, setViewRaw] = useState<View>({ type: 'all' });
  const [selected, setSelected] = useState<string | null>(null);
  const [sort, setSort] = useStored<SortKey>('sort', 'updated');
  const [mode, setMode] = useStored<ListMode>('mode', 'snippets');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useStored('collapsed', false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { notes } = useVisibleNotes(view, sort);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    repo.ensureDefaultNotebook();
  }, []);

  const [freshGuid, setFreshGuid] = useState<string | null>(null);
  // 새 노트의 제목 자동 포커스는 처음 열 때 한 번만 (다시 열릴 때 검색창 포커스를 뺏지 않게)
  useEffect(() => {
    if (freshGuid && selected !== freshGuid) setFreshGuid(null);
  }, [selected, freshGuid]);

  // 아무것도 고르지 않았으면 목록의 첫 노트를 연다
  useEffect(() => {
    if (!selected && notes[0]) setSelected(notes[0].guid);
  }, [notes, selected]);

  // 입력하면서 바로 검색 (250ms 지연), 지우면 원래 목록으로
  useEffect(() => {
    const q = query.trim();
    const t = setTimeout(() => {
      if (q) {
        if (view.type !== 'search' || view.query !== q) {
          setViewRaw({ type: 'search', query: q });
          setSelected(null);
        }
      } else if (view.type === 'search' && !view.savedGuid) {
        setViewRaw({ type: 'all' });
        setSelected(null);
      }
    }, 250);
    return () => clearTimeout(t);
  }, [query]);

  const setView = (v: View) => {
    setViewRaw(v);
    if (v.type !== 'search') setQuery('');
    setSelected(null);
  };

  const newNote = async () => {
    const nbGuid = view.type === 'notebook' ? view.guid : undefined;
    const n = await repo.createNote(nbGuid);
    if (view.type !== 'notebook' && view.type !== 'all') setViewRaw({ type: 'all' });
    setFreshGuid(n.guid);
    setSelected(n.guid);
  };

  // 단축키: ⌘K / Ctrl+K 검색, ⌥⌘S 사이드바, Alt+N 새 노트
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.code === 'KeyK') {
        e.preventDefault();
        if (searchRef.current) searchRef.current.focus();
        else { setCollapsed(false); setTimeout(() => searchRef.current?.focus()); }
      } else if ((e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyS') {
        e.preventDefault();
        setCollapsed((c) => !c);
      } else if (e.altKey && e.code === 'KeyN') {
        e.preventDefault();
        newNote();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  return (
    <div className="flex h-full bg-app">
      {collapsed ? (
        <SidebarRail onExpand={() => setCollapsed(false)} onNewNote={newNote} onSearch={() => { setCollapsed(false); setTimeout(() => searchRef.current?.focus()); }} />
      ) : (
        <Sidebar ref={searchRef} view={view} setView={setView} onNewNote={newNote} theme={theme} toggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} query={query} setQuery={setQuery} onCollapse={() => setCollapsed(true)} />
      )}
      <main className="my-2 mr-2 flex min-w-0 flex-1 overflow-hidden rounded-lg bg-panel shadow-pop">
        <NoteList view={view} selected={selected} onSelect={setSelected} sort={sort} setSort={setSort} mode={mode} setMode={setMode} onNewNote={newNote} />
        <div className="flex min-w-0 flex-1 bg-editor">
          {selected ? <NoteEditor guid={selected} focusTitle={selected === freshGuid} onClosed={() => setSelected(null)} /> : <Empty onNewNote={newNote} />}
        </div>
      </main>
    </div>
  );
}
