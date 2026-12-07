import { useEffect, useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { Sidebar, SidebarRail } from './ui/Sidebar';
import { NoteList, useVisibleNotes } from './ui/NoteList';
import { Empty, NoteEditor, type ShareHook } from './ui/Editor';
import { PublicNotePage, SharedPane } from './ui/SharedNotes';
import { ShareDialog } from './ui/ShareDialog';
import { db } from './db/db';
import { DialogProvider, useDialogs } from './ui/dialogs';
import { AuthScreen } from './ui/AuthScreen';
import type { Account } from './ui/Account';
import { claimLocalData, clearLocalData, pendingChanges, repo } from './db/repo';
import { fileApi, openLive, shareApi, syncServer } from './db/server';
import { SyncController } from './db/syncController';
import { authMessage, confirmEmail, resendConfirm, signOut, useAuth } from './db/auth';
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
  // 공유 링크(?share=…)는 로그인 여부와 상관없이 그 노트만 보여 준다
  const shareToken = new URLSearchParams(location.search).get('share');
  return (
    <DialogProvider>
      {shareToken ? <PublicPage token={shareToken} /> : <Gate />}
    </DialogProvider>
  );
}

function PublicPage({ token }: { token: string }) {
  const [theme] = useStored<Theme>('theme', window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return <PublicNotePage api={shareApi} token={token} />;
}

/** 메일 링크로 들어온 값(?reset=…, ?confirm=…)을 한 번 읽고 주소창에서 지운다 */
function takeParam(name: string): string | null {
  const url = new URL(location.href);
  const v = url.searchParams.get(name);
  if (v) {
    url.searchParams.delete(name);
    history.replaceState(null, '', url.pathname + url.search + url.hash);
  }
  return v;
}

/**
 * 로그인 관문. 서버가 없으면 예전처럼 이 브라우저에만 저장한다.
 * 설정이 있으면 로그인하거나 '로그인 없이 쓰기'를 고른다. 로그인 전에 쓴 노트는 처음 로그인한 계정으로 올라간다.
 */
function Gate() {
  const [theme, setTheme] = useStored<Theme>('theme', window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  const [guest, setGuest] = useStored('guest', false);
  const auth = useAuth();
  const { confirm, toast } = useDialogs();
  const userId = auth.session?.user.id ?? null;
  const [claimed, setClaimed] = useState<string | null>(null);
  const [resetToken, setResetToken] = useState(() => takeParam('reset'));

  // 확인 메일의 링크로 들어왔으면 확인 처리
  useEffect(() => {
    const t = takeParam('confirm');
    if (t) confirmEmail(t).then((email) => toast(`${email} 이메일을 확인했습니다.`), (e) => toast(authMessage(e)));
  }, [toast]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // 로컬 사본을 이 계정 것으로 맞춘 뒤에 앱을 연다
  useEffect(() => {
    if (!userId) return setClaimed(null);
    let live = true;
    claimLocalData(userId).then(() => live && setClaimed(userId));
    return () => { live = false; };
  }, [userId]);

  const controller = useMemo(() => (userId ? new SyncController(syncServer, db, fileApi, (onData, onState) => openLive('/api/sync/events', onData, onState)) : null), [userId]);
  useEffect(() => {
    if (!controller || claimed !== userId) return;
    controller.start();
    return () => controller.stop();
  }, [controller, claimed, userId]);

  const doSignOut = async () => {
    if (!controller) return;
    await controller.syncNow();
    const pending = await pendingChanges();
    if (pending > 0) {
      const ok = await confirm({
        title: '아직 올리지 못한 변경이 있습니다',
        body: `서버에 올라가지 않은 변경 ${pending}개가 있습니다. 지금 로그아웃하면 이 변경은 사라집니다. 인터넷 연결을 확인한 뒤 다시 시도하는 것을 권합니다.`,
        confirmText: '그래도 로그아웃',
        danger: true,
      });
      if (!ok) return;
    }
    controller.stop();
    try {
      await clearLocalData();
      await signOut();
      setGuest(false);
    } catch (e) {
      toast(authMessage(e));
    }
  };

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark');

  if (!auth.configured) return <Shell theme={theme} toggleTheme={toggleTheme} account={{ kind: 'local' }} />;
  if (auth.loading || (userId && claimed !== userId)) return <Splash />;
  if (resetToken) return <AuthScreen initial="newPassword" resetToken={resetToken} onDone={() => { setResetToken(null); toast('비밀번호를 바꿨습니다.'); }} />;
  if (!auth.session || !controller) {
    if (guest) return <Shell theme={theme} toggleTheme={toggleTheme} account={{ kind: 'guest', onSignIn: () => setGuest(false) }} />;
    return <AuthScreen onGuest={() => setGuest(true)} onNotice={toast} />;
  }
  const { user } = auth.session;
  const onResendConfirm = () =>
    resendConfirm().then(() => toast(`${user.email}로 확인 메일을 다시 보냈습니다.`), (e) => toast(authMessage(e)));
  return (
    <Shell
      theme={theme}
      toggleTheme={toggleTheme}
      account={{ kind: 'user', userId: user.id, email: user.email, emailConfirmed: user.emailConfirmed, controller, onSignOut: doSignOut, onResendConfirm }}
    />
  );
}

function Splash() {
  return (
    <div className="flex h-full items-center justify-center bg-app text-ink-2">
      <Loader2 size={20} className="animate-spin" />
    </div>
  );
}

function Shell({ theme, toggleTheme, account }: { theme: Theme; toggleTheme(): void; account: Account }) {
  const [view, setViewRaw] = useState<View>({ type: 'all' });
  const [selected, setSelected] = useState<string | null>(null);
  const [sort, setSort] = useStored<SortKey>('sort', 'updated');
  const [mode, setMode] = useStored<ListMode>('mode', 'snippets');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useStored('collapsed', false);
  const searchRef = useRef<HTMLInputElement>(null);
  const { notes } = useVisibleNotes(view, sort);
  const { toast } = useDialogs();

  // 공유: 내가 공유 중인 노트 목록과 공유 창
  const user = account.kind === 'user' ? account : null;
  const [sharedGuids, setSharedGuids] = useState<Set<string>>(new Set());
  const [shareFor, setShareFor] = useState<{ guid: string; title: string } | null>(null);
  const refreshShared = () => shareApi.myShared().then((g) => setSharedGuids(new Set(g)), () => undefined);
  const [sharedNbs, setSharedNbs] = useState<Set<string>>(new Set());
  const [shareNbFor, setShareNbFor] = useState<{ guid: string; name: string } | null>(null);
  const refreshSharedNbs = () => shareApi.mySharedNotebooks().then((g) => setSharedNbs(new Set(g)), () => undefined);
  useEffect(() => {
    if (user) { void refreshShared(); void refreshSharedNbs(); }
  }, [user?.userId]);
  const notebookShare = user
    ? {
        isShared: (g: string) => sharedNbs.has(g),
        open: async (nb: { guid: string; name: string }) => {
          await user.controller.syncNow();
          const row = await db.notebooks.get(nb.guid);
          if (!row || row.usn === 0) return toast('서버에 올리지 못해 공유할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도하세요.');
          setShareNbFor({ guid: nb.guid, name: row.name });
        },
      }
    : undefined;
  const share: ShareHook | undefined = user
    ? {
        isShared: (g) => sharedGuids.has(g),
        open: async (guid) => {
          // 서버에 있는 노트만 공유할 수 있으므로 먼저 올린다
          await user.controller.syncNow();
          const n = await db.notes.get(guid);
          if (!n || n.usn === 0) return toast('서버에 올리지 못해 공유할 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도하세요.');
          setShareFor({ guid, title: n.title });
        },
      }
    : undefined;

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
    if (!selected && notes[0] && view.type !== 'shared') setSelected(notes[0].guid);
  }, [notes, selected, view.type]);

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
        <Sidebar ref={searchRef} view={view} setView={setView} onNewNote={newNote} theme={theme} toggleTheme={toggleTheme} account={account} query={query} setQuery={setQuery} onCollapse={() => setCollapsed(true)} notebookShare={notebookShare} />
      )}
      <main className="my-2 mr-2 flex min-w-0 flex-1 overflow-hidden rounded-lg bg-panel shadow-pop">
        {view.type === 'shared' && user ? (
          <SharedPane api={shareApi} myEmail={user.email} emailConfirmed={user.emailConfirmed} />
        ) : (
          <>
            <NoteList view={view} selected={selected} onSelect={setSelected} sort={sort} setSort={setSort} mode={mode} setMode={setMode} onNewNote={newNote} />
            <div className="flex min-w-0 flex-1 bg-editor">
              {selected ? <NoteEditor guid={selected} focusTitle={selected === freshGuid} onClosed={() => setSelected(null)} share={share} /> : <Empty onNewNote={newNote} />}
            </div>
          </>
        )}
      </main>
      {shareFor && user && (
        <ShareDialog api={shareApi} owner={user.userId} guid={shareFor.guid} title={shareFor.title} onClose={() => { setShareFor(null); void refreshShared(); }} />
      )}
      {shareNbFor && user && (
        <ShareDialog kind="notebook" api={shareApi} owner={user.userId} guid={shareNbFor.guid} title={shareNbFor.name} onClose={() => { setShareNbFor(null); void refreshSharedNbs(); }} />
      )}
    </div>
  );
}
