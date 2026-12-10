/** 2단계 인증(인증 앱 6자리 코드) — server/app/twofa.py. 웹·데스크톱·휴대폰이 같이 쓴다. */
import type { Http } from './api';

/** 비밀번호·Google 로그인 1단계 뒤 서버가 세션 대신 주는 것 */
export interface TwoFactorChallenge {
  twoFactor: true;
  ticket: string;
}

export const isChallenge = (r: unknown): r is TwoFactorChallenge => !!r && typeof r === 'object' && (r as TwoFactorChallenge).twoFactor === true && typeof (r as TwoFactorChallenge).ticket === 'string';

export interface TwoFactorStatus {
  enabled: boolean;
  recoveryLeft: number;
  /** 켜기 전 본인 확인: 있으면 비밀번호, 없으면(Google로만 만든 계정) 메일 코드. 옛 서버는 안 보내서 undefined */
  hasPassword?: boolean;
}

/** 켜기 전 본인 확인 */
export interface TwoFactorReauth {
  password?: string;
  emailCode?: string;
}

export class TwoFactorApi {
  constructor(private http: Http) {}
  status() {
    return this.http('GET', '/api/auth/2fa') as Promise<TwoFactorStatus>;
  }
  /** 본인 확인 뒤 새 비밀 키 (아직 꺼짐). uri는 QR로 찍거나 휴대폰에서 바로 열어 인증 앱에 넣는다 */
  setup(re: TwoFactorReauth = {}) {
    return this.http('POST', '/api/auth/2fa/setup', re) as Promise<{ secret: string; uri: string }>;
  }
  /** 비밀번호 없는 계정: 본인 확인 코드를 계정 메일로 받기 */
  async emailCode(): Promise<void> {
    await this.http('POST', '/api/ai/account/email-code');
  }
  enable(code: string) {
    return this.http('POST', '/api/auth/2fa/enable', { code }) as Promise<{ enabled: true; recoveryCodes: string[] }>;
  }
  disable(code: string) {
    return this.http('POST', '/api/auth/2fa/disable', { code }) as Promise<{ enabled: false }>;
  }
  /** 로그인 2단계 → 세션 */
  verify<S>(ticket: string, code: string) {
    return this.http('POST', '/api/auth/login/2fa', { ticket, code }) as Promise<S>;
  }
}

/** 비밀 키를 4자씩 끊어 보이기 (직접 입력할 때) */
export const groupSecret = (s: string) => s.replace(/(.{4})/g, '$1 ').trim();
