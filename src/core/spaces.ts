/**
 * 스페이스 (server/app/spaces.py): 여러 사람이 같이 쓰는 공간.
 * 멤버·노트북·고정 노트·설명을 서버에 두고, 넣은 노트북은 멤버 모두에게 멤버 권한으로 열린다(온라인 전용).
 */
import { seg, type Http } from './api';
import type { PersonPermission } from './sharing';
import type { Guid } from './types';

export type SpaceRole = 'owner' | PersonPermission;

export interface SpaceSummary {
  id: string;
  name: string;
  description: string;
  ownerEmail: string;
  role: SpaceRole;
  members: number;
  notebooks: number;
  updated: number;
}

export interface SpaceNoteItem {
  owner: string;
  guid: Guid;
  title: string;
  snippet: string;
  updated: number;
  notebook?: string;
  editedBy?: string | null;
}

export interface SpaceDetail {
  id: string;
  name: string;
  description: string;
  role: SpaceRole;
  ownerEmail: string;
  members: { email: string; role: SpaceRole }[];
  notebooks: { owner: string; guid: Guid; name: string; ownerEmail: string; notes: number; mine: boolean }[];
  pins: SpaceNoteItem[];
  recent: SpaceNoteItem[];
}

export const SPACE_ROLE_LABEL: Record<SpaceRole, string> = { owner: '만든 사람', read: '보기', modify: '편집', full: '관리' };

export const canManageSpace = (r: SpaceRole) => r === 'owner' || r === 'full';
export const canEditSpace = (r: SpaceRole) => r !== 'read';

export class SpacesApi {
  constructor(private http: Http) {}
  private p(id: string) {
    return `/api/spaces/${seg(id)}`;
  }
  async list(): Promise<SpaceSummary[]> {
    return (await this.http('GET', '/api/spaces')) as SpaceSummary[];
  }
  async create(name: string, description = ''): Promise<SpaceSummary> {
    return (await this.http('POST', '/api/spaces', { name, description })) as SpaceSummary;
  }
  async get(id: string): Promise<SpaceDetail> {
    return (await this.http('GET', this.p(id))) as SpaceDetail;
  }
  async update(id: string, patch: { name?: string; description?: string }): Promise<void> {
    await this.http('PATCH', this.p(id), patch);
  }
  async remove(id: string): Promise<void> {
    await this.http('DELETE', this.p(id));
  }
  async setMember(id: string, email: string, role: PersonPermission): Promise<void> {
    await this.http('PUT', `${this.p(id)}/members`, { email, role });
  }
  async removeMember(id: string, email: string): Promise<void> {
    await this.http('DELETE', `${this.p(id)}/members?email=${seg(email)}`);
  }
  async addNotebook(id: string, owner: string, guid: Guid): Promise<void> {
    await this.http('POST', `${this.p(id)}/notebooks`, { owner, guid });
  }
  async removeNotebook(id: string, owner: string, guid: Guid): Promise<void> {
    await this.http('DELETE', `${this.p(id)}/notebooks?owner=${seg(owner)}&guid=${seg(guid)}`);
  }
  async pin(id: string, owner: string, guid: Guid): Promise<void> {
    await this.http('POST', `${this.p(id)}/pins`, { owner, guid });
  }
  async unpin(id: string, owner: string, guid: Guid): Promise<void> {
    await this.http('DELETE', `${this.p(id)}/pins?owner=${seg(owner)}&guid=${seg(guid)}`);
  }
}
