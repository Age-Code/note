/**
 * 데스크톱 앱 화면: 처음 실행할 때 서버 고르기, 로그인 화면의 서버 바꾸기 창.
 * 로그인한 뒤의 데스크톱 설정은 설정 › 환경설정 › 앱(ui/Settings.tsx DesktopAppPrefs)에 있다 (Evernote '기본 설정 › 애플리케이션').
 */
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Loader2, X } from 'lucide-react';
import { desktopServer, getSession, normalizeServerUrl, probeServer, setDesktopServer } from '../db/server';
import { autostartEnabled, setAutostart, setGlobalShortcuts, setMenuBarVisible } from './bridge';
import { isMac, keyLabel } from './platform';

export const SKIP_SERVER_KEY = 'note.server.skip';
export const GLOBAL_SHORTCUTS_KEY = 'sn.globalShortcuts';

export const serverChosen = () => !!desktopServer() || localStorage.getItem(SKIP_SERVER_KEY) === '1';
export const globalShortcutsOn = () => localStorage.getItem(GLOBAL_SHORTCUTS_KEY) !== 'false';

/** 서버를 바꾸면 로그인·동기화 상태를 처음부터 다시 잡도록 창을 새로 연다 */
export function applyServer(url: string | null) {
  setDesktopServer(url);
  if (url) localStorage.removeItem(SKIP_SERVER_KEY);
  else localStorage.setItem(SKIP_SERVER_KEY, '1');
  location.reload();
}

/** 서버 주소 입력 (첫 실행 화면과 설정 창이 같이 씀) */
export function ServerForm({ onCancel }: { onCancel?: () => void }) {
  const [value, setValue] = useState(desktopServer() ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    let url: string;
    try {
      url = normalizeServerUrl(value);
    } catch {
      return setError('주소 형식이 올바르지 않습니다. 예: http://raspberrypi.local:8000');
    }
    if (!url) return setError('서버 주소를 적어 주세요.');
    setBusy(true);
    const ok = await probeServer(url);
    setBusy(false);
    if (!ok) return setError(`${url}에서 note 서버를 찾지 못했습니다. 주소·포트와, 이 컴퓨터가 서버와 같은 네트워크(또는 Tailscale)에 있는지 확인하세요.`);
    applyServer(url);
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-3">
      <input
        autoFocus
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="http://raspberrypi.local:8000"
        aria-label="서버 주소"
        spellCheck={false}
        className="h-11 rounded-md border border-line bg-panel px-3 text-[14px] text-ink outline-none focus:border-accent"
      />
      {error && <p role="alert" className="text-[13px] leading-5 text-danger">{error}</p>}
      <div className="flex gap-2">
        {onCancel && <button type="button" onClick={onCancel} className="h-10 flex-1 rounded-lg border border-line text-[14px] text-ink hover:bg-surface">취소</button>}
        <button disabled={busy} className="flex h-10 flex-1 items-center justify-center gap-2 rounded-lg bg-primary text-[14px] font-semibold text-on-primary disabled:opacity-60">
          {busy && <Loader2 size={15} className="animate-spin" />} 연결
        </button>
      </div>
    </form>
  );
}

/** 처음 실행: 서버에 연결할지, 이 컴퓨터에만 저장할지 */
export function ServerSetup() {
  return (
    <div className="flex h-full items-center justify-center bg-app p-6">
      <div className="w-full max-w-[454px]">
        <div className="mb-6 flex items-center gap-2">
          <img src="/logo.svg" alt="" className="h-8 w-8" />
          <span className="text-[20px] font-semibold tracking-tight text-ink">note</span>
        </div>
        <h1 className="mb-2 text-[22px] font-semibold text-ink">서버에 연결</h1>
        <p className="mb-5 text-[14px] leading-6 text-ink-2">
          라즈베리파이 등에서 돌리는 note 서버 주소를 적으면 로그인해서 웹·다른 기기와 동기화합니다.
        </p>
        <ServerForm />
        <button onClick={() => applyServer(null)} className="mt-4 w-full text-center text-[13px] text-ink-2 underline-offset-2 hover:underline">
          서버 없이 이 컴퓨터에만 저장
        </button>
      </div>
    </div>
  );
}

