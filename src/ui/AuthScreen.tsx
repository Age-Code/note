import { useState, type FormEvent, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { authMessage, finishPasswordReset, sendPasswordReset, signIn, signUp } from '../db/auth';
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
}: {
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

  const go = (m: Mode) => {
    setMode(m);
    setError(null);
    setInfo(null);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (mode !== 'reset' && (password.length < LIMITS.PASSWORD_MIN || password.length > LIMITS.PASSWORD_MAX)) {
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
          <h1 className="text-[22px] font-semibold tracking-tight text-ink">{titles[mode]}</h1>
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
