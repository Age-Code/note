/**
 * 구글·아웃룩 캘린더 양방향 연결 (server/app/calsync.py).
 * 연결은 브라우저에서 제공자 로그인 → 서버 확인 화면에서 '연결하기'로 끝나고, 그 뒤로는 서버가 주기적으로 맞춘다.
 * 가져온 일정은 CalEvent.external에 어느 연결에서 왔는지 남는다.
 */
import { seg, type Http } from './api';

export type CalProvider = 'google' | 'microsoft';

export interface CalAccount {
  id: string;
  provider: CalProvider;
  label: string;
  email: string;
  /** note에서 새로 만든 일정을 이 캘린더로 보낸다 (한 계정만) */
  pushNew: boolean;
  lastSync: number | null;
  lastError: string | null;
  tz: string;
}

export interface CalSyncState {
  providers: Record<CalProvider, boolean>;
  accounts: CalAccount[];
}

export const PROVIDER_LABEL: Record<CalProvider, string> = { google: '구글 캘린더', microsoft: '아웃룩 캘린더' };

export class CalSyncApi {
  constructor(private http: Http) {}
  async list(): Promise<CalSyncState> {
    return (await this.http('GET', '/api/calsync')) as CalSyncState;
  }
  /** 브라우저로 열 제공자 로그인 주소 */
  async start(provider: CalProvider, tz: string): Promise<string> {
    return ((await this.http('POST', '/api/calsync/start', { provider, tz })) as { url: string }).url;
  }
  async sync(id: string): Promise<{ pulled: number; pushed: number; deleted: number }> {
    return (await this.http('POST', `/api/calsync/${seg(id)}/sync`)) as { pulled: number; pushed: number; deleted: number };
  }
  async setPushNew(id: string, pushNew: boolean): Promise<void> {
    await this.http('PATCH', `/api/calsync/${seg(id)}`, { pushNew });
  }
  /** keep=false면 이 캘린더에서 가져온 일정도 note에서 지운다 */
  async disconnect(id: string, keep: boolean): Promise<void> {
    await this.http('DELETE', `/api/calsync/${seg(id)}?keep=${keep ? 1 : 0}`);
  }
}

/** 마지막으로 맞춘 때를 사람 말로 */
export function syncedAgo(ms: number | null, now = Date.now()): string {
  if (!ms) return '아직 맞추지 않음';
  const m = Math.round((now - ms) / 60_000);
  if (m < 1) return '방금 맞춤';
  if (m < 60) return `${m}분 전에 맞춤`;
  const hr = Math.round(m / 60);
  if (hr < 24) return `${hr}시간 전에 맞춤`;
  return `${Math.round(hr / 24)}일 전에 맞춤`;
}