function Row({ title, desc, children }: { title: string; desc?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex items-start gap-4 border-b border-line py-3.5 last:border-0">
      <div className="min-w-0 flex-1">
        <div className="text-[14px] font-medium text-ink">{title}</div>
        {desc && <div className="mt-0.5 text-[12px] leading-5 text-ink-3">{desc}</div>}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

function Switch({ on, onChange, label }: { on: boolean; onChange(v: boolean): void; label: string }) {
  return (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)} className={`relative h-6 w-10 rounded-full transition-colors ${on ? 'bg-accent' : 'bg-surface'}`}>
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </button>
  );
}

/** 앱 밖에서도 되는 전역 단축키 (Rust lib.rs shortcuts()) — 단축키 패널에도 보여 준다 */
export const GLOBAL_KEYS: [string, string, string][] = [
  ['빠른 메모', '⌃⌘N', 'Ctrl+Alt+H'],
  ['새 노트 창', '⌃⌥⌘N', 'Ctrl+Alt+N'],
  ['note에서 검색', '⌃⌘E', 'Ctrl+Shift+K'],
];

/** 새 탭을 열 때 (Evernote 설정 › 애플리케이션 '새 탭을 열 때') */
export type NewTabStart = 'quick' | 'home' | 'all' | 'notebooks';
const NEW_TAB_KEY = 'sn.newTabStart';
export const NEW_TAB_LABEL: Record<NewTabStart, string> = { quick: '빠른 열기에서 시작', home: '홈 화면에서 시작', all: '노트에서 시작', notebooks: '노트북에서 시작' };
export const newTabStart = (): NewTabStart => {
  const v = localStorage.getItem(NEW_TAB_KEY) as NewTabStart | null;
  return v && v in NEW_TAB_LABEL ? v : 'quick';
};

/** Windows·리눅스 메뉴 막대 숨기기 (Evernote 설정 '메뉴 막대 숨기기') */
const MENU_BAR_KEY = 'sn.menuBarHidden';
export const menuBarHidden = () => localStorage.getItem(MENU_BAR_KEY) === '1';
export const saveNewTabStart = (v: NewTabStart) => localStorage.setItem(NEW_TAB_KEY, v);
export function saveMenuBarHidden(hidden: boolean) {
  localStorage.setItem(MENU_BAR_KEY, hidden ? '1' : '0');
  void setMenuBarVisible(!hidden);
}
/** 전역 단축키 켜기·끄기 → 다른 앱이 이미 써서 못 잡은 키 */
export async function saveGlobalShortcuts(on: boolean): Promise<string[]> {
  localStorage.setItem(GLOBAL_SHORTCUTS_KEY, String(on));
  return setGlobalShortcuts(on).catch(() => []);
}

