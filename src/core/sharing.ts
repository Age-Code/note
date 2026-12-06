/**
 * 노트 공유 (구현 명세 ③ §6) — supabase/migrations/0002_sharing.sql의 함수를 감싼다.
 * 사람 초대: 보기(read) / 편집(modify) / 편집+초대(full). 링크: 링크 있는 누구나 보기(view) / 편집(edit).
 * 공유된 노트는 받은 쪽 기기에 저장하지 않고 열 때마다 서버에서 읽는다(온라인 전용).
 */
import { summarize } from './content';
import { normalizeNoteTitle } from './validate';
import type { Rpc } from './rpcServer';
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

const view = (n: SharedNoteView): SharedNoteView => ({ ...n, usn: Number(n.usn), updated: Number(n.updated), created: Number(n.created) });
const saved = (r: SaveResult): SaveResult => (r.ok ? { ok: true, usn: Number(r.usn) } : { ok: false, note: view(r.note) });

export class ShareApi {
  constructor(private rpc: Rpc) {}

  async info(owner: string, guid: Guid): Promise<ShareInfo> {
    return (await this.rpc('note_share_info', { p_owner: owner, p_guid: guid })) as ShareInfo;
  }
  async setLink(owner: string, guid: Guid, permission: LinkPermission | 'none'): Promise<string | null> {
    return (await this.rpc('note_share_link', { p_owner: owner, p_guid: guid, p_permission: permission })) as string | null;
  }
  async invite(owner: string, guid: Guid, email: string, permission: PersonPermission): Promise<void> {
    await this.rpc('note_share_invite', { p_owner: owner, p_guid: guid, p_email: email, p_permission: permission });
  }
  async remove(owner: string, guid: Guid, email: string): Promise<void> {
    await this.rpc('note_share_remove', { p_owner: owner, p_guid: guid, p_email: email });
  }
  async myShared(): Promise<Guid[]> {
    return (await this.rpc('note_my_shared', {})) as Guid[];
  }
  async sharedWithMe(): Promise<SharedListItem[]> {
    const r = (await this.rpc('note_shared_with_me', {})) as SharedListItem[];
    return r.map((x) => ({ ...x, updated: Number(x.updated) }));
  }
  async get(owner: string, guid: Guid): Promise<{ permission: Role; ownerEmail: string; note: SharedNoteView }> {
    const r = (await this.rpc('note_shared_get', { p_owner: owner, p_guid: guid })) as { permission: Role; ownerEmail: string; note: SharedNoteView };
    return { ...r, note: view(r.note) };
  }
  async save(owner: string, guid: Guid, patch: Record<string, unknown>, expectedUsn: number): Promise<SaveResult> {
    return saved((await this.rpc('note_shared_save', { p_owner: owner, p_guid: guid, p_patch: patch, p_expected_usn: expectedUsn })) as SaveResult);
  }
  async publicGet(token: string): Promise<{ permission: LinkPermission; note: SharedNoteView } | null> {
    const r = (await this.rpc('note_public_get', { p_token: token })) as { permission: LinkPermission; note: SharedNoteView } | null;
    return r && { ...r, note: view(r.note) };
  }
  async publicSave(token: string, patch: Record<string, unknown>, expectedUsn: number): Promise<SaveResult> {
    return saved((await this.rpc('note_public_save', { p_token: token, p_patch: patch, p_expected_usn: expectedUsn })) as SaveResult);
  }
}
