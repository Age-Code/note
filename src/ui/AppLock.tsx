/**
 * 앱 잠금 (웹·데스크톱): 숫자 암호를 정해 두면 앱을 열 때, 그리고 창을 떠났다가(또는 손대지 않고) 정한 시간이 지나면 잠근다.
 * 설정은 이 기기(브라우저·컴퓨터)에만 저장된다(localStorage). 공용 논리는 src/core/appLock.ts.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Lock, X } from 'lucide-react';
import { afterFail, checkPinFormat, LOCK_MINUTES, makeLock, minutesLabel, shouldLock, verifyPin, waitLabel, type LockConfig, type LockState } from '../core/appLock';
import { clearLocalData } from '../db/repo';
import { signOut } from '../db/auth';
import { useDialogs } from './dialogs';
import { isDesktop } from '../desktop/platform';

const KEY = 'note.applock';
const STATE = 'note.applock.state';

const sha256Hex = async (s: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, '0')).join('');
const randomHex = (n: number) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, '0')).join('');

function read<T>(k: string): T | null {
  try {
    const v = localStorage.getItem(k);
    return v ? (JSON.parse(v) as T) : null;
  } catch {
    return null;
  }
}

// ── 잠금 상태 (탭 하나 안에서) ──
let config: LockConfig | null = read<LockConfig>(KEY);
let locked = !!config;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((f) => f());
const subscribe = (f: () => void) => {
  listeners.add(f);
  return () => listeners.delete(f);
};
const snapshot = () => `${locked ? 1 : 0}:${config ? config.hash + config.minutes : ''}`;

export const lockConfig = () => config;
export function lockNow() {
  if (config) {
    locked = true;
    emit();
  }
}
function saveConfig(c: LockConfig | null) {
  config = c;
  if (c) localStorage.setItem(KEY, JSON.stringify(c));
  else {
    localStorage.removeItem(KEY);
    localStorage.removeItem(STATE);
    locked = false;
  }
  emit();
}
// 다른 탭에서 켜고 끈 것도 따른다
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key !== KEY) return;
    config = read<LockConfig>(KEY);
    if (!config) locked = false;
    emit();
  });

export function useAppLock() {
  useSyncExternalStore(subscribe, snapshot);
  return { config, locked };
}

/** 앱 전체를 감싼다: 잠겨 있으면 내용 위를 잠금 화면으로 덮는다 */
export function AppLockGate({ children }: { children: React.ReactNode }) {
  const { config: cfg, locked: isLocked } = useAppLock();
  const hiddenAt = useRef<number | null>(null);
  const lastActive = useRef(Date.now());

  useEffect(() => {
    if (!cfg) return;
    const onVis = () => {
      if (document.hidden) hiddenAt.current = Date.now();
      else {
        if (shouldLock(config, hiddenAt.current)) lockNow();
        hiddenAt.current = null;
        lastActive.current = Date.now();
      }
    };
    const active = () => { lastActive.current = Date.now(); };
    // 창은 보이지만 손대지 않은 채 정한 시간이 지나도 잠근다 (바로 잠금이면 5분)
    const idle = setInterval(() => {
      if (!config || locked) return;
      const limit = Math.max(config.minutes, config.minutes === 0 ? 5 : 1) * 60_000;
      if (Date.now() - lastActive.current >= limit) lockNow();
    }, 15_000);
    document.addEventListener('visibilitychange', onVis);
    for (const ev of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(ev, active, { passive: true });
    return () => {
      clearInterval(idle);
      document.removeEventListener('visibilitychange', onVis);
      for (const ev of ['pointerdown', 'keydown', 'wheel'] as const) window.removeEventListener(ev, active);
    };
  }, [cfg]);

  return (
    <>
      <div className="h-full" aria-hidden={isLocked || undefined} inert={isLocked || undefined} style={isLocked ? { filter: 'blur(14px)', pointerEvents: 'none', userSelect: 'none' } : undefined}>{children}</div>
      {isLocked && cfg && <LockScreen cfg={cfg} />}
    </>
  );
}

function LockScreen({ cfg }: { cfg: LockConfig }) {
  const { confirm } = useDialogs();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [st, setSt] = useState<LockState>(() => read<LockState>(STATE) ?? { fails: 0, until: 0 });
  const [now, setNow] = useState(Date.now());
  const input = useRef<HTMLInputElement>(null);
  const wait = Math.max(0, st.until - now);

  useEffect(() => {
    if (!wait) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [wait > 0]);
  useEffect(() => input.current?.focus(), [wait > 0]);

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy || wait || !pin) return;
    setBusy(true);
    const ok = await verifyPin(cfg, pin, sha256Hex);
    setBusy(false);
    setPin('');
    if (ok) {
      localStorage.removeItem(STATE);
      locked = false;
      emit();
      return;
    }
    const next = afterFail(st);
    localStorage.setItem(STATE, JSON.stringify(next));
    setSt(next);
    setNow(Date.now());
    setError(next.until > Date.now() ? `${next.fails}번 틀렸습니다. ${waitLabel(next.until - Date.now())} 뒤에 다시 해 보세요.` : '암호가 맞지 않습니다.');
    input.current?.focus();
  };

  const forgot = async () => {
    const ok = await confirm({
      title: '암호를 잊으셨나요?',
      body: '잠금을 풀려면 로그아웃하고 이 기기에 저장된 노트 사본을 지워야 합니다. 서버에 올라간 노트는 그대로 있어 다시 로그인하면 받아집니다. 아직 서버에 올리지 못한 변경과 로그인하지 않고 쓰던 노트는 사라집니다.',
      confirmText: '로그아웃하고 잠금 풀기',
      danger: true,
    });
    if (!ok) return;
    await clearLocalData().catch(() => undefined);
    await signOut().catch(() => undefined);
    saveConfig(null);
    location.reload();
  };

  return (
    <div role="dialog" aria-modal="true" aria-label="앱 잠금" className="fixed inset-0 z-[200] flex items-center justify-center bg-app/80 p-4">
      <form onSubmit={submit} className="flex w-full max-w-[320px] flex-col items-center gap-4 rounded-2xl bg-app p-8 text-ink shadow-pop">
        <img src="/logo.svg" alt="" className="h-12 w-12" />
        <div className="flex items-center gap-1.5 text-[17px] font-semibold"><Lock size={16} /> 잠겨 있습니다</div>
        <input
          ref={input}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          aria-label="잠금 암호"
          placeholder="암호"
          value={pin}
          disabled={wait > 0}
          maxLength={8}
          onChange={(e) => { setPin(e.target.value.replace(/\D/g, '')); setError(null); }}
          className="h-11 w-full rounded-xl border border-line bg-panel px-4 text-center text-[20px] tracking-[0.4em] outline-none focus:border-accent disabled:opacity-50"
        />
        {wait > 0 ? <p role="alert" className="text-[13px] text-danger">{waitLabel(wait)} 뒤에 다시 해 보세요.</p> : error && <p role="alert" className="text-center text-[13px] text-danger">{error}</p>}
        <button type="submit" disabled={busy || wait > 0 || pin.length < 4} className="h-10 w-full rounded-full bg-primary text-[14px] font-semibold text-on-primary disabled:opacity-40">잠금 풀기</button>
        <button type="button" onClick={() => void forgot()} className="text-[12px] text-ink-3 underline">암호를 잊었어요</button>
      </form>
    </div>
  );
}

