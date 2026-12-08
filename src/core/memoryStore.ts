import type { EntityKind, Guid } from './types';
import { KINDS_VERSION, sameContent, type AnyEntity, type SyncStore } from './sync';

/** 테스트용 로컬 저장소 */
export class MemorySyncStore implements SyncStore {
  lastUsn = 0;
  lastSync = 0;
  items = new Map<string, { kind: EntityKind; entity: AnyEntity }>();
  private key = (k: EntityKind, g: Guid) => `${k}:${g}`;

  async getLastUsn() { return this.lastUsn; }
  async getLastSyncTime() { return this.lastSync; }
  kindsVersion = KINDS_VERSION;
  async getKindsVersion() { return this.kindsVersion; }
  async setKindsVersion(v: number) { this.kindsVersion = v; }
  async setSyncMark(usn: number, time: number) { this.lastUsn = usn; this.lastSync = time; }
  async get(kind: EntityKind, guid: Guid) { return this.items.get(this.key(kind, guid))?.entity; }
  async dirty() { return [...this.items.values()].filter((v) => v.entity.dirty).map((v) => ({ ...v, entity: structuredClone(v.entity) })); }
  async putClean(kind: EntityKind, entity: AnyEntity) { this.items.set(this.key(kind, entity.guid), { kind, entity: { ...structuredClone(entity), dirty: false } }); }
  async markUploaded(kind: EntityKind, sent: AnyEntity, usn: number) {
    const cur = this.items.get(this.key(kind, sent.guid))?.entity;
    if (cur && !sameContent(cur, sent)) this.items.set(this.key(kind, sent.guid), { kind, entity: { ...cur, usn } });
    else this.items.set(this.key(kind, sent.guid), { kind, entity: { ...structuredClone(sent), usn, dirty: false } });
  }
  async addLocal(kind: EntityKind, entity: AnyEntity) { this.items.set(this.key(kind, entity.guid), { kind, entity: { ...structuredClone(entity), dirty: true } }); }
  async remove(kind: EntityKind, guid: Guid) { this.items.delete(this.key(kind, guid)); }
  expunges: { kind: EntityKind; guid: Guid }[] = [];
  async pendingExpunges() { return [...this.expunges]; }
  async clearExpunge(kind: EntityKind, guid: Guid) { this.expunges = this.expunges.filter((e) => !(e.kind === kind && e.guid === guid)); }
  /** 로컬 편집 흉내 */
  edit(kind: EntityKind, guid: Guid, patch: Partial<AnyEntity>) {
    const cur = this.items.get(this.key(kind, guid))!;
    this.items.set(this.key(kind, guid), { kind, entity: { ...cur.entity, ...patch, dirty: true } as AnyEntity });
  }
  all(kind: EntityKind) { return [...this.items.values()].filter((v) => v.kind === kind).map((v) => v.entity); }
}
