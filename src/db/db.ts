import Dexie, { type Table } from 'dexie';
import type { EntityKind, Guid, Note, Notebook, SavedSearch, Tag } from '../core/types';

export interface MetaRow {
  key: string;
  value: unknown;
}
export interface ExpungeRow {
  id: string; // `${kind}:${guid}`
  kind: EntityKind;
  guid: Guid;
}

/** 브라우저 로컬 사본(IndexedDB). 오프라인 편집과 증분 동기화의 기준. */
export class ShellDB extends Dexie {
  notebooks!: Table<Notebook, Guid>;
  notes!: Table<Note, Guid>;
  tags!: Table<Tag, Guid>;
  searches!: Table<SavedSearch, Guid>;
  meta!: Table<MetaRow, string>;
  expunges!: Table<ExpungeRow, string>;

  constructor(name = 'shellnote') {
    super(name);
    this.version(1).stores({
      notebooks: 'guid, name, stack',
      notes: 'guid, notebookGuid, active, updated, created, *tagGuids',
      tags: 'guid, name, parentGuid',
      searches: 'guid, name',
      meta: 'key',
      expunges: 'id',
    });
  }
}

export const db = new ShellDB();

export function tableOf(d: ShellDB, kind: EntityKind): Table<any, Guid> {
  switch (kind) {
    case 'note':
      return d.notes;
    case 'notebook':
      return d.notebooks;
    case 'tag':
      return d.tags;
    case 'search':
      return d.searches;
  }
}
