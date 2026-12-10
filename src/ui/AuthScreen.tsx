import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { authMessage, finishPasswordReset, googleAvailable, sendPasswordReset, signIn, signUp, startGoogleDesktop, startGoogleWeb } from '../db/auth';
import type { GoogleAppLogin } from '../core/googleLogin';
import { LIMITS } from '../core/limits';
import { isDesktop } from '../desktop/platform';

type Mode = 'signin' | 'signup' | 'reset' | 'newPassword';

/** 로그인 · 가입 · 비밀번호 재설정 화면 */
export function AuthScreen({
  initial = 'signin',
  resetToken,
  onGuest,
  onDone,
  onNotice,
  footer,
  title,
}: {
  /** 첫 화면(로그인) 제목을 바꿀 때 (계정 추가) */
  title?: string;
  initial?: Mode;
  /** 재설정 메일 링크의 토큰 (newPassword 모드) */
  resetToken?: string;
  onGuest?: () => void;
  onDone?: () => void;
  /** 화면이 바뀐 뒤에도 보여 줄 안내 (토스트) */
  onNotice?: (text: string) => void;
  /** 맨 아래 덧붙일 것 (데스크톱: 서버 주소·바꾸기) */
  footer?: ReactNode;
}) {
  const [mode, setMode] = useState<Mode>(initial);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [google, setGoogle] = useState(false);
  /** 데스크톱: 브라우저에서 Google 로그인을 기다리는 중 (확인 코드) */
  const [waiting, setWaiting] = useState<string | null>(null);
  const pending = useRef<GoogleAppLogin | null>(null);
  useEffect(() => {
    let alive = true;
    void googleAvailable().then((v) => alive && setGoogle(v));
    return () => {
      alive = false;
      pending.current?.cancel();
    };
  }, []);

  const withGoogle = async () => {
    setError(null);
    setInfo(null);
    if (!isDesktop) return startGoogleWeb();
    pending.current?.cancel();
    try {
      const login = await startGoogleDesktop();
      pending.current = login;
      setWaiting(login.code);
      await login.wait();
    } catch (err) {
      setError(authMessage(err));
    } finally {
      setWaiting(null);
    }
  };
  const cancelGoogle = () => {
    pending.current?.cancel();
    pending.current = null;
    setWaiting(null);
  };

  const go = (m: Mode) => {
    setMode(m);
    setError(null);
    setInfo(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    // 길이 규칙은 새로 정하는 비밀번호에만. 로그인에 걸면 예전 규칙(6자)으로 만든 계정이 못 들어온다.
    if ((mode === 'signup' || mode === 'newPassword') && (password.length < LIMITS.PASSWORD_MIN || password.length > LIMITS.PASSWORD_MAX)) {
      setError(`비밀번호는 ${LIMITS.PASSWORD_MIN}~${LIMITS.PASSWORD_MAX}자로 정해 주세요.`);
      return;
    }
    setBusy(true);
    try {
      if (mode === 'signin') await signIn(email, password);
      else if (mode === 'signup') {
        const { needsConfirm } = await signUp(email, password);
        if (needsConfirm) onNotice?.(`${email.trim()}로 확인 메일을 보냈습니다. 메일의 링크를 누르면 다른 사람이 공유한 노트도 받을 수 있습니다.`);
      } else if (mode === 'reset') {
        await sendPasswordReset(email);
        setInfo('비밀번호 재설정 메일을 보냈습니다. 메일의 링크를 누르면 새 비밀번호를 정하는 화면이 열립니다.');
      } else {
        await finishPasswordReset(resetToken ?? '', password);
        onDone?.();
      }
    } catch (err) {
      setError(authMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const titles: Record<Mode, string> = {
    signin: 'note에 로그인',
    signup: '계정 만들기',
    reset: '비밀번호 재설정',
    newPassword: '새 비밀번호 정하기',
  };
  const subtitles: Record<Mode, string> = {
    signin: '로그인하면 노트가 서버에 저장되고 다른 기기와 맞춰집니다.',
    signup: '이메일과 비밀번호만 있으면 됩니다.',
    reset: '가입한 이메일로 재설정 링크를 보내 드립니다.',
    newPassword: '앞으로 로그인할 때 쓸 비밀번호를 입력하세요.',
  };
  const button: Record<Mode, string> = { signin: '로그인', signup: '가입하기', reset: '재설정 메일 보내기', newPassword: '비밀번호 바꾸기' };

  return (
    <div className="flex h-full items-center justify-center bg-app px-4">
      <div className="w-full max-w-[380px]">
        <div className="mb-8 flex flex-col items-center gap-3">
          <img src="/logo.svg" alt="" className="h-12 w-12" />
          <h1 className="text-[22px] font-semibold tracking-tight text-ink">{title && mode === 'signin' ? title : titles[mode]}</h1>
          <p className="text-center text-[13px] leading-5 text-ink-2">{subtitles[mode]}</p>
        </div>

        <form onSubmit={submit} className="flex flex-col gap-3 rounded-xl bg-panel p-6 shadow-pop">
          {mode !== 'newPassword' && (
            <Field label="이메일">
              <input type="email" required autoFocus autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} className={inputCls} placeholder="you@example.com" />
            </Field>
          )}
          {mode !== 'reset' && (
            <Field label={mode === 'newPassword' ? '새 비밀번호' : '비밀번호'}>
              <input
                type="password"
                required
                autoFocus={mode === 'newPassword'}
                autoComplete={mode === 'signin' ? 'current-password' : 'new-password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className={inputCls}
                placeholder={mode === 'signin' ? '' : `${LIMITS.PASSWORD_MIN}자 이상`}
              />
            </Field>
          )}

          {error && <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-[13px] leading-5 text-danger">{error}</p>}
          {info && <p role="status" className="rounded-md bg-accent/10 px-3 py-2 text-[13px] leading-5 text-ink">{info}</p>}

          <button type="submit" disabled={busy} className="mt-1 flex h-10 items-center justify-center gap-2 rounded-full bg-primary text-[14px] font-semibold text-on-primary hover:brightness-105 disabled:opacity-60">
            {busy && <Loader2 size={16} className="animate-spin" />}
            {button[mode]}
          </button>

          {google && (mode === 'signin' || mode === 'signup') && (
            <>
              <div className="my-1 flex items-center gap-3 text-[12px] text-ink-3">
                <span className="h-px flex-1 bg-line" />
                또는
                <span className="h-px flex-1 bg-line" />
              </div>
              {waiting ? (
                <div role="status" className="flex flex-col items-center gap-1 rounded-lg border border-line px-3 py-3 text-center text-[13px] leading-5 text-ink-2">
                  <span>브라우저에서 Google 로그인을 마쳐 주세요. 확인 화면의 코드가 같은지 보세요.</span>
                  <span className="font-mono text-[22px] font-bold tracking-[0.3em] text-ink">{waiting}</span>
                  <button type="button" onClick={cancelGoogle} className="text-[13px] font-semibold text-link hover:underline">
                    취소
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={withGoogle}
                  className="flex h-10 items-center justify-center gap-2 rounded-full border border-line bg-editor text-[14px] font-semibold text-ink hover:bg-surface"
                >
                  <GoogleMark />
                  Google로 계속하기
                </button>
              )}
            </>
          )}

          {mode === 'signin' && (
            <button type="button" onClick={() => go('reset')} className="self-center text-[13px] text-ink-2 hover:text-ink">
              비밀번호를 잊으셨나요?
            </button>
          )}
        </form>

        <div className="mt-5 flex flex-col items-center gap-2 text-[13px] text-ink-2">
          {mode === 'signin' && (
            <p>
              계정이 없나요?{' '}
              <button onClick={() => go('signup')} className="font-semibold text-link hover:underline">계정 만들기</button>
            </p>
          )}
          {(mode === 'signup' || mode === 'reset') && (
            <button onClick={() => go('signin')} className="font-semibold text-link hover:underline">로그인으로 돌아가기</button>
          )}
          {onGuest && mode !== 'newPassword' && (
            <button onClick={onGuest} className="mt-3 text-ink-3 hover:text-ink-2">
              로그인 없이 {isDesktop ? '이 컴퓨터' : '이 브라우저'}에서만 쓰기
            </button>
          )}
          {footer}
        </div>
      </div>
    </div>
  );
}

const inputCls = 'h-10 w-full rounded-lg border border-line bg-editor px-3 text-[14px] text-ink outline-none placeholder:text-ink-3 focus:border-accent';

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5">
      <span className="text-[12px] font-medium text-ink-2">{label}</span>
      {children}
    </label>
  );
}

function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  );
}
