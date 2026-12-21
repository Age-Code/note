/**
 * 노트 공유 (구현 명세 ③ §6) — server/app/sharing.py의 REST API를 감싼다.
 * 사람 초대: 보기(read) / 편집(modify) / 편집+초대(full). 링크: 링크 있는 누구나 보기(view) / 편집(edit).
 * 공유된 노트는 받은 쪽 기기에 저장하지 않고 열 때마다 서버에서 읽는다(온라인 전용).
 */
import { summarize } from './content';
import { normalizeNoteTitle } from './validate';
import { ApiError, seg, type Http } from './api';
import type { Guid } from './types';

export type PersonPermission = 'read' | 'modify' | 'full';
export type LinkPermission = 'view' | 'edit';
export type Role = 'owner' | PersonPermission;

export const PERSON_LABEL: Record<PersonPermission, string> = { read: '보기 가능', modify: '편집 가능', full: '편집·초대 가능' };
export const LINK_LABEL: Record<LinkPermission | 'none', string> = { none: '초대한 사람만', view: '링크 있는 누구나 보기', edit: '링크 있는 누구나 편집' };

export interface ShareInfo {
  role: 'owner' | 'full';
  ownerEmail: string;
  link: { token: string; permission: LinkPermission } | null;
  people: { email: string; permission: PersonPermission }[];
}

export interface SharedNoteView {
  guid: Guid;
  title: string;
  content: unknown;
  updated: number;
  created: number;
  contentLength: number;
  lastEditedBy?: string | null;
  active: boolean;
  usn: number;
  /** 일기면 날짜·장소·날씨·사람·기분 (좌표는 서버가 뺀다) */
  diary?: import('./diary').DiaryInfo;
}

export interface SharedListItem {
  owner: string;
  ownerEmail: string;
  guid: Guid;
  permission: PersonPermission;
  title: string;
  updated: number;
  snippet: string;
}

export interface SharedNotebookItem {
  owner: string;
  ownerEmail: string;
  guid: Guid;
  permission: PersonPermission;
  name: string;
}

export interface SharedNotebookView {
  permission: Role;
  ownerEmail: string;
  name: string;
  notes: { guid: Guid; title: string; updated: number; snippet: string }[];
}

export type SaveResult = { ok: true; usn: number } | { ok: false; note: SharedNoteView };

/** 받은 사람이 고친 제목·본문을 서버에 보낼 모양으로 (검색용 평문·체크리스트 요약 포함) */
export function makePatch(change: { title?: string; content?: unknown }): Record<string, unknown> {
  const p: Record<string, unknown> = {};
  if (change.title !== undefined) p.title = normalizeNoteTitle(change.title);
  if (change.content !== undefined) Object.assign(p, { content: change.content, ...summarize(change.content) });
  return p;
}

export const canEdit = (r: Role | LinkPermission) => r === 'owner' || r === 'full' || r === 'modify' || r === 'edit';

export function shareUrl(token: string, origin = typeof location !== 'undefined' ? location.origin : '') {
  return `${origin}/?share=${encodeURIComponent(token)}`;
}

export class ShareApi {
  constructor(private http: Http) {}

  private note(owner: string, guid: Guid) {
    return `/api/notes/${seg(owner)}/${seg(guid)}`;
  }

  async info(owner: string, guid: Guid): Promise<ShareInfo> {
    return (await this.http('GET', `${this.note(owner, guid)}/share`)) as ShareInfo;
  }
  async setLink(owner: string, guid: Guid, permission: LinkPermission | 'none'): Promise<string | null> {
    return ((await this.http('PUT', `${this.note(owner, guid)}/share/link`, { permission })) as { token: string | null }).token;
  }
  async invite(owner: string, guid: Guid, email: string, permission: PersonPermission): Promise<void> {
    await this.http('PUT', `${this.note(owner, guid)}/share/people`, { email, permission });
  }
  async remove(owner: string, guid: Guid, email: string): Promise<void> {
    await this.http('DELETE', `${this.note(owner, guid)}/share/people?email=${seg(email)}`);
  }
  async myShared(): Promise<Guid[]> {
    return (await this.http('GET', '/api/shares/mine')) as Guid[];
  }
  async sharedWithMe(): Promise<SharedListItem[]> {
    return (await this.http('GET', '/api/shares/with-me')) as SharedListItem[];
  }
  async get(owner: string, guid: Guid): Promise<{ permission: Role; ownerEmail: string; note: SharedNoteView }> {
    return (await this.http('GET', this.note(owner, guid))) as { permission: Role; ownerEmail: string; note: SharedNoteView };
  }
  async save(owner: string, guid: Guid, patch: Record<string, unknown>, expectedUsn: number): Promise<SaveResult> {
    return (await this.http('PUT', this.note(owner, guid), { patch, expectedUsn })) as SaveResult;
  }

  // ── 노트북 공유 (사람 초대만, 링크 없음) ──
  private nb(owner: string, guid: Guid) {
    return `/api/notebooks/${seg(owner)}/${seg(guid)}`;
  }
  async notebookInfo(owner: string, guid: Guid): Promise<ShareInfo> {
    return (await this.http('GET', `${this.nb(owner, guid)}/share`)) as ShareInfo;
  }
  async notebookInvite(owner: string, guid: Guid, email: string, permission: PersonPermission): Promise<void> {
    await this.http('PUT', `${this.nb(owner, guid)}/share/people`, { email, permission });
  }
  async notebookRemove(owner: string, guid: Guid, email: string): Promise<void> {
    await this.http('DELETE', `${this.nb(owner, guid)}/share/people?email=${seg(email)}`);
  }
  async mySharedNotebooks(): Promise<Guid[]> {
    return (await this.http('GET', '/api/shares/mine-notebooks')) as Guid[];
  }
  async notebooksWithMe(): Promise<SharedNotebookItem[]> {
    return (await this.http('GET', '/api/shares/notebooks-with-me')) as SharedNotebookItem[];
  }
  async notebook(owner: string, guid: Guid): Promise<SharedNotebookView> {
    return (await this.http('GET', this.nb(owner, guid))) as SharedNotebookView;
  }
  /** 공유받은 노트북에 새 노트 (노트북 주인의 계정에 생긴다) */
  async createInNotebook(owner: string, notebook: Guid, guid: Guid, title = ''): Promise<{ guid: Guid; usn: number }> {
    return (await this.http('POST', `${this.nb(owner, notebook)}/notes`, { guid, title })) as { guid: Guid; usn: number };
  }

  /** 링크가 없거나 꺼졌으면 null */
  async publicGet(token: string): Promise<{ permission: LinkPermission; note: SharedNoteView } | null> {
    try {
      return (await this.http('GET', `/api/public/${seg(token)}`)) as { permission: LinkPermission; note: SharedNoteView };
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }
  async publicSave(token: string, patch: Record<string, unknown>, expectedUsn: number): Promise<SaveResult> {
    return (await this.http('PUT', `/api/public/${seg(token)}`, { patch, expectedUsn })) as SaveResult;
  }
}
