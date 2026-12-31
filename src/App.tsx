import { useLiveQuery } from 'dexie-react-hooks';
import { lazy, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, Loader2, Menu as MenuIcon, Plus, Sparkles } from 'lucide-react';
import { useAi } from './ui/ai/AiContext';
import { Sidebar, SidebarRail, importEnexFiles } from './ui/Sidebar';
import { NoteList, useVisibleNotes } from './ui/NoteList';
import { useMultiSelect } from './ui/multiSelect';
import { useNoteLayout } from './ui/noteLayout';
import { NotebooksPane, TagsPane } from './ui/OrgPanes';
import { Empty, NoteEditor, type ShareHook } from './ui/Editor';
import { db } from './db/db';
import Dexie from 'dexie';
import { startFolderSync } from './desktop/folderSync';
import { folderSyncDeps, folderSyncMessage } from './desktop/FolderSyncPane';
import { DEFAULT_DB, activateAccount, addingAccount, beginAddAccount, cancelAddAccount, forgetAccount, listAccounts, otherAccounts, rememberAccount, settleLogin, type SavedAccount } from './db/accounts';
import { LoadBoundary } from './ui/LoadBoundary';
import { DialogProvider, useDialogs, useSafe } from './ui/dialogs';
import { AuthScreen } from './ui/AuthScreen';
import type { Account } from './ui/Account';
import { claimLocalData, clearLocalData, pendingChanges, repo } from './db/repo';
import { assignApi, fileApi, mentionApi, openLive, sendNoteApi, shareApi, spacesApi, syncServer } from './db/server';
import { completionPatch } from './core/tasks';
import type { Task } from './core/types';
import type { SpaceSummary } from './core/spaces';
import { SyncController } from './db/syncController';
import { authMessage, confirmEmail, finishGoogleWeb, mailAvailable, resendConfirm, signOut, useAuth } from './db/auth';
import { GOOGLE_ERROR_PARAM } from './core/googleLogin';
import type { ListMode, SortKey, View } from './ui/view';
import { isDesktop, isMac, windowKind } from './desktop/platform';
import { applyZoom, minimizeWindow, onDesktopEvent, onMenuCommand, onOpenNoteLink, openExternal, openNoteWindow, setGlobalShortcuts, setMenuBarVisible, setMenuState, setWindowTheme, setWindowTitle, toggleFullscreen, zoom, type MenuState } from './desktop/bridge';
import { OPEN_NOTE_EVENT } from './desktop/links';
import { isNoteCommand, menuCommandFor, runOnce, sendNoteCommand } from './desktop/menu';
import { useOrgMenus } from './ui/orgMenus';
import { NoteWindow, QuickNoteWindow } from './desktop/Windows';
import { AppLockGate, lockNow } from './ui/AppLock';
import { saveSettings, useAppSettings, type SettingsTab } from './ui/settingsStore';
import { comboFromEvent, effectiveShortcuts, type ShortcutId } from './core/shortcuts';
import { LATEST_RELEASE } from './core/whatsNew';
import { PlannerProvider, usePlanner, type PlannerCtx } from './ui/planner/Planner';
import { AiProvider } from './ui/ai/AiContext';
import { useAlerts } from './ui/planner/alerts';
import { HomePane } from './ui/home/HomePane';
import { setNoteIntent } from './ui/noteIntent';
import { setNoteFind } from './ui/noteFind';
import { TwoFactorPrompt } from './ui/TwoFactor';
import { TemplatePicker } from './ui/templates/TemplatePicker';
import { PREF_GUIDS, dailySettings, dayStart } from './core/templates';
import type { Alert } from './core/tasks';
import { DesktopSettings, ServerSetup, globalShortcutsOn, menuBarHidden, newTabStart, serverChosen } from './desktop/Settings';
import { desktopServer } from './db/server';
import { scratchToDoc } from './core/home';
import { TabBar, useTabTitle, type TabActions } from './desktop/TabBar';
import {
  activate as activateTab, activeTab, closeOthers as closeOtherTabs, closeTab, cycle as cycleTabs, duplicate as duplicateTab,
  canGoBack, canGoForward, closeRight, goHistory, initialTabs, type StartView, move as moveTab, nth as nthTab, openTab, parseTabs, togglePin, updateActive, type TabsState,
} from './desktop/tabs';

// 열 때만 쓰는 화면·창은 따로 받아 온다 (첫 화면 묶음을 줄여 라즈베리파이·휴대폰 망에서 빨리 뜨게)
const MultiNotesPane = lazy(() => import('./ui/MultiNotesPane').then((m) => ({ default: m.MultiNotesPane })));
const SearchDialog = lazy(() => import('./ui/SearchDialog').then((m) => ({ default: m.SearchDialog })));
const SharedPane = lazy(() => import('./ui/SharedNotes').then((m) => ({ default: m.SharedPane })));
const PublicNotePage = lazy(() => import('./ui/SharedNotes').then((m) => ({ default: m.PublicNotePage })));
const ShareDialog = lazy(() => import('./ui/ShareDialog').then((m) => ({ default: m.ShareDialog })));
const SendMailDialog = lazy(() => import('./ui/SendMailDialog').then((m) => ({ default: m.SendMailDialog })));
const SpacePane = lazy(() => import('./ui/SpacePane').then((m) => ({ default: m.SpacePane })));
const ShortcutsPanel = lazy(() => import('./ui/ShortcutsPanel').then((m) => ({ default: m.ShortcutsPanel })));
const AssistantPanel = lazy(() => import('./ui/ai/AssistantPanel').then((m) => ({ default: m.AssistantPanel })));
const TasksPane = lazy(() => import('./ui/planner/TasksPane').then((m) => ({ default: m.TasksPane })));
const CalendarPane = lazy(() => import('./ui/planner/CalendarPane').then((m) => ({ default: m.CalendarPane })));
const DiaryPublicPage = lazy(() => import('./ui/diary/DiaryPublic').then((m) => ({ default: m.DiaryPublicPage })));
const DiaryPane = lazy(() => import('./ui/diary/DiaryPane').then((m) => ({ default: m.DiaryPane })));
const TemplatesPane = lazy(() => import('./ui/templates/TemplatesPane').then((m) => ({ default: m.TemplatesPane })));
const FilesPane = lazy(() => import('./ui/FilesPane').then((m) => ({ default: m.FilesPane })));
const QuickSwitch = lazy(() => import('./desktop/QuickSwitch').then((m) => ({ default: m.QuickSwitch })));
const SettingsDialog = lazy(() => import('./ui/Settings').then((m) => ({ default: m.SettingsDialog })));
/** 따로 받는 화면을 받아 오는 동안 */
const PaneLoading = () => <div className="flex flex-1 items-center justify-center text-ink-3" role="status" aria-label="불러오는 중"><Loader2 size={18} className="animate-spin" /></div>;

type Theme = 'dark' | 'light';
/** 노트 목록·에디터 대신 자기 화면을 그리는 보기 */
/** 목록 칸은 바탕 위, 오른쪽 내용만 둥근 판 */
const SPLIT = new Set<View['type']>(['files', 'templates', 'diary']);
const NOTELESS = new Set<View['type']>(['shared', 'tasks', 'calendar', 'diary', 'home', 'templates', 'files', 'space', 'notebooks', 'tags']);
const load = <T,>(k: string, d: T): T => {
  try {
    const v = localStorage.getItem(`sn.${k}`);
    return v ? (JSON.parse(v) as T) : d;
  } catch {
    return d;
  }
};
/** 처음 설치한 기기(테마를 한 번도 고른 적 없음)면 Evernote처럼 '시스템 설정 사용'으로 시작 */
const FIRST_RUN_THEME = (() => { try { return localStorage.getItem('sn.theme') === null; } catch { return false; } })();
const useStored = <T,>(k: string, d: T) => {
  const [v, setV] = useState<T>(() => load(k, d));
  useEffect(() => localStorage.setItem(`sn.${k}`, JSON.stringify(v)), [k, v]);
  return [v, setV] as const;
};

