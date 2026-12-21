import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, Check, CircleHelp, CloudOff, Info, Keyboard, LockKeyhole, LogIn, LogOut, MailCheck, Megaphone, Monitor, MonitorDown, RefreshCw, Scissors, Settings, UserPlus } from 'lucide-react';
import type { SavedAccount } from '../db/accounts';
import type { SyncController, SyncStatus } from '../db/syncController';
import { Menu, type MenuItem } from './Menu';
import { isDesktop } from '../desktop/platform';
import { lockNow, useAppLock } from './AppLock';
import { useDialogs } from './dialogs';
import { installHelp, promptInstall, useInstallState } from '../pwa/register';

/** 사이드바 맨 아래 계정 영역에 넘기는 정보 */
export type Account =
  | { kind: 'local' } // 서버 설정 없음
  | { kind: 'guest'; onSignIn(): void }
  | {
      kind: 'user'; userId: string; email: string; emailConfirmed: boolean; controller: SyncController; onSignOut(): void; onResendConfirm(): void;
      /** 이 기기에 더해 둔 다른 계정 (Evernote '계정 추가…') */
      others?: SavedAccount[]; onSwitch?(a: SavedAccount): void; onAddAccount?(): void;
    };

export function useSyncStatus(controller: SyncController | null): SyncStatus | null {
  const [s, setS] = useState<SyncStatus | null>(controller?.status ?? null);
  useEffect(() => controller?.subscribe(setS), [controller]);
  return s;
}

/** 1분마다 다시 그려 '3분 전' 같은 상대 시각을 갱신 */
function useTick(ms = 60_000) {
  const [, set] = useState(0);
  useEffect(() => {
    const t = setInterval(() => set((x) => x + 1), ms);
    return () => clearInterval(t);
  }, [ms]);
}

export function relTime(t: number, now = Date.now()): string {
  const s = Math.round((now - t) / 1000);
  if (s < 60) return '방금';
  if (s < 3600) return `${Math.floor(s / 60)}분 전`;
  if (s < 86400) return `${Math.floor(s / 3600)}시간 전`;
  return new Date(t).toLocaleDateString('ko-KR', { month: 'long', day: 'numeric' });
}

export function syncLabel(s: SyncStatus | null): { text: string; tone: 'ok' | 'busy' | 'warn' | 'error' } {
  if (!s) return { text: '', tone: 'ok' };
  if (s.phase === 'syncing') return { text: '동기화 중…', tone: 'busy' };
  if (s.phase === 'offline') return { text: s.pending ? `오프라인 · 변경 ${s.pending}개 대기` : '오프라인', tone: 'warn' };
  // 서버에 닿지 않음(꺼짐·터널 오류): 이 기기에 저장해 두었다가 연결되면 올린다
  if (s.phase === 'error' && /서버에 연결하지 못했습니다/.test(s.error ?? '')) return { text: s.pending ? `서버 연결 안 됨 · 변경 ${s.pending}개 이 기기에 저장됨` : '서버 연결 안 됨 · 다시 시도 중', tone: 'warn' };
  if (s.phase === 'error') return { text: '동기화 실패 · 잠시 뒤 다시 시도', tone: 'error' };
  if (!s.lastSync) return { text: '동기화 준비 중', tone: 'busy' };
  return { text: s.pending ? `변경 ${s.pending}개 올리는 중` : `동기화됨 · ${relTime(s.lastSync)}`, tone: s.pending ? 'busy' : 'ok' };
}

/** 계정 줄 오른쪽의 새 소식 단추와 ··· 메뉴에 넣는 것 */
export interface AccountExtras {
  theme: 'dark' | 'light';
  toggleTheme(): void;
  /** 환경설정 열기 (news: 새 소식 탭, security: 로그인 및 보안) */
  onPrefs?(tab?: 'news' | 'sidebar' | 'security' | 'connect'): void;
  /** 키보드 단축키 목록 열기 */
  onShortcuts?(): void;
  /** 새 소식에 안 본 것이 있음 */
  newsDot?: boolean;
  /** 데스크톱: 설정 창 열기 */
  onSettings?(): void;
}

/**
 * 사이드바 맨 아래 계정 줄: 동그란 머리글자(또는 로고) · 이름 · 새 소식 · ··· 메뉴.
 * 테마·환경설정·데스크톱 설정·동기화·보안·로그아웃은 모두 ··· 메뉴에 모은다.
 */
