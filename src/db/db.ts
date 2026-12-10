import Dexie, { type Table } from 'dexie';
import { DB_KEY, DEFAULT_DB, activeDbName } from './accounts';
import type { CalEvent, EntityKind, Guid, Note, Notebook, NoteTemplate, Pref, SavedSearch, Tag, Task } from '../core/types';

export interface MetaRow {
  key: string;
  value: unknown;
}
/** 첨부 파일 내용 (해시로 찾는다). uploaded: 서버에 올렸거나 서버에서 받은 것이면 1 */
export interface FileRow {
  hash: string;
  data: ArrayBuffer;
  mime: string;
  size: number;
  uploaded: 0 | 1;
  created: number;
}
export interface ExpungeRow {
  id: string; // `${kind}:${guid}`
  kind: EntityKind;
  guid: Guid;
}

/** 브라우저 로컬 사본(IndexedDB). 오프라인 편집과 증분 동기화의 기준. */
export class NoteDB extends Dexie {
  notebooks!: Table<Notebook, Guid>;
  notes!: Table<Note, Guid>;
  tags!: Table<Tag, Guid>;
  searches!: Table<SavedSearch, Guid>;
  meta!: Table<MetaRow, string>;
  expunges!: Table<ExpungeRow, string>;
  files!: Table<FileRow, string>;
  tasks!: Table<Task, Guid>;
  events!: Table<CalEvent, Guid>;
  templates!: Table<NoteTemplate, Guid>;
  prefs!: Table<Pref, Guid>;

  constructor(name = 'note') {
    super(name);
    this.version(1).stores({
      notebooks: 'guid, name, stack',
      notes: 'guid, notebookGuid, active, updated, created, *tagGuids',
      tags: 'guid, name, parentGuid',
      searches: 'guid, name',
      meta: 'key',
      expunges: 'id',
    });
    this.version(2).stores({ files: 'hash, uploaded, created' });
    this.version(3).stores({ tasks: 'guid, noteGuid, due, completed', events: 'guid, start, noteGuid' });
    this.version(4).stores({ templates: 'guid, name, updated', prefs: 'guid, key' });
  }
}

export const db = new NoteDB(activeDbName());

// 다른 창에서 계정을 바꾸면 이 창도 그 계정 사본으로 다시 연다
if (typeof window !== 'undefined')
  window.addEventListener('storage', (e) => {
    if (e.key === DB_KEY && (e.newValue ?? DEFAULT_DB) !== db.name) location.reload();
  });

export function tableOf(d: NoteDB, kind: EntityKind): Table<any, Guid> {
  switch (kind) {
    case 'note':
      return d.notes;
    case 'notebook':
      return d.notebooks;
    case 'tag':
      return d.tags;
    case 'search':
      return d.searches;
    case 'task':
      return d.tasks;
    case 'event':
      return d.events;
    case 'template':
      return d.templates;
    case 'pref':
      return d.prefs;
  }
}
