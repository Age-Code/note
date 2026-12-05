import { useEffect, useRef, useState } from 'react';
import { Sidebar } from './ui/Sidebar';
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
  const searchRef = useRef<HTMLInputElement>(null);
  const { notes } = useVisibleNotes(view, sort);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    repo.ensureDefaultNotebook();
  }, []);

  const [freshGuid, setFreshGuid] = useState<string | null>(null);

  // 아무것도 고르지 않았으면 목록의 첫 노트를 연다
  useEffect(() => {
    if (!selected && notes[0]) setSelected(notes[0].guid);
  }, [notes, selected]);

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

  // 단축키: ⌘K / Ctrl+K 검색(에디터 밖), Alt+N 새 노트
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const inEditor = (e.target as HTMLElement)?.closest?.('.ProseMirror');
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && !inEditor) {
        e.preventDefault();
        searchRef.current?.focus();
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
      <Sidebar ref={searchRef} view={view} setView={setView} onNewNote={newNote} theme={theme} toggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')} query={query} setQuery={setQuery} />
      <main className="my-2 mr-2 flex min-w-0 flex-1 overflow-hidden rounded-lg bg-panel shadow-pop">
        <NoteList view={view} selected={selected} onSelect={setSelected} sort={sort} setSort={setSort} mode={mode} setMode={setMode} />
        <div className="flex min-w-0 flex-1 bg-editor">
          {selected ? <NoteEditor guid={selected} focusTitle={selected === freshGuid} onClosed={() => setSelected(null)} /> : <Empty />}
        </div>
      </main>
    </div>
  );
}
