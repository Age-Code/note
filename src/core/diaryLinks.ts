/**
 * 일기 공유 링크 (server/app/diarylinks.py). 웹·휴대폰이 같이 쓴다.
 */
import { type Http, seg } from './api';

export interface DiaryLinkInfo { token: string; title: string; count: number; password: boolean; hideLocation: boolean; created: number; expires: number | null }
export interface DiaryLinkInput { title: string; guids: string[]; password?: string; hideLocation?: boolean; expiresDays?: number | null }

/** 링크 하나에 담는 일기 수 (서버 diarylinks.MAX_ENTRIES) */
export const MAX_LINK_ENTRIES = 1000;
export const LINK_EXPIRY: { days: number | null; label: string }[] = [
  { days: null, label: '기한 없음' }, { days: 7, label: '7일' }, { days: 30, label: '30일' }, { days: 365, label: '1년' },
];

export class DiaryLinkApi {
  constructor(private http: Http) {}
  async create(o: DiaryLinkInput): Promise<{ token: string; count: number }> {
    if (o.guids.length > MAX_LINK_ENTRIES) throw new Error(`링크 하나에 일기 ${MAX_LINK_ENTRIES.toLocaleString('ko-KR')}개까지 담을 수 있습니다. 기간을 나눠 주세요.`);
    return (await this.http('POST', '/api/diary/links', o)) as { token: string; count: number };
  }
  async list(): Promise<DiaryLinkInfo[]> {
    return ((await this.http('GET', '/api/diary/links')) as { links: DiaryLinkInfo[] }).links;
  }
  async remove(token: string): Promise<void> {
    await this.http('DELETE', `/api/diary/links/${seg(token)}`);
  }
}

/** 받은 사람이 여는 주소 (웹 화면의 ?diary=) */
export const diaryLinkUrl = (origin: string, token: string) => `${origin.replace(/\/+$/, '')}/?diary=${encodeURIComponent(token)}`;

/** 만든 링크 한 줄 설명: '3개 · 🔒 · 위치 숨김 · 2027. 1. 1.까지' */
export const linkNote = (l: DiaryLinkInfo, now = Date.now()): string =>
  [`${l.count}개`, l.password ? '🔒' : '', l.hideLocation ? '위치 숨김' : '', l.expires ? (l.expires < now ? '기한 지남' : `${new Date(l.expires).toLocaleDateString('ko-KR')}까지`) : ''].filter(Boolean).join(' · ');