export function DesktopSettings({ onClose, onShortcuts }: { onClose(): void; /** 단축키 패널 열기 */ onShortcuts?(): void }) {
  const [editServer, setEditServer] = useState(false);
  const [autostart, setAuto] = useState<boolean | null>(null);
  const [shortcuts, setShortcuts] = useState(globalShortcutsOn());
  const [taken, setTaken] = useState<string[]>([]);
  const [tabStart, setTabStart] = useState<NewTabStart>(newTabStart);
  const [barHidden, setBarHidden] = useState(menuBarHidden);
  const server = desktopServer();
  const signedIn = !!getSession();

  useEffect(() => { autostartEnabled().then(setAuto, () => setAuto(false)); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const toggleShortcuts = async (on: boolean) => {
    setShortcuts(on);
    setTaken(await saveGlobalShortcuts(on));
  };
  const pickTabStart = (v: NewTabStart) => { setTabStart(v); saveNewTabStart(v); };
  const toggleMenuBar = (hidden: boolean) => {
    setBarHidden(hidden);
    saveMenuBarHidden(hidden);
  };
  const toggleAutostart = async (on: boolean) => {
    setAuto(on);
    await setAutostart(on).catch(() => setAuto(!on));
  };

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center sn-backdrop p-6" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-label="데스크톱 설정" className="flex max-h-full w-full max-w-[560px] flex-col overflow-hidden rounded-2xl bg-editor shadow-pop">
        <div className="flex items-center px-6 pb-2 pt-5">
          <h2 className="flex-1 text-[18px] font-semibold text-ink">데스크톱 설정</h2>
          <button onClick={onClose} aria-label="닫기" className="flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><X size={16} /></button>
        </div>
        <div className="overflow-y-auto px-6 pb-6">
          <Row
            title="서버"
            desc={signedIn ? `${server} · 바꾸려면 먼저 로그아웃하세요` : server ? server : '연결 안 함 · 이 컴퓨터에만 저장'}
          >
            {!signedIn && !editServer && (
              <div className="flex gap-1.5">
                {server && <button onClick={() => applyServer(null)} className="h-8 rounded-full px-3 text-[13px] text-ink-2 hover:bg-surface">연결 끊기</button>}
                <button onClick={() => setEditServer(true)} className="h-8 rounded-full border border-line px-3 text-[13px] text-ink hover:bg-surface">{server ? '바꾸기' : '연결'}</button>
              </div>
            )}
          </Row>
          {editServer && <div className="pb-4"><ServerForm onCancel={() => setEditServer(false)} /></div>}
          <Row title="컴퓨터를 켜면 note 실행" desc="로그인할 때 창 없이 트레이에서 시작합니다.">
            {autostart === null ? <Loader2 size={16} className="animate-spin text-ink-3" /> : <Switch on={autostart} onChange={toggleAutostart} label="컴퓨터를 켜면 note 실행" />}
          </Row>
          <Row
            title="전역 단축키"
            desc={taken.length ? `다른 앱이 이미 쓰고 있어 등록하지 못함: ${taken.join(', ')}` : 'note가 뒤에 있어도 빠른 메모·새 노트 창·검색을 엽니다.'}
          >
            <Switch on={shortcuts} onChange={toggleShortcuts} label="전역 단축키" />
          </Row>
          <Row title="창을 닫으면" desc={`note는 ${isMac ? '메뉴 막대' : '트레이'}에 남아 동기화와 전역 단축키를 계속합니다. 끝내려면 ${isMac ? '⌘Q 또는 메뉴 막대 아이콘' : '트레이 아이콘'} → note 끝내기.`}>
            <span />
          </Row>
          {!isMac && (
            <Row title="메뉴 막대 숨기기" desc="창 위쪽 파일·편집·보기… 메뉴를 숨깁니다. Alt를 누르면 잠깐 보이고, 단축키는 그대로 동작합니다.">
              <Switch on={barHidden} onChange={toggleMenuBar} label="메뉴 막대 숨기기" />
            </Row>
          )}
          <div className="border-b border-line py-3.5" role="radiogroup" aria-label="새 탭을 열 때">
            <div className="text-[14px] font-medium text-ink">새 탭을 열 때</div>
            <div className="mt-2 flex flex-col gap-1.5">
              {(Object.keys(NEW_TAB_LABEL) as NewTabStart[]).map((k) => (
                <label key={k} className="flex cursor-pointer items-center gap-2 text-[13px] text-ink">
                  <input type="radio" name="new-tab-start" checked={tabStart === k} onChange={() => pickTabStart(k)} className="accent-[var(--accent)]" />
                  {NEW_TAB_LABEL[k]}
                </label>
              ))}
            </div>
          </div>
          {onShortcuts && (
            <Row title="단축키" desc="메뉴·탭·편집기 단축키를 모두 봅니다.">
              <button onClick={() => { onClose(); onShortcuts(); }} className="h-8 rounded-full border border-line px-3 text-[13px] text-ink hover:bg-surface">단축키 보기 ({keyLabel('⌘/', 'Ctrl+/')})</button>
            </Row>
          )}
        </div>
      </div>
    </div>
  );
}
