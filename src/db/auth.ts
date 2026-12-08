/** 로그인 상태와 계정 동작 (자체 서버, 이메일 + 비밀번호) */
import { useEffect, useState } from 'react';
import { ApiError } from '../core/api';
import { getSession, http, onSession, probeServer, setSession, type Session } from './server';

export interface AuthState {
  /** 서버가 있어 로그인할 수 있음 */
  configured: boolean;
  loading: boolean;
  session: Session | null;
}

export function useAuth(): AuthState {
  const [session, set] = useState<Session | null>(getSession);
  // 로그인해 둔 기기는 서버에 닿지 않아도(오프라인) 바로 연다
  const [configured, setConfigured] = useState<boolean | null>(getSession() ? true : null);
  useEffect(() => onSession(set), []);
  useEffect(() => {
    if (configured === null) void probeServer().then(setConfigured);
  }, [configured]);
  // 이메일 확인 여부 등 계정 정보 새로 고침 (오프라인이면 조용히 넘어감)
  const token = session?.token;
  useEffect(() => {
    if (!token) return;
    http('GET', '/api/auth/me').then(
      (user) => {
        const cur = getSession();
        if (cur?.token === token) setSession({ ...cur, user: user as Session['user'] });
      },
      () => undefined,
    );
  }, [token]);
  return { configured: !!configured, loading: configured === null, session };
}

/** 서버 오류를 화면용 문구로 (서버가 이미 한국어로 답한다) */
export function authMessage(e: unknown): string {
  if (e instanceof ApiError) return e.message;
  return e instanceof Error ? e.message : String(e);
}

export async function signIn(email: string, password: string) {
  setSession((await http('POST', '/api/auth/login', { email: email.trim(), password })) as Session);
}

/** 가입하면 바로 로그인된다. 이메일 확인 전이면 공유만 받을 수 없다. */
export async function signUp(email: string, password: string): Promise<{ needsConfirm: boolean }> {
  const s = (await http('POST', '/api/auth/signup', { email: email.trim(), password })) as Session;
  setSession(s);
  return { needsConfirm: !s.user.emailConfirmed };
}

export async function sendPasswordReset(email: string) {
  await http('POST', '/api/auth/reset', { email: email.trim() });
}

/** 재설정 메일 링크(?reset=…)로 들어와 새 비밀번호를 정한다. 성공하면 로그인된다. */
export async function finishPasswordReset(token: string, password: string) {
  setSession((await http('POST', '/api/auth/reset/confirm', { token, password })) as Session);
}

/** 확인 메일 링크(?confirm=…) */
export async function confirmEmail(token: string): Promise<string> {
  const r = (await http('POST', '/api/auth/confirm', { token })) as { email: string };
  const cur = getSession();
  if (cur && cur.user.email === r.email) setSession({ ...cur, user: { ...cur.user, emailConfirmed: true } });
  return r.email;
}

export async function resendConfirm() {
  await http('POST', '/api/auth/confirm/resend');
}

/** 서버 세션을 끊고 이 기기의 로그인 정보를 지운다. 서버에 닿지 않아도 이 기기에서는 로그아웃된다. */
export async function signOut() {
  try {
    await http('POST', '/api/auth/logout');
  } catch {
    // 오프라인이거나 이미 만료됨
  }
  setSession(null);
}
