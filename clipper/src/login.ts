/**
 * 클리퍼 로그인 상태 (팝업·배경이 함께 씀)
 * - 비밀번호 로그인: 팝업이 바로 서버에 묻는다.
 * - Google 로그인: 팝업은 새 탭을 열자마자 닫히므로, 끝났는지 묻는 일은 배경(서비스 워커)이 한다.
 *   앱(데스크톱·휴대폰)과 같은 방식(/api/auth/google/start?app=… → /poll)이라 서버에 따로 등록할 주소가 없다.
 * - 2단계 인증이 켜진 계정은 서버가 표(ticket)를 주고, 팝업이 6자리 코드를 받아 마저 로그인한다.
 * 진행 중 상태는 chrome.storage.session(브라우저를 닫으면 사라짐)에 둔다. 비밀(secret)도 디스크에 남지 않는다.
 */
import { ApiError, createHttp } from '../../src/core/api';
import { normalizeServerUrl } from '../../src/core/clip';
import { saveSettings } from './settings';

export type LoginState =
  | { kind: 'google'; serverUrl: string; secret: string; code: string; tabId?: number; until: number }
  | { kind: 'twofa'; serverUrl: string; ticket: string }
  | { kind: 'error'; message: string };

const KEY = 'login';

export async function getLogin(): Promise<LoginState | null> {
  const got = await chrome.storage.session.get(KEY);
  return (got[KEY] as LoginState | undefined) ?? null;
}
export async function setLogin(s: LoginState | null): Promise<void> {
  if (s) await chrome.storage.session.set({ [KEY]: s });
  else await chrome.storage.session.remove(KEY);
}

export interface Health {
  app?: string;
  google?: boolean;
  signup?: boolean;
}

/** note 서버인지 확인한다. 아니면(또는 연결 실패) null */
export async function probe(server: string, timeoutMs = 6000): Promise<Health | null> {
  const url = normalizeServerUrl(server);
  if (!url) return null;
  try {
    const h = (await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(timeoutMs) }).then((r) => r.json())) as Health;
    return h?.app === 'note' ? h : null;
  } catch {
    return null;
  }
}

type LoginOut = { token?: string; user?: { email: string }; twoFactor?: boolean; ticket?: string };

/** 로그인 응답 처리: 세션이면 저장하고 'done', 2단계 인증이 필요하면 상태를 남기고 'twofa' */
export async function finishLogin(serverUrl: string, r: unknown): Promise<'done' | 'twofa'> {
  const o = (r ?? {}) as LoginOut;
  if (o.twoFactor && o.ticket) {
    await setLogin({ kind: 'twofa', serverUrl, ticket: o.ticket });
    return 'twofa';
  }
  if (!o.token || !o.user) throw new Error('서버 응답을 이해하지 못했습니다.');
  await saveSettings({ serverUrl, token: o.token, email: o.user.email });
  await setLogin(null);
  return 'done';
}

/** 2단계 인증 코드로 마저 로그인 */
export async function verifyTwoFactor(st: Extract<LoginState, { kind: 'twofa' }>, code: string): Promise<'done' | 'twofa'> {
  try {
    const r = await createHttp({ baseUrl: st.serverUrl })('POST', '/api/auth/login/2fa', { ticket: st.ticket, code: code.replace(/\s/g, '') });
    return await finishLogin(st.serverUrl, r);
  } catch (e) {
    // 표가 끝났으면(시간 지남·너무 많이 틀림) 처음부터
    if (e instanceof ApiError && e.status === 401) await setLogin(null);
    throw e;
  }
}