export default function App() {
  // 공유 링크(?share=…)는 로그인 여부와 상관없이 그 노트만 보여 준다
  const shareToken = new URLSearchParams(location.search).get('share');
  // 일기 공유 링크(?diary=…): 고른 일기들만 읽기 전용으로
  const diaryToken = new URLSearchParams(location.search).get('diary');
  // 데스크톱 앱의 보조 창(빠른 메모·별도 노트 창)
  const win = windowKind();
  if (isDesktop && win.kind !== 'main')
    return (
      <DialogProvider>
        <Themed>{win.kind === 'quick' ? <QuickNoteWindow /> : <AppLockGate><NoteWindow guid={win.guid} /></AppLockGate>}</Themed>
      </DialogProvider>
    );
  return (
    <DialogProvider>
      {diaryToken ? <PublicPage token={diaryToken} diary /> : shareToken ? <PublicPage token={shareToken} /> : <AppLockGate><Gate /></AppLockGate>}
      <TwoFactorPrompt />
    </DialogProvider>
  );
}

/** 보조 창: 메인 창에서 고른 테마를 따른다 (다른 창에서 바꾸면 바로 따라감) */
function Themed({ children }: { children: ReactNode }) {
  useEffect(() => {
    const apply = () => { document.documentElement.dataset.theme = load<Theme>('theme', 'dark'); };
    apply();
    window.addEventListener('storage', apply);
    return () => window.removeEventListener('storage', apply);
  }, []);
  return <>{children}</>;
}

function PublicPage({ token, diary }: { token: string; diary?: boolean }) {
  const [theme] = useStored<Theme>('theme', window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  return <LoadBoundary fallback={<PaneLoading />}>{diary ? <DiaryPublicPage token={token} /> : <PublicNotePage api={shareApi} token={token} />}</LoadBoundary>;
}

/** 웹 클리퍼가 연 주소의 노트(?note=guid). 모듈을 읽을 때 한 번만 꺼낸다 */
const NOTE_PARAM = typeof location !== 'undefined' ? takeParam('note') : null;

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

  // Google 로그인에서 돌아왔으면 세션을 받는다 (실패했으면 서버가 준 이유를 보여 준다)
  useEffect(() => {
    const err = takeParam(GOOGLE_ERROR_PARAM);
    if (err) toast(err);
    if (takeParam('google') === 'done') finishGoogleWeb().catch((e) => toast(authMessage(e)));
  }, [toast]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // 로컬 사본을 이 계정 것으로 맞춘 뒤에 앱을 연다
  useEffect(() => {
    if (!userId) return setClaimed(null);
    let live = true;
    // 여러 계정: 이미 더해 둔 계정으로 다시 로그인했으면 그 계정 사본으로 옮긴다
    const cur = auth.session;
    const settled = cur ? settleLogin(cur) : { reload: false, dropDb: null };
    if (settled.reload) {
      const drop = settled.dropDb;
      db.close();
      void (drop && drop !== DEFAULT_DB ? Dexie.delete(drop) : Promise.resolve()).finally(() => location.reload());
      return;
    }
    claimLocalData(userId).then(() => live && setClaimed(userId));
    return () => { live = false; };
  }, [userId]);
  // 데스크톱 폴더 동기화: 메인 창에서만, 계정 사본이 준비된 뒤
  const folderReady = isDesktop && windowKind().kind === 'main' && !auth.loading && (auth.configured ? !!userId && claimed === userId : true);
  useEffect(() => {
    if (!folderReady) return;
    return startFolderSync(folderSyncDeps(), (r) => { const m = folderSyncMessage(r); if (m) toast(m); });
  }, [folderReady, toast]);

  // 계정 목록의 세션(토큰·이메일 확인)을 새로 고친다
  useEffect(() => {
    if (auth.session && listAccounts().length) rememberAccount(auth.session);
  }, [auth.session]);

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
      const me = auth.session?.user.id;
      await signOut();
      setGuest(false);
      // 여러 계정: 이 계정 사본을 버리고 남은 계정으로 바꾼다
      const multi = listAccounts().length > 0;
      const next = me ? forgetAccount(me) : null;
      if (multi && db.name !== DEFAULT_DB) {
        db.close();
        await Dexie.delete(db.name).catch(() => undefined);
      }
      if (next) {
        activateAccount(next);
        location.reload();
      } else if (db.name !== DEFAULT_DB) location.reload();
    } catch (e) {
      toast(authMessage(e));
    }
  };

  /** 계정 전환: 올릴 변경은 이 계정 사본에 남아 다음에 돌아오면 올라간다 */
  const switchTo = async (a: SavedAccount) => {
    if (auth.session) rememberAccount(auth.session);
    await Promise.race([controller?.syncNow(), new Promise((r) => setTimeout(r, 1500))]).catch(() => undefined);
    controller?.stop();
    activateAccount(a);
    location.reload();
  };
  const addAccount = async () => {
    if (!auth.session) return;
    await Promise.race([controller?.syncNow(), new Promise((r) => setTimeout(r, 1500))]).catch(() => undefined);
    controller?.stop();
    beginAddAccount(auth.session);
    location.reload();
  };

  const toggleTheme = () => setTheme(theme === 'dark' ? 'light' : 'dark');

  if (isDesktop && !serverChosen()) return <ServerSetup />;
  if (!auth.configured) return <Shell theme={theme} toggleTheme={toggleTheme} account={{ kind: 'local' }} />;
  if (auth.loading || (userId && claimed !== userId)) return <Splash />;
  if (resetToken) return <AuthScreen initial="newPassword" resetToken={resetToken} onDone={() => { setResetToken(null); toast('비밀번호를 바꿨습니다.'); }} />;
  if (!auth.session || !controller) {
    const adding = addingAccount();
    if (guest && !adding) return <Shell theme={theme} toggleTheme={toggleTheme} account={{ kind: 'guest', onSignIn: () => setGuest(false) }} />;
    return (
      <AuthScreen
        onGuest={adding ? undefined : () => setGuest(true)}
        onNotice={toast}
        title={adding ? '계정 추가' : undefined}
        footer={
          <>
            {isDesktop && <DesktopServerLine />}
            {adding && <CancelAddLine />}
          </>
        }
      />
    );
  }
  const { user } = auth.session;
  const onResendConfirm = () =>
    resendConfirm().then(() => toast(`${user.email}로 확인 메일을 다시 보냈습니다.`), (e) => toast(authMessage(e)));
  return (
    <Shell
      theme={theme}
      toggleTheme={toggleTheme}
      account={{ kind: 'user', userId: user.id, email: user.email, emailConfirmed: user.emailConfirmed, controller, onSignOut: doSignOut, onResendConfirm, others: otherAccounts(user.id), onSwitch: (a) => void switchTo(a), onAddAccount: () => void addAccount() }}
    />
  );
}

/** 계정 추가 중인 로그인 화면 아래: 그만두고 원래 계정으로 */
function CancelAddLine() {
  const prev = listAccounts().find((a) => a.userId === localStorage.getItem('note.adding'));
  if (!prev) return null;
  return (
    <p className="mt-3 text-[12px] text-ink-3">
      <button onClick={() => { const d = db.name; if (cancelAddAccount()) { db.close(); void Dexie.delete(d).finally(() => location.reload()); } }} className="text-link hover:underline">
        취소하고 {prev.email}(으)로 돌아가기
      </button>
    </p>
  );
}

