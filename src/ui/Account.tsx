import { useEffect, useState } from 'react';
import { AlertCircle, Check, CloudOff, LogIn, RefreshCw } from 'lucide-react';
import type { SyncController, SyncStatus } from '../db/syncController';
import { Menu } from './Menu';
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

export function AccountBar({ account }: { account: Account }) {
  useTick();
  const status = useSyncStatus(account.kind === 'user' ? account.controller : null);
  const [twoFactor, setTwoFactor] = useState(false);
  const [lockDlg, setLockDlg] = useState(false);
  const lock = useAppLock();
  const lockLink = (
    <>
      <button onClick={() => setLockDlg(true)} className="self-start px-1 text-[11px] text-ink-3 hover:text-ink hover:underline">{lock.config ? '앱 잠금 켜짐' : '앱 잠금…'}</button>
      {lockDlg && <AppLockDialog onClose={() => setLockDlg(false)} />}
    </>
  );

  if (account.kind === 'local')
    return (
      <div className="mt-auto flex flex-col gap-1 px-1 pt-4">
        <div className="px-1 text-[11px] leading-4 text-ink-3">{isDesktop ? '이 컴퓨터에 저장됩니다' : '이 브라우저에 저장됩니다'}</div>
        {lockLink}
      </div>
    );

  if (account.kind === 'guest')
    return (
      <div className="mt-auto flex flex-col gap-2 px-1 pt-4">
        <p className="px-1 text-[11px] leading-4 text-ink-3">로그인하지 않아 {isDesktop ? '이 컴퓨터' : '이 브라우저'}에만 저장됩니다.</p>
        <button onClick={account.onSignIn} className="flex h-8 items-center justify-center gap-1.5 rounded-lg border border-line text-[13px] text-ink hover:bg-surface">
          <LogIn size={14} /> 로그인하고 동기화
        </button>
        {lockLink}
      </div>
    );

  const { text, tone } = syncLabel(status);
  const icon =
    tone === 'busy' ? <RefreshCw size={12} className="animate-spin" /> : tone === 'warn' ? <CloudOff size={12} /> : tone === 'error' ? <AlertCircle size={12} /> : <Check size={12} />;
  const initial = account.email.slice(0, 1).toUpperCase();

  return (
    <div className="mt-auto pt-4">
      <div className="flex items-center gap-2 rounded-lg px-1.5 py-1.5 hover:bg-surface/60">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-accent text-[13px] font-semibold text-on-primary">{initial}</span>
        <div className="min-w-0 flex-1">
          <div className="truncate text-[12px] text-ink" title={account.emailConfirmed ? account.email : `${account.email} · 이메일 확인 전에는 공유받은 노트가 보이지 않습니다`}>
            {account.email}
            {!account.emailConfirmed && <span className="ml-1 text-[11px] text-primary">· 미확인</span>}
          </div>
          <div
            className={`flex items-center gap-1 text-[11px] ${tone === 'error' ? 'text-danger' : tone === 'warn' ? 'text-primary' : 'text-ink-3'}`}
            title={status?.error ?? undefined}
            role="status"
          >
            {icon}
            <span className="truncate">{text}</span>
          </div>
        </div>
        <Menu
          label="계정 메뉴"
          align="left"
          up
          items={[
            { label: '지금 동기화', onSelect: () => void account.controller.syncNow() },
            ...(account.emailConfirmed ? [] : [{ label: '확인 메일 다시 보내기', onSelect: account.onResendConfirm }]),
            { label: '2단계 인증…', onSelect: () => setTwoFactor(true) },
            { label: lock.config ? '앱 잠금 (켜짐)…' : '앱 잠금…', onSelect: () => setLockDlg(true) },
            ...(lock.config ? [{ label: '지금 잠그기', onSelect: lockNow }] : []),
            { label: '로그아웃', separatorBefore: true, onSelect: account.onSignOut },
          ]}
        />
      </div>
      {twoFactor && <TwoFactorDialog email={account.email} onClose={() => setTwoFactor(false)} />}
      {lockDlg && <AppLockDialog onClose={() => setLockDlg(false)} />}
    </div>
  );
}
