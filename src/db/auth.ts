/** 로그인 상태와 계정 동작 (Supabase Auth, 이메일 + 비밀번호) */
import { useEffect, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import { supabase } from './supabase';

export interface AuthState {
  configured: boolean;
  loading: boolean;
  session: Session | null;
  /** 비밀번호 재설정 메일의 링크로 들어온 상태 */
  recovery: boolean;
}

export function useAuth(): AuthState & { endRecovery(): void } {
  const [state, setState] = useState<AuthState>({ configured: !!supabase, loading: !!supabase, session: null, recovery: false });
  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getSession().then(({ data }) => setState((s) => ({ ...s, loading: false, session: data.session })));
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      setState((s) => ({ ...s, loading: false, session, recovery: event === 'PASSWORD_RECOVERY' ? true : s.recovery }));
    });
    return () => data.subscription.unsubscribe();
  }, []);
  return { ...state, endRecovery: () => setState((s) => ({ ...s, recovery: false })) };
}

/** Supabase 오류 문구를 화면용 한국어로 */
export function authMessage(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  const m = raw.toLowerCase();
  if (m.includes('invalid login credentials')) return '이메일 또는 비밀번호가 맞지 않습니다.';
  if (m.includes('email not confirmed')) return '이메일 인증이 아직 안 됐습니다. 받은 편지함의 확인 메일을 열어 주세요.';
  if (m.includes('already registered') || m.includes('already been registered')) return '이미 가입된 이메일입니다. 로그인하세요.';
  if (m.includes('password should be') || m.includes('weak password')) return '비밀번호가 너무 약합니다. 6자 이상으로 정해 주세요.';
  if (m.includes('rate limit') || m.includes('security purposes')) return '요청이 너무 잦습니다. 잠시 뒤 다시 시도하세요.';
  if (m.includes('invalid email') || m.includes('unable to validate email')) return '이메일 주소 형식을 확인하세요.';
  if (m.includes('same password') || m.includes('different from the old')) return '이전과 다른 비밀번호를 정해 주세요.';
  if (m.includes('failed to fetch') || m.includes('network')) return '서버에 연결하지 못했습니다. 인터넷 연결을 확인하세요.';
  if (m.includes('signups not allowed') || m.includes('signup is disabled')) return '지금은 새 가입을 받지 않습니다.';
  return raw;
}

function client() {
  if (!supabase) throw new Error('서버가 설정되지 않았습니다.');
  return supabase;
}

export async function signIn(email: string, password: string) {
  const { error } = await client().auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw error;
}

/** 가입. 이메일 확인을 켜 둔 프로젝트면 session 없이 돌아온다. */
export async function signUp(email: string, password: string): Promise<{ needsConfirm: boolean }> {
  const { data, error } = await client().auth.signUp({ email: email.trim(), password, options: { emailRedirectTo: window.location.origin } });
  if (error) throw error;
  return { needsConfirm: !data.session };
}

export async function sendPasswordReset(email: string) {
  const { error } = await client().auth.resetPasswordForEmail(email.trim(), { redirectTo: window.location.origin });
  if (error) throw error;
}

export async function updatePassword(password: string) {
  const { error } = await client().auth.updateUser({ password });
  if (error) throw error;
}

export async function signOut() {
  const { error } = await client().auth.signOut();
  if (error) throw error;
}
