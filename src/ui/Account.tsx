import { useEffect, useState, type ReactNode } from 'react';
import { AlertCircle, Check, CloudOff, Lock, LockKeyhole, LogIn, LogOut, MailCheck, Megaphone, Monitor, Moon, RefreshCw, Settings, ShieldCheck, SunMedium } from 'lucide-react';
import type { SyncController, SyncStatus } from '../db/syncController';
import { Menu, type MenuItem } from './Menu';
import { isDesktop } from '../desktop/platform';
import { TwoFactorDialog } from './TwoFactor';
import { AppLockDialog, lockNow, useAppLock } from './AppLock';

/** 사이드바 맨 아래 계정 영역에 넘기는 정보 */
export type Account =
  | { kind: 'local' } // 서버 설정 없음
  | { kind: 'guest'; onSignIn(): void }
  | { kind: 'user'; userId: string; email: string; emailConfirmed: boolean; controller: SyncController; onSignOut(): void; onResendConfirm(): void };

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
  if (s.phase === 'error') return { text: '동기화 실패 · 잠시 뒤 다시 시도', tone: 'error' };
  if (!s.lastSync) return { text: '동기화 준비 중', tone: 'busy' };
  return { text: s.pending ? `변경 ${s.pending}개 올리는 중` : `동기화됨 · ${relTime(s.lastSync)}`, tone: s.pending ? 'busy' : 'ok' };
}

/** 계정 줄 오른쪽의 새 소식 단추와 ··· 메뉴에 넣는 것 */
export interface AccountExtras {
  theme: 'dark' | 'light';
  toggleTheme(): void;
  /** 환경설정 열기 (news: 새 소식 탭) */
  onPrefs?(tab?: 'news' | 'sidebar'): void;
  /** 새 소식에 안 본 것이 있음 */
  newsDot?: boolean;
  /** 데스크톱: 설정 창 열기 */
  onSettings?(): void;
}

/**
 * 사이드바 맨 아래 계정 줄: 동그란 머리글자(또는 로고) · 이름 · 새 소식 · ··· 메뉴.
 * 테마·환경설정·데스크톱 설정·동기화·보안·로그아웃은 모두 ··· 메뉴에 모은다.
 */
export function AccountBar({ account, extras }: { account: Account; extras: AccountExtras }) {
  useTick();
  const status = useSyncStatus(account.kind === 'user' ? account.controller : null);
  const [twoFactor, setTwoFactor] = useState(false);
  const [lockDlg, setLockDlg] = useState(false);
  const lock = useAppLock();

  const common: MenuItem[] = [
    ...(extras.onPrefs ? [{ label: '설정', icon: <Settings />, onSelect: () => extras.onPrefs!() }] : []),
    { label: extras.theme === 'dark' ? '밝은 테마로' : '어두운 테마로', icon: extras.theme === 'dark' ? <SunMedium /> : <Moon />, onSelect: extras.toggleTheme },
    ...(extras.onSettings ? [{ label: '데스크톱 설정…', icon: <Monitor />, onSelect: extras.onSettings }] : []),
  ];
  const lockItems: MenuItem[] = [
    { label: lock.config ? '앱 잠금 (켜짐)…' : '앱 잠금…', icon: <Lock />, onSelect: () => setLockDlg(true) },
    ...(lock.config ? [{ label: '지금 잠그기', icon: <LockKeyhole />, onSelect: lockNow }] : []),
  ];

  let avatar: ReactNode;
  let name: ReactNode;
  let sub: ReactNode = null;
  let items: MenuItem[];
  if (account.kind === 'user') {
    const { text, tone } = syncLabel(status);
    const icon =
      tone === 'busy' ? <RefreshCw size={11} className="animate-spin" /> : tone === 'warn' ? <CloudOff size={11} /> : tone === 'error' ? <AlertCircle size={11} /> : <Check size={11} />;
    avatar = <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-[13px] font-semibold text-on-primary">{account.email.slice(0, 1).toUpperCase()}</span>;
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
      { label: '지금 동기화', icon: <RefreshCw />, onSelect: () => void account.controller.syncNow() },
      ...(account.emailConfirmed ? [] : [{ label: '확인 메일 다시 보내기', icon: <MailCheck />, onSelect: account.onResendConfirm }]),
      ...common.map((it, i) => (i === 0 ? { ...it, separatorBefore: true } : it)),
      { label: '2단계 인증…', icon: <ShieldCheck />, onSelect: () => setTwoFactor(true), separatorBefore: true },
      ...lockItems,
      { label: `로그아웃 ${account.email.split('@')[0]}`, icon: <LogOut />, separatorBefore: true, onSelect: account.onSignOut },
    ];
  } else {
    avatar = <img src="/logo.svg" alt="" className="h-7 w-7 shrink-0" />;
    name = <span className="block truncate text-[13px] text-ink">{account.kind === 'guest' ? '로그인 안 함' : 'note'}</span>;
    sub = <span className="block truncate text-[11px] leading-4 text-ink-3">{isDesktop ? '이 컴퓨터에 저장됩니다' : '이 브라우저에 저장됩니다'}</span>;
    items = [
      ...(account.kind === 'guest' ? [{ label: '로그인하고 동기화', icon: <LogIn />, onSelect: account.onSignIn }] : []),
      ...common.map((it, i) => (i === 0 && account.kind === 'guest' ? { ...it, separatorBefore: true } : it)),
      { ...lockItems[0], separatorBefore: true },
      ...lockItems.slice(1),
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
              <div className="flex items-center gap-2.5 px-2 py-1.5">
                <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-[13px] font-semibold text-on-primary">{account.email.slice(0, 1).toUpperCase()}</span>
                <span className="min-w-0"><span className="block truncate text-[14px] font-medium text-ink">{account.email.split('@')[0]}</span><span className="block truncate text-[12px] text-ink-2">{account.email}</span></span>
              </div>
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
      {twoFactor && account.kind === 'user' && <TwoFactorDialog email={account.email} onClose={() => setTwoFactor(false)} />}
      {lockDlg && <AppLockDialog onClose={() => setLockDlg(false)} />}
    </div>
  );
}
