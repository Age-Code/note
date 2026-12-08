/**
 * 서버 동기화 어댑터 — server/app/sync.py의 REST API 4개를 SyncServer 인터페이스로 감싼다.
 */
import { seg, type Http } from './api';
import { ENTITY_KINDS, type EntityKind, type Guid } from './types';
import type { AnyEntity, SyncChunk, SyncServer, SyncState, UploadResult } from './sync';

export class HttpSyncServer implements SyncServer {
  constructor(private http: Http) {}

  async getSyncState(): Promise<SyncState> {
    return (await this.http('GET', '/api/sync/state')) as SyncState;
  }

  async getSyncChunk(afterUSN: number, maxEntries: number): Promise<SyncChunk> {
    return (await this.http('GET', `/api/sync/chunk?afterUsn=${afterUSN}&maxEntries=${maxEntries}&kinds=${ENTITY_KINDS.join(',')}`)) as SyncChunk;
  }

  async upload(kind: EntityKind, entity: AnyEntity, expectedUsn: number): Promise<UploadResult> {
    const { usn: _usn, dirty: _dirty, ...data } = entity;
    return (await this.http('PUT', `/api/sync/${kind}/${seg(entity.guid)}`, { entity: data, expectedUsn })) as UploadResult;
  }

  async expunge(kind: EntityKind, guid: Guid): Promise<number> {
    return ((await this.http('DELETE', `/api/sync/${kind}/${seg(guid)}`)) as { usn: number }).usn;
  }
}