/** 데스크톱 로그인 화면 아래: 지금 서버와 바꾸기 */
function DesktopServerLine() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <p className="mt-3 text-[12px] text-ink-3">
        서버 {desktopServer()} ·{' '}
        <button onClick={() => setOpen(true)} className="text-link hover:underline">바꾸기</button>
      </p>
      {open && <DesktopSettings onClose={() => setOpen(false)} />}
    </>
  );
}

function Splash() {
  return (
    <div className="flex h-full items-center justify-center bg-app text-ink-2">
      <Loader2 size={20} className="animate-spin" />
    </div>
  );
}

function Shell({ theme, toggleTheme: flipTheme, account }: { theme: Theme; toggleTheme(): void; account: Account }) {
  // '시스템 설정 따르기': 켜 두면 OS 밝기가 바뀔 때 테마를 따라 바꾼다. 직접 고르면 꺼진다
  const [followSystem, setFollowSystem] = useStored('themeSystem', FIRST_RUN_THEME);
  const [sysLight, setSysLight] = useState(() => !!window.matchMedia?.('(prefers-color-scheme: light)').matches);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: light)');
    if (!mq) return;
    const on = () => setSysLight(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  useEffect(() => {
    if (followSystem && (sysLight ? 'light' : 'dark') !== theme) flipTheme();
  }, [followSystem, sysLight, theme]); // eslint-disable-line react-hooks/exhaustive-deps
  const toggleTheme = () => { setFollowSystem(false); flipTheme(); };
  // 탭: 데스크톱은 여러 개(탭 바, 다시 열면 복원), 웹은 늘 하나라서 예전과 같다
  const [tabs, setTabs] = useState<TabsState>(() => (isDesktop ? parseTabs(load('tabs', null)) : initialTabs(load<StartView>('startView', 'home'), load('lastView', null))));
  useEffect(() => { if (isDesktop) localStorage.setItem('sn.tabs', JSON.stringify(tabs)); }, [tabs]);
  const { view, selected } = activeTab(tabs);
  const multi = useMultiSelect();
  // '마지막으로 본 화면'에서 시작할 때 쓰도록 지금 화면을 적어 둔다
  useEffect(() => { try { localStorage.setItem('sn.lastView', JSON.stringify(view)); } catch { /* 저장 못 해도 괜찮다 */ } }, [view]);
  const setViewRaw = (v: View) => setTabs((s) => updateActive(s, { view: v }));
  const setSelected = (g: string | null) => setTabs((s) => updateActive(s, { selected: g }));
  /** 노트 목록에서 고르기: 검색 결과면 본문의 찾은 곳으로 간다 */
  const pickNote = (g: string | null) => {
    setSelected(g);
    if (g && view.type === 'search') setNoteFind(g, view.query);
  };
  const [sort, setSort] = useStored<SortKey>('sort', 'updated');
  const [mode, setMode] = useStored<ListMode>('mode', 'snippets');
  const [query, setQuery] = useState('');
  const [collapsed, setCollapsed] = useStored('collapsed', false);
  const lay = useNoteLayout();
  const searchRef = useRef<HTMLInputElement>(null);
  const { notes } = useVisibleNotes(view, sort);
  const { toast, promptForm: askForm } = useDialogs();
  const safeRun = useSafe();
  const [prefsOpen, setPrefsOpen] = useState<null | SettingsTab>(null);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const appSettings = useAppSettings();
  // 휴대폰 웹·좁은 창: 사이드바는 서랍으로, 노트 목록과 편집기는 한 번에 하나만
  // 데스크톱 창은 휴대폰 화면으로 바뀌지 않는다 (Evernote처럼 좁아지면 사이드바만 아이콘 레일로)
  const narrow = useNarrow() && !isDesktop;
  // Evernote: 창 폭 1000 이하에서는 사이드바가 저절로 아이콘 줄(72)로 접힌다. 펼치기를 누르면 그 창 크기 동안만 펼침
  // 좁은 창(1000px 미만): 웹은 그동안만 레일로 접고(넓히면 다시 펼침), 데스크톱은 접힌 채로 둔다(아래 effect)
  const smallWin = useMedia('(max-width: 999px)');
  const autoRail = smallWin && !narrow && !isDesktop;
  const [railOpen, setRailOpen] = useState(false);
  useEffect(() => { if (!autoRail) setRailOpen(false); }, [autoRail]);
  const [drawer, setDrawer] = useState(false);
  useEffect(() => { if (!narrow) setDrawer(false); }, [narrow]);

  // 데스크톱: 전역 단축키 등록 (다른 앱이 쓰는 것은 알림)
  useEffect(() => {
    if (!isDesktop || !globalShortcutsOn()) return;
    setGlobalShortcuts(true).then(
      (taken) => taken.length && toast(`다른 앱이 이미 쓰고 있어 전역 단축키를 등록하지 못했습니다: ${taken.join(', ')}`),
      () => undefined,
    );
  }, [toast]);

  // 공유: 내가 공유 중인 노트 목록과 공유 창
  const user = account.kind === 'user' ? account : null;
  /** 노트 목록 + 편집기를 보여 주는 보기 */
  const notesView = !NOTELESS.has(view.type) || ((view.type === 'shared' || view.type === 'space') && !user);
  const [sharedGuids, setSharedGuids] = useState<Set<string>>(new Set());
  const [shareFor, setShareFor] = useState<{ guid: string; title: string } | null>(null);
  const [mailFor, setMailFor] = useState<{ guid: string; title: string } | null>(null);
  const [mailOk, setMailOk] = useState(false);
  useEffect(() => {
    if (!user) return setMailOk(false);
    let live = true;
    void mailAvailable().then((ok) => live && setMailOk(ok));
    return () => { live = false; };
  }, [user?.userId]);
  const refreshShared = () => shareApi.myShared().then((g) => setSharedGuids(new Set(g)), () => undefined);
  const [sharedNbs, setSharedNbs] = useState<Set<string>>(new Set());
  const [shareNbFor, setShareNbFor] = useState<{ guid: string; name: string } | null>(null);
  const refreshSharedNbs = () => shareApi.mySharedNotebooks().then((g) => setSharedNbs(new Set(g)), () => undefined);
  useEffect(() => {
    if (user) { void refreshShared(); void refreshSharedNbs(); }
  }, [user?.userId]);
  // 스페이스 목록 (사이드바)
  const [spaces, setSpaces] = useState<SpaceSummary[]>([]);
  const refreshSpaces = () => spacesApi.list().then(setSpaces, () => undefined);
  /** 작업 › 스페이스 탭: 스페이스마다 든 내 노트북 */
  const loadTaskSpaces = useCallback(async () => {
    const list = await spacesApi.list();
    const details = await Promise.all(list.map((s) => spacesApi.get(s.id).catch(() => null)));
    return details.filter((d) => !!d).map((d) => ({ name: d!.name, notebookGuids: d!.notebooks.filter((n) => n.mine).map((n) => n.guid) }));
  }, []);
  useEffect(() => {
    if (user) void refreshSpaces();
    else setSpaces([]);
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
        mail: mailOk
          ? async (guid) => {
              await user.controller.syncNow();
              const n = await db.notes.get(guid);
              if (!n || n.usn === 0) return toast('서버에 올리지 못해 보낼 수 없습니다. 인터넷 연결을 확인한 뒤 다시 시도하세요.');
              setMailFor({ guid, title: n.title });
            }
          : undefined,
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

  // 데일리 노트 자동 생성: 로그인했으면 이번 실행의 첫 동기화가 끝난 뒤(다른 기기에서 만든 오늘 노트를 먼저 받도록),
  // 아니면 바로. 앱을 켜 둔 채 날이 바뀌면 다음 동기화 때 그날 것을 만든다.
  const autoDaily = useRef(0);
  useEffect(() => {
    const run = async () => {
      const day = dayStart(Date.now());
      if (autoDaily.current === day) return;
      if (!dailySettings(await db.prefs.get(PREF_GUIDS.daily)).autoCreate) return;
      autoDaily.current = day;
      await repo.openDailyNote().catch(() => { autoDaily.current = 0; });
    };
    if (user) return user.controller.subscribe((s) => { if (s.lastSync && s.phase === 'idle') void run(); });
    void run();
  }, [user?.userId]);

  const [freshGuid, setFreshGuid] = useState<string | null>(null);
  // 새 노트의 제목 자동 포커스는 처음 열 때 한 번만 (다시 열릴 때 검색창 포커스를 뺏지 않게)
  useEffect(() => {
    if (freshGuid && selected !== freshGuid) setFreshGuid(null);
  }, [selected, freshGuid]);

  // 아무것도 고르지 않았으면 목록의 첫 노트를 연다
  // (데스크톱에서 + 로 연 빈 탭은 검색부터 하도록 비워 둔다. 좁은 화면은 목록과 편집기를 한 번에 하나만 보이므로 목록부터 —
  //  여기서 노트를 열면 '목록'을 눌러도 곧바로 노트가 다시 열려 목록을 볼 수 없다)
  const blankTab = useRef<string | null>(null);
  useEffect(() => {
    if (!narrow && !selected && notes[0] && !NOTELESS.has(view.type) && blankTab.current !== tabs.active) pickNote(notes[0].guid);
  }, [narrow, notes, selected, view.type, tabs.active]);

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
  // 메뉴 막대 '새 노트북·새 태그' (사이드바와 같은 창)
  const org = useOrgMenus({ view, setView, notebookShare });
  // 단축키 패널 (도움말 › 단축키, ⌘/ · Ctrl+/)
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const toggleShortcuts = () => {
    if (narrow) return setPrefsOpen('keys');
    setShortcutsOpen((o) => !o);
    setAssistantOpen(false);
  };

  const newNote = async () => {
    const nbGuid = view.type === 'notebook' ? view.guid : undefined;
    const n = await repo.createNote(nbGuid);
    if (view.type !== 'notebook' && view.type !== 'all') setViewRaw({ type: 'all' });
    setFreshGuid(n.guid);
    setSelected(n.guid);
    return n;
  };

  // 템플릿: 고르기 창(새 노트 / 빈 노트에 채우기)
  const [picker, setPicker] = useState(false);
  const newFromTemplate = async (id: string) => {
    const nbGuid = view.type === 'notebook' ? view.guid : undefined;
    const n = await safeRun(() => repo.createNoteFromTemplate(id, nbGuid));
    if (!n) return;
    setTabs((s) => updateActive(s, { view: view.type === 'notebook' ? view : { type: 'all' }, selected: n.guid }));
    setQuery('');
  };
  const openDaily = async () => {
    const r = await safeRun(() => repo.openDailyNote());
    if (!r) return;
    openNote(r.note.guid);
    if (r.created) toast('오늘 노트를 만들었습니다.');
  };

  // 검색: Evernote처럼 가운데 큰 검색 창 (⌘K / Ctrl+K, 사이드바 검색 칸)
  const [searchOpen, setSearchOpen] = useState(false);
  const [askText, setAskText] = useState<string | undefined>(undefined);
  useEffect(() => {
    const on = (e: Event) => { const t = (e as CustomEvent<string>).detail; setAskText(t || undefined); setAssistantOpen(true); };
    window.addEventListener('sn:ask', on);
    return () => window.removeEventListener('sn:ask', on);
  }, []);
  const focusSearch = () => setSearchOpen(true);

  // 탭 바꾸기: 검색창 글자도 그 탭의 검색어로
  const switchTabs = (next: (s: TabsState) => TabsState) => {
    const n = next(tabs);
    const v = activeTab(n).view;
    setTabs(n);
    setQuery(v.type === 'search' ? v.query : '');
  };
  // 새 탭: Evernote처럼 '새 탭에서 열기…' 빠른 열기 창부터 (고른 것을 새 탭으로). 데스크톱 설정에서 홈·노트·노트북으로 바꿀 수 있다
  const [tabSearch, setTabSearch] = useState(false);
  const [quickSwitch, setQuickSwitch] = useState(false);
  const [slashHint, setSlashHint] = useStored('slashHint', true);
  useEffect(() => { document.documentElement.dataset.slashHint = slashHint ? 'on' : 'off'; }, [slashHint]);
  const newTab = () => {
    const start = newTabStart();
    if (start === 'quick') { setSearchOpen(false); setTabSearch(true); return; }
    switchTabs((s) => openTab(s, { view: { type: start } }));
  };
  const openInNewTab = (init: { view: View; selected?: string | null }) => switchTabs((s) => openTab(s, { view: init.view, selected: init.selected ?? null }));
  const openNoteInNewTab = (guid: string) => { if (view.type === 'search') setNoteFind(guid, view.query); switchTabs((s) => openTab(s, { view: view.type === 'search' || view.type === 'shared' ? { type: 'all' } : view, selected: guid })); };
  const tabActions: TabActions = {
    activate: (id) => switchTabs((s) => activateTab(s, id)),
    close: (id) => switchTabs((s) => closeTab(s, id)),
    closeOthers: (id) => switchTabs((s) => closeOtherTabs(s, id)),
    closeRight: (id) => switchTabs((s) => closeRight(s, id)),
    back: () => switchTabs((s) => goHistory(s, -1)),
    forward: () => switchTabs((s) => goHistory(s, 1)),
    duplicate: (id) => switchTabs((s) => duplicateTab(s, id)),
    togglePin: (id) => setTabs((s) => togglePin(s, id)),
    move: (id, i) => setTabs((s) => moveTab(s, id, i)),
    newTab,
    openInWindow: (t) => { if (t.selected) void openSelectedInWindow(t.selected); },
  };
  const openSelectedInWindow = async (guid: string) => {
    const n = await db.notes.get(guid);
    await openNoteWindow(guid, n?.title).catch((e) => toast(`새 창을 열지 못했습니다: ${String(e)}`));
  };

  // 데스크톱: 트레이 메뉴·전역 단축키에서 온 요청
  const latest = useRef({ newNote: () => {}, newTab: () => {}, focusSearch, openSelectedInWindow });
  useEffect(() => {
    if (!isDesktop) return;
    const offs = [
      onDesktopEvent('new-note', () => void latest.current.newNote()),
      onDesktopEvent('search', () => latest.current.focusSearch()),
      onDesktopEvent('new-tab', () => latest.current.newTab()),
      onDesktopEvent('settings', () => setPrefsOpen('app')),
      onDesktopEvent('new-note-window', async () => {
        const n = await repo.createNote();
        await latest.current.openSelectedInWindow(n.guid);
      }),
    ];
    return () => offs.forEach((f) => f());
  }, []);

  // 창 제목 = 지금 탭 이름 (Evernote '홈 - Evernote'처럼 '노트 제목 - note', '작업 - note')
  const activeTitle = useTabTitle(activeTab(tabs));
  useEffect(() => { if (isDesktop) void setWindowTitle(activeTitle ? `${activeTitle} - note` : 'note'); }, [activeTitle]);

  // 단축키: ⌘K / Ctrl+K 검색, ⌥⌘S 사이드바, Alt+N 새 노트 (+ 데스크톱 탭·전체 화면)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // 편집기(ProseMirror 등)가 이미 처리한 키는 건드리지 않는다 (예: Ctrl+Alt+1 제목 ↔ 홈으로)
      if (e.defaultPrevented) return;
      if (isDesktop && desktopKey(e)) return;
      // 환경설정에서 바꿀 수 있는 앱 단축키 (명세 00: ⌘/ 로 목록·수정)
      const combo = comboFromEvent(e, isMac);
      if (!combo) return;
      const keys = effectiveShortcuts(appSettings.keys);
      const id = (Object.keys(keys) as ShortcutId[]).find((k) => keys[k] === combo);
      if (!id) return;
      e.preventDefault();
      const go: Partial<Record<ShortcutId, View>> = { goHome: { type: 'home' }, goNotes: { type: 'all' }, goTasks: { type: 'tasks' }, goFiles: { type: 'files' }, goCalendar: { type: 'calendar' }, goNotebooks: { type: 'notebooks' }, goTags: { type: 'tags' }, goShared: { type: 'shared' }, goTemplates: { type: 'templates' } };
      if (go[id]) setView(go[id]!);
      else if (id === 'search') focusSearch();
      else if (id === 'sidebar') setCollapsed((c) => !c);
      else if (id === 'newNote') newNote();
      else if (id === 'shortcuts') toggleShortcuts();
      else if (id === 'lockNow') lockNow();
      else if (id === 'assistant') setAssistantOpen((o) => !o);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  /** 데스크톱 메뉴 막대 단축키 (src/desktop/menu.ts MENU_KEYS). 처리했으면 true */
  function desktopKey(e: KeyboardEvent): boolean {
    const id = menuCommandFor(e, isMac);
    if (!id) return false;
    e.preventDefault();
    runMenu(id);
    return true;
  }

  /** 메뉴 막대 명령 (메뉴를 누르거나 단축키). 키와 메뉴가 둘 다 오면 한 번만 */
  function runMenu(id: string) {
    if (!runOnce(id)) return;
    hideAltMenu();
    if (id === 'note-prev' || id === 'note-next') return stepNote(id === 'note-next' ? 1 : -1);
    if (id === 'paste-plain') {
      if (notesView && selected) sendNoteCommand(id);
      return;
    }
    if (isNoteCommand(id)) {
      if (notesView && selected) sendNoteCommand(id);
      return;
    }
    const tab = /^tab-(\d)$/.exec(id);
    if (tab) return switchTabs((s) => nthTab(s, Number(tab[1])));
    switch (id) {
      case 'new-note': return void newNote();
      case 'new-notebook': return void org.newNotebook();
      case 'new-tag': return void org.newTag();
      case 'new-space': return void createSpace();
      case 'new-task': return planner.current?.newTask();
      case 'new-event': return planner.current?.newEvent();
      case 'import': return importEnexFiles({ toast, safe: safeRun, setView });
      case 'logout': return account.kind === 'user' ? account.onSignOut() : toast('로그인하지 않았습니다.');
      case 'search': return focusSearch();
      case 'switch': return setQuickSwitch(true);
      case 'scratch': return void scratchToNote();
      case 'reload': case 'force-reload': {
        // 저장 대기 중인 입력이 있으면 먼저 저장하고 새로 고친다 (최대 2초)
        const jobs: Promise<unknown>[] = [];
        window.dispatchEvent(new CustomEvent('sn:flush', { detail: jobs }));
        void Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 2000))]).finally(() => location.reload());
        return;
      }
      case 'back': return switchTabs((s) => goHistory(s, -1));
      case 'forward': return switchTabs((s) => goHistory(s, 1));
      case 'zoom-reset': return void zoom(0);
      case 'zoom-in': return void zoom(1);
      case 'zoom-out': return void zoom(-1);
      case 'fullscreen': return void toggleFullscreen();
      case 'sidebar': return setCollapsed((c) => !c);
      case 'theme-system': setFollowSystem(true); return void syncMenu(true);
      case 'theme-dark': case 'theme-light':
        setFollowSystem(false);
        if (theme !== (id === 'theme-dark' ? 'dark' : 'light')) flipTheme();
        return void syncMenu(true);
      case 'sidebar-recent':
        void saveSettings((c) => {
          const hide = new Set(c.sidebar?.hide ?? []);
          if (hide.has('recent')) hide.delete('recent'); else hide.add('recent');
          return { ...c, sidebar: { ...c.sidebar, hide: [...hide] } };
        });
        return void syncMenu(true);
      case 'sidebar-counts': case 'sidebar-quick': {
        const k = id === 'sidebar-counts' ? 'counts' : 'quick';
        void saveSettings((c) => {
          const cur = k === 'counts' ? !!c.sidebar?.counts : c.sidebar?.quick !== false;
          return { ...c, sidebar: { hide: [], ...c.sidebar, [k]: !cur } };
        });
        return void syncMenu(true);
      }
      case 'slash-hint-on': case 'slash-hint-off': setSlashHint(id === 'slash-hint-on'); return void syncMenu(true);
      case 'width-read': case 'width-full':
        void saveSettings((c) => ({ ...c, editor: { ...c.editor, fullWidth: id === 'width-full' } }));
        return void syncMenu(true);
      case 'new-tab': return newTab();
      case 'next-tab': return switchTabs((s) => cycleTabs(s, 1));
      case 'prev-tab': return switchTabs((s) => cycleTabs(s, -1));
      case 'close-tab': return tabActions.close(tabs.active);
      case 'minimize': return void minimizeWindow();
      case 'account': return setPrefsOpen('security');
      case 'desktop-settings': case 'settings': return setPrefsOpen('app');
      case 'help': return void openExternal('https://github.com/Age-Code/note#readme');
      case 'support': return void openExternal('https://github.com/Age-Code/note/issues/new');
      case 'feedback': return void openExternal('https://github.com/Age-Code/note/discussions');
      case 'check-update': return void openExternal('https://github.com/Age-Code/note/releases');
      case 'shortcuts': return toggleShortcuts();
      case 'whats-new': return setPrefsOpen('news');
    }
  }
  /** 노트 › 노트 보기 이전·다음으로: 목록에서 지금 노트의 앞·뒤 노트를 연다 */
  function stepNote(dir: 1 | -1) {
    if (!notesView) return;
    const cards = [...document.querySelectorAll<HTMLElement>('[data-note-guid]')];
    const i = cards.findIndex((c) => c.dataset.noteGuid === selected);
    const next = cards[i < 0 ? 0 : i + dir];
    if (!next) return;
    setSelected(next.dataset.noteGuid!);
    next.scrollIntoView({ block: 'nearest' });
  }
  /** 편집 › 스크래치 패드 전환: 홈 스크래치 패드 내용을 노트로 바꾼다 (첫 줄이 제목) */
  async function scratchToNote() {
    const cur = (await db.prefs.get(PREF_GUIDS.scratch))?.value as { text?: string; color?: string } | undefined;
    const text = (cur?.text ?? '').trim();
    if (!text) { setView({ type: 'home' }); return toast('스크래치 패드가 비어 있습니다.'); }
    const [first, ...rest] = text.split('\n');
    const n = await safeRun(() => repo.createNote(undefined, { title: first.slice(0, 120), content: scratchToDoc(rest.join('\n').trim()) }));
    if (!n) return;
    await safeRun(() => repo.setPref('scratch', { text: '', color: cur?.color ?? 'yellow' }));
    openNote(n.guid);
    toast('스크래치 패드를 노트로 만들었습니다.');
  }
  // 메뉴 막대를 숨겼을 때 Alt를 혼자 눌렀다 떼면 잠깐 보인다 (Evernote·Windows 앱과 같이). 메뉴를 쓰거나 화면을 누르면 다시 숨김
  const altMenu = useRef(false);
  const hideAltMenu = () => { if (altMenu.current) { altMenu.current = false; void setMenuBarVisible(false).catch(() => undefined); } };
  useEffect(() => {
    if (!isDesktop || isMac) return;
    let alone = false;
    const down = (e: KeyboardEvent) => {
      alone = e.key === 'Alt' && !e.repeat && !e.ctrlKey && !e.shiftKey && !e.metaKey;
      if (e.key === 'Escape') hideAltMenu();
    };
    const up = (e: KeyboardEvent) => {
      if (e.key === 'Alt' && alone && menuBarHidden()) {
        altMenu.current = !altMenu.current;
        void setMenuBarVisible(altMenu.current).catch(() => undefined);
      }
      alone = false;
    };
    const press = () => hideAltMenu();
    window.addEventListener('keydown', down, true);
    window.addEventListener('keyup', up, true);
    window.addEventListener('pointerdown', press, true);
    return () => { window.removeEventListener('keydown', down, true); window.removeEventListener('keyup', up, true); window.removeEventListener('pointerdown', press, true); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const runMenuRef = useRef(runMenu);
  runMenuRef.current = runMenu;
  useEffect(() => onMenuCommand((id) => runMenuRef.current(id)), []);

  // 메뉴 막대 상태: 노트를 열었을 때만 '노트' 메뉴 켜기, 테마·노트 폭 체크 (체크 항목은 누르면 저절로 뒤집혀서 다시 맞춘다)
  const noteOpen = notesView && !!selected;
  const syncMenu = (later = false) => {
    const run = () => setMenuState(menuState.current).catch(() => undefined);
    if (later) setTimeout(run, 50); else void run();
  };
  const menuUser = account.kind === 'user' ? account.email.split('@')[0] : null;
  const recentShown = !(appSettings.sidebar?.hide ?? []).includes('recent');
  const countsShown = !!appSettings.sidebar?.counts;
  const quickShown = appSettings.sidebar?.quick !== false;
  const noteShortcut = !!useLiveQuery(async () => selected && ((await repo.getShortcuts()).some((x) => x.kind === 'note' && x.id === selected)), [selected]);
  const [canBack, canForward] = [canGoBack(tabs), canGoForward(tabs)];
  const menuNow: MenuState = { noteOpen, theme: followSystem ? 'system' : theme, fullWidth: appSettings.editor.fullWidth, user: menuUser, sidebarHidden: collapsed, slashHint, recentShown, countsShown, quickShown, shortcut: noteShortcut, canBack, canForward };
  const menuState = useRef(menuNow);
  menuState.current = menuNow;
  useEffect(() => { if (isDesktop) syncMenu(); }, [noteOpen, theme, followSystem, appSettings.editor.fullWidth, menuUser, collapsed, slashHint, recentShown, countsShown, quickShown, noteShortcut, canBack, canForward]);
  // 창 제목 줄·메뉴 막대도 앱 테마를 따른다
  useEffect(() => { void setWindowTheme(theme).catch(() => undefined); }, [theme]);
  // 앱을 켤 때: 지난번 화면 배율, 메뉴 막대 숨김
  useEffect(() => {
    if (!isDesktop) return;
    void applyZoom().catch(() => undefined);
    if (menuBarHidden()) void setMenuBarVisible(false).catch(() => undefined);
  }, []);
  // Evernote처럼 창이 좁아지거나(1000px 미만: 캡처 기준 폭 720 창 = 실제 약 950px에서 레일) AI 비서를 열면 사이드바를 아이콘 레일로 접는다 (넓혀도 접힌 채, F10으로 펼침)
  useEffect(() => { if (isDesktop && smallWin) setCollapsed(true); }, [smallWin]);
  useEffect(() => { if (isDesktop && assistantOpen) setCollapsed(true); }, [assistantOpen]);

  latest.current = { newNote, newTab, focusSearch, openSelectedInWindow };

  // 작업·일정·캘린더에서 노트 열기: 노트 목록으로 돌아가 그 노트를 고른다
  const openNote = (guid: string, find?: string) => {
    if (find) setNoteFind(guid, find);
    setTabs((s) => updateActive(s, { view: { type: 'all' }, selected: guid }));
    setQuery('');
  };
  // 내부 링크(note-app://note/<guid>): 다른 앱에서 누르거나 노트 안 링크를 누르면 그 노트를 연다
  const openNoteRef = useRef(openNote);
  openNoteRef.current = openNote;
  useEffect(() => {
    const open = async (g: string) => {
      if (await db.notes.get(g)) openNoteRef.current(g);
      else toast('이 계정에 없는 노트입니다. 다른 계정의 링크이거나 지운 노트일 수 있습니다.');
    };
    const onEv = (e: Event) => void open((e as CustomEvent<string>).detail);
    window.addEventListener(OPEN_NOTE_EVENT, onEv);
    const off = windowKind().kind === 'main' ? onOpenNoteLink((g) => void open(g)) : () => {};
    return () => { window.removeEventListener(OPEN_NOTE_EVENT, onEv); off(); };
  }, [toast]);
  // 웹 클리퍼의 '웹에서 열기'(?note=guid): 동기화로 노트가 들어오면 연다 (최대 30초 기다림)
  useEffect(() => {
    const g = NOTE_PARAM;
    if (!g) return;
    let tries = 0;
    const t = setInterval(async () => {
      if (await db.notes.get(g)) {
        clearInterval(t);
        openNote(g);
      } else if (++tries > 30) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, []);
  const planner = useRef<PlannerCtx | null>(null);
  const openAlert = (a: Alert) => {
    if (a.target.kind === 'note') openNote(a.target.guid);
    else if (a.target.kind === 'task') planner.current?.openTask(a.target.guid);
    else planner.current?.openEvent(a.target.guid);
  };
  useAlerts((a) => toast(`🔔 ${a.title} · ${a.body}`, { label: '열기', run: () => openAlert(a) }), openAlert);

  const createSpace = async () => {
    if (!user) return toast('스페이스는 서버에 로그인했을 때 만들 수 있습니다.');
    const r = await askForm({ title: '새 스페이스', desc: '스페이스는 노트와 노트북 모음을 함께 쓰는 사람들과 나누는 가장 쉬운 방법이에요. 초대한 사람은 내가 정한 권한으로 공유한 내용을 볼 수 있어요.', label: '이름', placeholder: '스페이스 이름 (예: 우리 팀, 가족 여행)', required: true, confirmText: '만들기', extra: { placeholder: '설명 (선택)…' } });
    const name = r?.value.trim();
    if (!r || !name) return;
    try { const s = await spacesApi.create(name, r.extra.trim()); await refreshSpaces(); setView({ type: 'space', id: s.id }); } catch (e) { toast(e instanceof Error ? e.message : String(e)); }
  };

  const sidebar = (asDrawer: boolean) => (
    <Sidebar ref={searchRef} view={view} drawer={asDrawer} onOpenNote={(g) => { if (asDrawer) setDrawer(false); openNote(g); }} onOpenSearch={() => { if (asDrawer) setDrawer(false); setSearchOpen(true); }}
      setView={(v) => { setView(v); if (asDrawer) setDrawer(false); }}
      onNewNote={() => { if (asDrawer) setDrawer(false); void newNote(); }}
      onNewTask={() => { if (asDrawer) setDrawer(false); planner.current?.newTask(); }}
      onNewEvent={() => { if (asDrawer) setDrawer(false); planner.current?.newEvent(); }}
      onNewFromTemplate={() => { if (asDrawer) setDrawer(false); setPicker(true); }}
      onDaily={() => { if (asDrawer) setDrawer(false); void openDaily(); }}
      onNewWith={(kind) => { if (asDrawer) setDrawer(false); void newNote().then((n) => setNoteIntent(n.guid, kind)); }}
      onNewTemplate={async () => {
        if (asDrawer) setDrawer(false);
        const t = await safeRun(() => repo.createTemplate());
        if (t) { localStorage.setItem('sn.templates.sel', t.guid); setView({ type: 'templates' }); }
      }}
      onAiPrompt={() => { if (asDrawer) setDrawer(false); if (user) setAssistantOpen(true); else setPrefsOpen('ai'); }}
      extras={{ theme, toggleTheme, onPrefs: (t) => setPrefsOpen(t ?? 'app'), onShortcuts: narrow ? undefined : () => setShortcutsOpen(true), newsDot: appSettings.seenWhatsNew !== LATEST_RELEASE }}
      account={account} query={query} setQuery={setQuery}
      onCollapse={() => (asDrawer ? setDrawer(false) : autoRail ? setRailOpen(false) : setCollapsed(true))}
      notebookShare={notebookShare}
      spaces={user ? { list: spaces, create: async () => {
        if (asDrawer) setDrawer(false);
        await createSpace();
      } } : undefined} />
  );

  return (
    <AiProvider>
    <PlannerProvider openNote={openNote} assign={user ? {
      myId: user.userId,
      myEmail: user.email,
      people: async (g) => {
        const out = new Set<string>();
        if (g) for (const p of await mentionApi.people(user.userId, g).catch(() => [])) out.add(p.email);
        for (const s of spaces) for (const m of (await spacesApi.get(s.id).catch(() => null))?.members ?? []) out.add(m.email);
        out.delete(user.email);
        return [...out].sort();
      },
      notify: async (taskGuid) => {
        await user.controller.syncNow();
        const r = await assignApi.notify(taskGuid);
        return r.notified ? '담당자에게 알림 메일을 보냈습니다.' : r.account ? '담당자를 정했습니다. (메일 서버가 없어 알림 메일은 보내지 않았습니다)' : '담당자를 정했습니다. 그 주소로 가입하면 맡긴 작업이 보입니다.';
      },
    } : null}>
    <PlannerBridge target={planner} />
    <div className="flex h-full flex-col bg-app">
    {isDesktop && <TabBar state={tabs} actions={tabActions} />}
    {narrow && (
      <MobileBar
        back={notesView && !!selected ? () => setSelected(null) : undefined}
        onMenu={() => setDrawer(true)}
        onNewNote={newNote}
      />
    )}
    <div className="relative flex min-h-0 flex-1">
      {narrow ? (
        drawer && (
          <div className="fixed inset-0 z-40 flex" role="dialog" aria-label="메뉴">
            {sidebar(true)}
            <button aria-label="메뉴 닫기" className="flex-1 sn-backdrop" onClick={() => setDrawer(false)} />
          </div>
        )
      ) : lay.expanded ? null : collapsed || (autoRail && !railOpen) || (assistantOpen && !narrow) ? (
        <SidebarRail view={view} setView={setView} shared={!!user} onExpand={() => { if (assistantOpen && !narrow) setAssistantOpen(false); if (autoRail) setRailOpen(true); else setCollapsed(false); }} onNewNote={newNote} onSearch={focusSearch} />
      ) : (
        sidebar(false)
      )}
      {notesView ? (
        // 노트 목록은 바탕 위에, 편집기는 따로 둥근 판 위에 (명세 ④ 3단 배치)
        <main className={`flex min-w-0 flex-1 overflow-hidden ${mode === 'top' && !narrow ? 'flex-col' : ''}`}>
          {!(narrow && selected) && !(!narrow && (lay.listHidden || lay.expanded)) && (
            <NoteList view={view} selected={selected} onSelect={pickNote} onOpenInNewTab={isDesktop ? openNoteInNewTab : undefined} sort={sort} setSort={setSort} mode={mode} setMode={setMode} onNewNote={newNote} narrow={narrow} />
          )}
          {(!narrow || selected) && (
            <div className={`flex min-h-0 min-w-0 flex-1 overflow-hidden bg-editor ${narrow ? '' : mode === 'top' ? 'mx-1.5 mb-1.5 mt-1 rounded-lg border border-line/70 shadow-pop' : 'my-1.5 ml-2 mr-1.5 rounded-lg border border-line/70 shadow-pop'}`}>
              {multi.length > 1 && !narrow ? <LoadBoundary fallback={<PaneLoading />}><MultiNotesPane guids={multi} onOpen={setSelected} /></LoadBoundary> : selected ? <LoadBoundary fallback={<PaneLoading />} reset={selected} message="이 노트를 여는 중 오류가 났습니다. 다른 노트는 그대로 쓸 수 있습니다."><NoteEditor guid={selected} focusTitle={selected === freshGuid} onClosed={() => setSelected(null)} share={share} desktop={isDesktop ? { openInNewTab: openNoteInNewTab, openInWindow: openSelectedInWindow } : undefined} /></LoadBoundary> : view.type === 'trash' ? null : <Empty onNewNote={newNote} />}
            </div>
          )}
        </main>
      ) : (
      <main className={`flex min-w-0 flex-1 overflow-hidden ${SPLIT.has(view.type) && !narrow ? '' : `bg-panel ${narrow ? '' : 'my-1.5 ml-2.5 mr-1.5 rounded-lg border border-line/70 shadow-pop'}`}`}>
        <LoadBoundary fallback={<PaneLoading />} reset={view.type}>
          {view.type === 'space' && user ? (
            <SpacePane key={view.id} api={spacesApi} shareApi={shareApi} id={view.id} me={user.userId} myEmail={user.email} onOpenMine={openNote}
              onChanged={() => void refreshSpaces()} onGone={() => setView({ type: 'home' })} beforeAddNotebook={() => user.controller.syncNow().then(() => undefined)} />
          ) : view.type === 'shared' && user ? (
            <SharedPane key={view.open ? `${view.open.owner}/${view.open.guid}` : 'list'} api={shareApi} myEmail={user.email} emailConfirmed={user.emailConfirmed} initial={view.open} />
          ) : view.type === 'tasks' ? (
            <TasksPane assigned={user ? {
              myEmail: user.email,
              load: () => assignApi.assignedToMe(),
              complete: async (t, done) => {
                // 반복 작업은 다음 회차 마감을 이 기기 시간대로 계산해 보낸다
                const p = completionPatch({ due: t.due, dueAllDay: t.dueAllDay, repeat: t.repeat } as Task, done);
                await assignApi.complete(t.owner, t.guid, done, done && t.repeat && p.due != null ? p.due : null);
              },
              openNote: (owner, guid) => setView({ type: 'shared', open: { owner, guid } }),
            } : undefined} spaces={user ? loadTaskSpaces : undefined} />
          ) : view.type === 'calendar' ? (
            <CalendarPane />
          ) : view.type === 'diary' ? (
            <DiaryPane narrow={narrow} syncNow={user ? () => user.controller.syncNow() : undefined} renderEditor={(g, closed) => (
              <LoadBoundary fallback={<PaneLoading />} reset={g} message="이 일기를 여는 중 오류가 났습니다.">
                <NoteEditor key={g} guid={g} focusTitle={g === freshGuid} onClosed={closed} share={share} desktop={isDesktop ? { openInNewTab: openNoteInNewTab, openInWindow: openSelectedInWindow } : undefined} />
              </LoadBoundary>
            )} />
          ) : view.type === 'home' ? (
            <HomePane actions={{ openNote, setView, newNote: () => void newNote(), openDaily: () => void openDaily(), newFromTemplate: () => setPicker(true), useTemplate: (id) => void newFromTemplate(id), openClipperHelp: () => setPrefsOpen('connect') }} />
          ) : view.type === 'files' ? (
            <FilesPane onOpenNote={openNote} onAddFile={() => void newNote().then((n) => setNoteIntent(n.guid, 'file'))} />
          ) : view.type === 'notebooks' ? (
            <NotebooksPane setView={setView} notebookShare={notebookShare} onOpenNote={openNote} />
          ) : view.type === 'tags' ? (
            <TagsPane setView={setView} />
          ) : view.type === 'templates' ? (
            <TemplatesPane onUse={(id) => void newFromTemplate(id)} />
          ) : null}
        </LoadBoundary>
      </main>
      )}
      <LoadBoundary fallback={null}>
      {shortcutsOpen && !narrow && <ShortcutsPanel onClose={() => setShortcutsOpen(false)} onCustomize={() => { setShortcutsOpen(false); setPrefsOpen('keys'); }} />}
      {assistantOpen && user && !narrow && <AssistantPanel docked key={askText ?? ''} initial={askText} noteGuid={selected} onOpenNote={openNote} onClose={() => { setAssistantOpen(false); setAskText(undefined); }} />}
      </LoadBoundary>
    </div>
      {org.colorDialog}
      <LoadBoundary fallback={null}>
      {prefsOpen && <SettingsDialog initial={prefsOpen} email={user?.email ?? null} appearance={{ theme, system: followSystem, setSystem: setFollowSystem, setTheme: (t) => { setFollowSystem(false); if (t !== theme) flipTheme(); } }} onClose={() => setPrefsOpen(null)} />}
      {assistantOpen && user && narrow && <AssistantPanel key={askText ?? ''} initial={askText} noteGuid={selected} onOpenNote={openNote} onClose={() => { setAssistantOpen(false); setAskText(undefined); }} />}
      {quickSwitch && <QuickSwitch onClose={() => setQuickSwitch(false)} openNote={openNote} setView={setView} />}
      {tabSearch && (
        <SearchDialog newTab shared={!!user} onClose={() => setTabSearch(false)} actions={{
          search: (q) => { openInNewTab({ view: { type: 'search', query: q } }); setQuery(q); },
          openNote: (g, find) => { if (find) setNoteFind(g, find); openInNewTab({ view: { type: 'all' }, selected: g }); },
          newNote: async (title) => { const n = await safeRun(() => repo.createNote(undefined, title ? { title } : {})); if (n) { setFreshGuid(n.guid); openInNewTab({ view: { type: 'all' }, selected: n.guid }); } },
          setView: (v) => openInNewTab({ view: v }),
          openInWindow: isDesktop ? (g) => void openSelectedInWindow(g) : undefined,
          notify: (m) => toast(m),
        }} />
      )}
      {searchOpen && (
        <SearchDialog initial={query} shared={!!user} onClose={() => setSearchOpen(false)} actions={{
          search: (q) => { setQuery(q); setViewRaw({ type: 'search', query: q }); setSelected(null); },
          openNote,
          newNote: async (title) => { const n = await safeRun(() => repo.createNote(undefined, { title })); if (n) { setViewRaw({ type: 'all' }); setSelected(n.guid); } },
          setView,
          ask: user && appSettings.ai.assistant ? (q) => { setAskText(q); setAssistantOpen(true); } : undefined,
          openInWindow: isDesktop ? (g) => void openSelectedInWindow(g) : undefined,
          notify: (m) => toast(m),
        }} />
      )}
      {!assistantOpen && !shortcutsOpen && !(narrow && drawer) && <AiFab raised={notesView && !!selected} onAssistant={user ? () => setAssistantOpen(true) : undefined} onPrefs={() => setPrefsOpen('ai')} />}
      {picker && (
        <TemplatePicker onClose={() => setPicker(false)} onPick={(id) => { setPicker(false); void newFromTemplate(id); }} />
      )}
      {mailFor && user && (
        <SendMailDialog api={sendNoteApi} owner={user.userId} guid={mailFor.guid} title={mailFor.title} onClose={() => setMailFor(null)} />
      )}
      {shareFor && user && (
        <ShareDialog api={shareApi} owner={user.userId} guid={shareFor.guid} title={shareFor.title} onClose={() => { setShareFor(null); void refreshShared(); }} />
      )}
      {shareNbFor && user && (
        <ShareDialog kind="notebook" api={shareApi} owner={user.userId} guid={shareNbFor.guid} title={shareNbFor.name} onClose={() => { setShareNbFor(null); void refreshSharedNbs(); }} />
      )}
      </LoadBoundary>
    </div>
    </PlannerProvider>
    </AiProvider>
  );
}

/** 알림 클릭처럼 컨텍스트 바깥(Shell)에서 작업·일정 창을 열 수 있게 */
function PlannerBridge({ target }: { target: { current: PlannerCtx | null } }) {
  const p = usePlanner();
  target.current = p;
  return null;
}

/** 휴대폰 웹·좁은 창(768px 미만) */
function useMedia(q: string) {
  const [on, setOn] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const f = () => setOn(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, [q]);
  return on;
}

function useNarrow() {
  const q = '(max-width: 767px)';
  const [narrow, setNarrow] = useState(() => typeof window !== 'undefined' && !!window.matchMedia?.(q).matches);
  useEffect(() => {
    const m = window.matchMedia?.(q);
    if (!m) return;
    const on = () => setNarrow(m.matches);
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, []);
  return narrow;
}

/** 좁은 화면 위쪽 막대: 메뉴(사이드바 서랍) · 이름표 · 새 노트. 노트를 열었으면 목록으로 돌아가기 */
function MobileBar({ back, onMenu, onNewNote }: { back?: () => void; onMenu(): void; onNewNote(): void }) {
  return (
    <div className="flex h-12 shrink-0 items-center gap-1 border-b border-line/60 px-2">
      {back ? (
        <button onClick={back} className="flex h-9 items-center gap-1 rounded-lg px-2 text-[14px] text-ink hover:bg-surface"><ArrowLeft size={18} /> 목록</button>
      ) : (
        <button onClick={onMenu} aria-label="메뉴 열기" title="메뉴" className="flex h-9 w-9 items-center justify-center rounded-lg text-ink hover:bg-surface"><MenuIcon size={19} /></button>
      )}
      <div className="flex flex-1 items-center gap-1.5 pl-1">
        {!back && <><img src="/logo.svg" alt="" className="h-5 w-5" /><span className="text-[15px] font-semibold text-ink">note</span></>}
      </div>
      <button onClick={onNewNote} aria-label="새 노트" title="새 노트" className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-on-primary"><Plus size={18} strokeWidth={2.5} /></button>
    </div>
  );
}

/** 오른쪽 아래 떠 있는 AI 단추: AI 비서가 켜져 있으면 비서를, 아니면 환경설정의 AI 탭을 연다 */
function AiFab({ onAssistant, onPrefs, raised }: { onAssistant?: () => void; onPrefs(): void; /** 편집기 아래 막대(글자 수·저장 상태)를 가리지 않게 올린다 */ raised?: boolean }) {
  const ai = useAi();
  const ready = !!onAssistant && ai.on.assistant;
  // 꺼진 까닭에 맞춰 안내 (계정별 키: 키 없음 · 다시 넣어야 함 · 멈춤)
  const reason = ai.status?.reason;
  const hint = reason === 'paused' ? 'AI를 멈춰 두었습니다 (환경설정에서 다시 켜기)' : reason === 'broken' ? 'AI 키를 다시 넣어 주세요 (환경설정)' : reason === 'free_off' ? '서버의 Gemini 무료 키가 꺼졌습니다 (환경설정에서 내 키 넣기)' : reason === 'no_key' ? 'AI 켜기: 환경설정에서 내 AI 키 넣기 또는 Gemini 무료 고르기' : 'AI 기능 켜기 (환경설정)';
  return (
    <button
      onClick={ready ? onAssistant : onPrefs}
      title={ready ? 'AI 비서' : hint}
      aria-label={ready ? 'AI 비서 열기' : 'AI 기능 설정'}
      className={`sn-fab fixed right-6 z-30 flex h-14 w-14 ${raised ? 'bottom-[72px]' : 'bottom-6'} items-center justify-center rounded-full shadow-pop transition hover:scale-105`}
    >
      <Sparkles size={22} />
    </button>
  );
}