/** 계정 메뉴 → 앱 잠금…: 켜기(암호 두 번) · 잠글 때 · 암호 바꾸기 · 끄기 */
export function AppLockDialog({ onClose }: { onClose(): void }) {
  const { config: cfg } = useAppLock();
  const { toast } = useDialogs();
  const [step, setStep] = useState<'menu' | 'new' | 'off'>(cfg ? 'menu' : 'new');
  const [pin, setPin] = useState('');
  const [pin2, setPin2] = useState('');
  const [minutes, setMinutes] = useState(cfg?.minutes ?? 5);
  const [error, setError] = useState<string | null>(null);

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const err = checkPinFormat(pin);
    if (err) return setError(err);
    if (pin !== pin2) return setError('두 암호가 다릅니다.');
    saveConfig(await makeLock(pin, minutes, sha256Hex, randomHex));
    toast(cfg ? '잠금 암호를 바꿨습니다.' : `앱 잠금을 켰습니다. 앱을 떠나고 ${minutesLabel(minutes)} 잠급니다.`);
    onClose();
  };
  const turnOff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfg || !(await verifyPin(cfg, pin, sha256Hex))) return setError('암호가 맞지 않습니다.');
    saveConfig(null);
    toast('앱 잠금을 껐습니다.');
    onClose();
  };
  const field = (v: string, set: (s: string) => void, label: string, auto = false) => (
    <input
      type="password"
      inputMode="numeric"
      autoComplete="new-password"
      aria-label={label}
      placeholder={label}
      autoFocus={auto}
      value={v}
      maxLength={8}
      onChange={(e) => { set(e.target.value.replace(/\D/g, '')); setError(null); }}
      className="h-10 w-full rounded-lg border border-line bg-panel px-3 text-[15px] tracking-[0.3em] outline-none focus:border-accent"
    />
  );
  const minutesPick = (
    <label className="flex items-center gap-2 text-[14px]">
      <span className="flex-1">앱을 떠나면 잠그기</span>
      <select
        aria-label="잠글 때"
        value={minutes}
        onChange={(e) => {
          const m = Number(e.target.value);
          setMinutes(m);
          if (cfg && step === 'menu') { saveConfig({ ...cfg, minutes: m }); toast(`앱을 떠나고 ${minutesLabel(m)} 잠급니다.`); }
        }}
        className="h-9 rounded-lg border border-line bg-panel px-2 text-[14px]"
      >
        {LOCK_MINUTES.map((m) => <option key={m} value={m}>{minutesLabel(m)}</option>)}
      </select>
    </label>
  );

  return (
    <div className="fixed inset-0 z-[70] flex items-center justify-center sn-backdrop p-4" role="dialog" aria-label="앱 잠금" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="w-full max-w-[400px] rounded-2xl bg-app p-6 text-ink shadow-pop">
        <div className="mb-3 flex items-center gap-2">
          <Lock size={18} className="text-accent" />
          <h2 className="flex-1 text-[17px] font-semibold">앱 잠금</h2>
          <button aria-label="닫기" onClick={onClose} className="rounded-md p-1 text-ink-2 hover:bg-surface"><X size={18} /></button>
        </div>
        <p className="mb-4 text-[13px] leading-5 text-ink-2">
          이 {isDesktop ? '컴퓨터' : '브라우저'}에서 앱을 열거나 잠시 떠났다 돌아올 때 숫자 암호를 묻습니다. 설정은 이 기기에만 저장되고, 휴대폰 앱은 따로 정합니다.
        </p>
        {step === 'menu' && cfg ? (
          <div className="flex flex-col gap-3">
            {minutesPick}
            <div className="flex gap-2 pt-1">
              <button onClick={() => { lockNow(); onClose(); }} className="h-9 flex-1 rounded-full border border-line text-[13px] hover:bg-surface">지금 잠그기</button>
              <button onClick={() => { setStep('new'); setPin(''); setPin2(''); }} className="h-9 flex-1 rounded-full border border-line text-[13px] hover:bg-surface">암호 바꾸기</button>
              <button onClick={() => { setStep('off'); setPin(''); }} className="h-9 flex-1 rounded-full border border-danger text-[13px] text-danger">끄기</button>
            </div>
          </div>
        ) : step === 'off' ? (
          <form onSubmit={turnOff} className="flex flex-col gap-3">
            {field(pin, setPin, '지금 암호', true)}
            {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
            <button type="submit" disabled={pin.length < 4} className="h-10 rounded-full border border-danger text-[14px] font-semibold text-danger disabled:opacity-40">앱 잠금 끄기</button>
          </form>
        ) : (
          <form onSubmit={create} className="flex flex-col gap-3">
            {field(pin, setPin, `새 암호 (숫자 4~8자리)`, true)}
            {field(pin2, setPin2, '한 번 더')}
            {!cfg && minutesPick}
            {error && <p role="alert" className="text-[13px] text-danger">{error}</p>}
            <button type="submit" disabled={pin.length < 4 || pin2.length < 4} className="h-10 rounded-full bg-primary text-[14px] font-semibold text-on-primary disabled:opacity-40">{cfg ? '암호 바꾸기' : '앱 잠금 켜기'}</button>
            <p className="text-[12px] leading-4 text-ink-3">암호를 잊으면 로그아웃하고 이 기기의 사본을 지워야 풀 수 있습니다(서버의 노트는 남음).</p>
          </form>
        )}
      </div>
    </div>
  );
}
