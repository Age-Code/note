/**
 * 노트 기록 — server/app/versions.py를 감싼다.
 * 서버가 노트를 덮어쓸 때 이전 내용을 남기고(같은 노트는 10분 간격), 화면은 목록·미리보기·되돌리기를 한다.
 * 되돌리기는 그 버전의 제목·본문으로 평소처럼 저장하는 것이라 되돌리기 전 내용도 기록에 남는다.
 */
import { seg, type Http } from './api';
import type { ResourceRef } from './files';
import type { Guid } from './types';

export interface VersionItem {
  id: number;
  /** 서버가 이 버전을 남긴 때 (= 다음 변경이 들어온 때) */
  savedAt: number;
  /** 이 버전 내용의 마지막 수정 시각 */
  updated: number | null;
  title: string;
  contentLength: number;
}

export interface Version extends Omit<VersionItem, 'contentLength'> {
  content: unknown;
  contentText: string;
  resources: ResourceRef[];
}

export class HistoryApi {
  constructor(private http: Http) {}
  private base(owner: string, guid: Guid) {
    return `/api/notes/${seg(owner)}/${seg(guid)}/versions`;
  }
  async list(owner: string, guid: Guid): Promise<VersionItem[]> {
    return (await this.http('GET', this.base(owner, guid))) as VersionItem[];
  }
  async get(owner: string, guid: Guid, id: number): Promise<Version> {
    return (await this.http('GET', `${this.base(owner, guid)}/${id}`)) as Version;
  }
}
