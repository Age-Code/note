/** 로그인 상태와 계정 동작 (자체 서버, 이메일 + 비밀번호) */
import { useEffect, useState } from 'react';
import { ApiError } from '../core/api';
import { startGoogleAppLogin, randomSecretWeb, sha256HexWeb, type GoogleAppLogin } from '../core/googleLogin';
import { openExternal } from '../desktop/bridge';
import { apiUrl, getSession, http, onSession, probeServer, setSession, type Session } from './server';
import { TwoFactorApi, isChallenge } from '../core/twofa';

export const twoFactorApi = new TwoFactorApi(http);

/** 로그인 2단계 코드를 묻는 화면 (TwoFactorPrompt가 등록). 맞는 코드로 세션을 받으면 돌려주고, 취소하면 null */
type Asker = (ticket: string) => Promise<Session | null>;
let asker: Asker | null = null;
export function setTwoFactorAsker(fn: Asker | null) {
  asker = fn;
}

/** 서버의 로그인 답: 세션이면 바로, 2단계 인증 표면 코드를 물어 세션으로 바꾼다 */
async function acceptLogin(r: unknown): Promise<Session | null> {
  if (isChallenge(r)) {
    if (!asker) throw new ApiError('2단계 인증 화면을 열 수 없습니다.', 0);
    const s = await asker(r.ticket);
    if (s) setSession(s);
    return s;
  }
  setSession(r as Session);
  return r as Session;
}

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
  await acceptLogin(await http('POST', '/api/auth/login', { email: email.trim(), password }));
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
  await acceptLogin(await http('POST', '/api/auth/reset/confirm', { token, password }));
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

/** 서버에 메일 서버(SMTP)가 설정돼 있는지 (/api/health의 mail) — 메일로 보내기 메뉴에 쓴다 */
export async function mailAvailable(): Promise<boolean> {
  try {
    const h = (await http('GET', '/api/health')) as { mail?: boolean } | null;
    return !!h?.mail;
  } catch {
    return false;
  }
}

/** 서버에 Google 로그인이 켜져 있는지 (/api/health의 google) */
export async function googleAvailable(): Promise<boolean> {
  try {
    const h = (await http('GET', '/api/health')) as { google?: boolean } | null;
    return !!h?.google;
  } catch {
    return false;
  }
}

/** 웹: 서버의 Google 로그인으로 이동한다. 돌아오면 ?google=done → finishGoogleWeb */
export function startGoogleWeb() {
  location.href = `${apiUrl()}/api/auth/google/start`;
}

export async function finishGoogleWeb() {
  await acceptLogin(await http('POST', '/api/auth/google/finish'));
}

/** 데스크톱: 기본 브라우저에서 Google 로그인하고, 끝나면 이 앱이 세션을 받는다 */
export async function startGoogleDesktop(): Promise<GoogleAppLogin> {
  const login = await startGoogleAppLogin({ baseUrl: apiUrl(), http, secret: randomSecretWeb(), sha256Hex: sha256HexWeb });
  await openExternal(login.url);
  const wait = login.wait;
  return {
    ...login,
    wait: async () => {
      const r = await wait();
      return r ? acceptLogin(r) : null;
    },
  };
}
