/**
 * 서버 동기화 어댑터 — supabase/migrations/0001_sync.sql의 함수 4개를 SyncServer 인터페이스로 감싼다.
 * rpc 호출 방식만 주입받으므로 브라우저에서는 supabase-js, 테스트에서는 Postgres 직접 연결로 같은 코드를 돌린다.
 */
import type { EntityKind, Guid } from './types';
import type { AnyEntity, SyncChunk, SyncServer, SyncState, UploadResult } from './sync';

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export class RpcSyncServer implements SyncServer {
  constructor(private rpc: Rpc) {}

  async getSyncState(): Promise<SyncState> {
    const r = (await this.rpc('note_sync_state', {})) as SyncState;
    return { currentTime: Number(r.currentTime), fullSyncBefore: Number(r.fullSyncBefore), updateCount: Number(r.updateCount) };
  }

  async getSyncChunk(afterUSN: number, maxEntries: number): Promise<SyncChunk> {
    const r = (await this.rpc('note_sync_chunk', { after_usn: afterUSN, max_entries: maxEntries })) as SyncChunk;
    return {
      chunkHighUSN: Number(r.chunkHighUSN),
      updateCount: Number(r.updateCount),
      items: r.items,
      expunged: r.expunged.map((e) => ({ ...e, usn: Number(e.usn) })),
    };
  }

  async upload(kind: EntityKind, entity: AnyEntity, expectedUsn: number): Promise<UploadResult> {
    const { usn: _usn, dirty: _dirty, ...data } = entity;
    const r = (await this.rpc('note_upload', { p_kind: kind, p_entity: data, p_expected_usn: expectedUsn })) as UploadResult;
    return r.ok ? { ok: true, usn: Number(r.usn) } : r;
  }

  async expunge(kind: EntityKind, guid: Guid): Promise<number> {
    return Number(await this.rpc('note_expunge', { p_kind: kind, p_guid: guid }));
  }
}
