/**
 * 앱(데스크톱·휴대폰)의 Google 로그인: 기본 브라우저에서 로그인하고, 앱은 서버에 끝났는지 물어 세션을 받는다.
 * 앱이 만든 비밀(secret)의 sha256만 브라우저 주소에 실리고, 세션은 비밀을 가진 이 앱만 받을 수 있다.
 * 브라우저 확인 화면에 뜨는 4글자 코드(sha256 앞 4글자)를 앱에도 보여 줘, 남이 보낸 링크로 로그인되는 것을 막는다.
 */
import { ApiError, type Http } from './api';

export interface GoogleAppLogin {
  /** 기본 브라우저로 열 주소 */
  url: string;
  /** 브라우저 확인 화면과 같아야 하는 코드 */
  code: string;
  /** 로그인이 끝날 때까지 기다려 세션을 돌려준다. 취소하면 null */
  wait: () => Promise<unknown | null>;
  cancel: () => void;
}

export async function startGoogleAppLogin(opts: {
  baseUrl: string;
  http: Http;
  /** 32바이트 이상 무작위 문자열 */
  secret: string;
  sha256Hex: (s: string) => Promise<string>;
  intervalMs?: number;
  timeoutMs?: number;
}): Promise<GoogleAppLogin> {
  const hash = (await opts.sha256Hex(opts.secret)).toLowerCase();
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let wake: (() => void) | null = null;
  const sleep = (ms: number) =>
    new Promise<void>((r) => {
      wake = r;
      timer = setTimeout(r, ms);
    });
  return {
    url: `${opts.baseUrl}/api/auth/google/start?app=${hash}`,
    code: hash.slice(0, 4).toUpperCase(),
    cancel: () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      wake?.();
    },
    wait: async () => {
      const until = Date.now() + (opts.timeoutMs ?? 10 * 60_000);
      while (!cancelled && Date.now() < until) {
        try {
          const r = (await opts.http('POST', '/api/auth/google/poll', { secret: opts.secret })) as { pending?: boolean } | null;
          if (cancelled) return null;
          if (r && !r.pending) return r;
        } catch (e) {
          // 잠깐 연결이 끊긴 것은 다시 묻고, 서버가 준 오류(취소·가입 막힘 등)는 그대로 알린다
          if (!(e instanceof ApiError) || e.status !== 0) throw e;
        }
        await sleep(opts.intervalMs ?? 2000);
      }
      if (cancelled) return null;
      throw new ApiError('Google 로그인을 기다리다 시간이 지났습니다. 다시 시도하세요.', 408);
    },
  };
}

/** 웹 크립토로 sha256 (브라우저·데스크톱) */
export async function sha256HexWeb(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomSecretWeb(): string {
  const b = crypto.getRandomValues(new Uint8Array(32));
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/** 웹 화면이 돌아올 때 붙는 오류 문구(?google_error=) */
export const GOOGLE_ERROR_PARAM = 'google_error';