/** 계정 머리글자 동그라미: 계정마다 색을 달리해 구별하기 쉽게 */
const AVATAR_COLORS = ['var(--accent)', '#b8862f', '#7c6cf0', '#3dbb7a', '#d9653b', '#c25ea3'];
function AccountAvatar({ email }: { email: string }) {
  let h = 0;
  for (const ch of email) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return (
    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[13px] font-semibold text-on-primary" style={{ background: AVATAR_COLORS[h % AVATAR_COLORS.length] }}>
      {email.slice(0, 1).toUpperCase()}
    </span>
  );
}

export function AccountBar({ account, extras }: { account: Account; extras: AccountExtras }) {
  useTick();
  const status = useSyncStatus(account.kind === 'user' ? account.controller : null);
  const lock = useAppLock();
  const dialogs = useDialogs();
  const installState = useInstallState();
  /** 웹 브라우저에서: 앱으로 설치 (브라우저가 설치 창을 줄 수 있으면 바로, 아니면 방법 안내) */
  const install = async () => {
    if (installState === 'ready' && (await promptInstall())) return;
    await dialogs.confirm({ title: 'note를 앱으로 설치', body: installHelp(), confirmText: '확인' });
  };

  /** Evernote 계정 메뉴: 계정 정보… · 설정 │ 도움말 › │ 로그아웃 — 테마·2단계 인증·앱 잠금은 설정 창에 있다 */
  const help = (syncNow?: () => void): MenuItem => ({
    label: '도움말', icon: <CircleHelp />, separatorBefore: true, onSelect: () => {},
    sub: [
      ...(extras.onPrefs ? [{ label: '새 소식', icon: <Megaphone />, onSelect: () => extras.onPrefs!('news') }] : []),
      ...(extras.onShortcuts ? [{ label: '키보드 단축키', icon: <Keyboard />, onSelect: extras.onShortcuts }] : []),
      ...(extras.onPrefs ? [{ label: '웹 클리퍼 받기', icon: <Scissors />, onSelect: () => extras.onPrefs!('connect') }] : []),
      ...(syncNow ? [{ label: '지금 동기화', icon: <RefreshCw />, onSelect: syncNow, separatorBefore: true }] : []),
    ],
  });
  const common: MenuItem[] = [
    ...(extras.onPrefs ? [{ label: '설정', icon: <Settings />, onSelect: () => extras.onPrefs!() }] : []),
    ...(extras.onSettings ? [{ label: '데스크톱 설정…', icon: <Monitor />, onSelect: extras.onSettings }] : []),
    ...(lock.config ? [{ label: '지금 잠그기', icon: <LockKeyhole />, onSelect: lockNow }] : []),
    ...(installState !== 'hidden' ? [{ label: '앱으로 설치…', icon: <MonitorDown />, onSelect: () => void install() }] : []),
  ];

  let avatar: ReactNode;
  let name: ReactNode;
  let sub: ReactNode = null;
  let items: MenuItem[];
  if (account.kind === 'user') {
    const { text, tone } = syncLabel(status);
    const icon =
      tone === 'busy' ? <RefreshCw size={11} className="animate-spin" /> : tone === 'warn' ? <CloudOff size={11} /> : tone === 'error' ? <AlertCircle size={11} /> : <Check size={11} />;
    avatar = <AccountAvatar email={account.email} />;
    name = (
      <span className="block truncate text-[13px] text-ink" title={account.emailConfirmed ? account.email : `${account.email} · 이메일 확인 전에는 공유받은 노트가 보이지 않습니다`}>
        {account.email.split('@')[0]}
        {!account.emailConfirmed && <span className="ml-1 text-[11px] text-primary">· 미확인</span>}
      </span>
    );
    sub = (
      <span className={`flex items-center gap-1 text-[11px] leading-4 ${tone === 'error' ? 'text-danger' : tone === 'warn' ? 'text-primary' : 'text-ink-3'}`} title={status?.error ?? account.email} role="status">
        {icon}
        <span className="truncate">{text}</span>
      </span>
    );
    items = [
      ...(extras.onPrefs ? [{ label: '계정 정보…', icon: <Info />, onSelect: () => extras.onPrefs!('security') }] : []),
      ...common,
      ...(account.emailConfirmed ? [] : [{ label: '확인 메일 다시 보내기', icon: <MailCheck />, onSelect: account.onResendConfirm }]),
      help(() => void account.controller.syncNow()),
      ...(account.onAddAccount ? [{ label: '계정 추가…', icon: <UserPlus />, separatorBefore: true, onSelect: account.onAddAccount }] : []),
      { label: `${account.email.split('@')[0]} 로그아웃`, icon: <LogOut />, separatorBefore: !account.onAddAccount, onSelect: account.onSignOut },
    ];
  } else {
    avatar = <img src="/logo.svg" alt="" className="h-7 w-7 shrink-0" />;
    name = <span className="block truncate text-[13px] text-ink">{account.kind === 'guest' ? '로그인 안 함' : 'note'}</span>;
    sub = <span className="block truncate text-[11px] leading-4 text-ink-3">{isDesktop ? '이 컴퓨터에 저장됩니다' : '이 브라우저에 저장됩니다'}</span>;
    items = [
      ...(account.kind === 'guest' ? [{ label: '로그인하고 동기화', icon: <LogIn />, onSelect: account.onSignIn }] : []),
      ...common.map((it, i) => (i === 0 && account.kind === 'guest' ? { ...it, separatorBefore: true } : it)),
      help(),
    ];
  }

  return (
    <div>
      {account.kind === 'guest' && (
        <button onClick={account.onSignIn} className="mb-2 flex h-8 w-full items-center justify-center gap-1.5 rounded-lg border border-line text-[13px] text-ink hover:bg-surface">
          <LogIn size={14} /> 로그인하고 동기화
        </button>
      )}
      {/* 이름을 누르면 계정 메뉴 (위로 열림), 오른쪽 확성기 = 새 소식 */}
      <div className="flex items-center gap-1">
        <div className="min-w-0 flex-1 [&>div]:w-full [&>div>button]:h-auto [&>div>button]:w-full [&>div>button]:justify-start [&>div>button]:rounded-lg [&>div>button]:px-1 [&>div>button]:py-1 [&>div>button]:text-left">
          <Menu label="계정 메뉴" header="계정" align="left" up minWidth={272} items={account.kind === 'user' ? items.map((it, i) => (i === 0 ? { ...it, separatorBefore: true } : it)) : items}
            top={account.kind === 'user' ? (
              <>
                <div className="flex items-center gap-2.5 px-2 py-1.5">
                  <AccountAvatar email={account.email} />
                  <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium text-ink">{account.email.split('@')[0]}</span><span className="block truncate text-[12px] text-ink-2">{account.email}</span></span>
                  {!!account.others?.length && <Check size={16} className="shrink-0 text-ink-2" aria-label="지금 계정" />}
                </div>
                {account.others?.map((o) => (
                  <button
                    key={`${o.userId}:${o.dbName}`}
                    type="button"
                    role="menuitem"
                    title={`${o.email}(으)로 전환${o.server ? ` · ${o.server}` : ''}`}
                    aria-label={`${o.email.split('@')[0]} ${o.email}(으)로 전환`}
                    onClick={() => account.onSwitch?.(o)}
                    className="flex w-full items-center gap-2.5 rounded-md px-2 py-1.5 text-left hover:bg-surface"
                  >
                    <AccountAvatar email={o.email} />
                    <span className="min-w-0 flex-1"><span className="block truncate text-[14px] text-ink">{o.email.split('@')[0]}</span><span className="block truncate text-[12px] text-ink-2">{o.email}</span></span>
                  </button>
                ))}
              </>
            ) : undefined}
            trigger={
              <span className="flex min-w-0 flex-1 items-center gap-2">
                {avatar}
                <span className="min-w-0 flex-1">
                  {name}
                  {sub}
                </span>
              </span>
            } />
        </div>
        {extras.onPrefs && (
          <button onClick={() => extras.onPrefs!('news')} title="새 소식" aria-label="새 소식" className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-ink-2 hover:bg-surface hover:text-ink">
            <Megaphone size={16} />
            {extras.newsDot && <span className="absolute right-1 top-1 h-2 w-2 rounded-full bg-primary ring-2 ring-app" />}
          </button>
        )}
      </div>
    </div>
  );
}
