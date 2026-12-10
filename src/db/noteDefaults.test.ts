// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { withNoteDefaults } from './repo';
import type { Note } from '../core/types';

describe('withNoteDefaults', () => {
  it('API·외부 도구가 만든 빈약한 노트도 화면이 읽는 칸을 모두 채운다', () => {
    const n = withNoteDefaults({ guid: 'g', content: { type: 'doc' }, updated: 5 } as unknown as Note);
    expect(n).toMatchObject({ title: '', contentText: '', contentLength: 0, created: 5, updated: 5, deleted: null, active: true, tagGuids: [], attributes: {}, hasTodo: false });
  });
  it('온전한 노트는 그대로 둔다', () => {
    const full = { guid: 'g', notebookGuid: 'nb', title: 't', content: {}, contentText: 'x', contentHash: 'h', contentLength: 1, created: 1, updated: 2, deleted: null, active: false, tagGuids: ['a'], attributes: { pinned: 3 }, hasTodo: true, hasCheckedTodo: false, hasUncheckedTodo: true, usn: 4, dirty: false } as Note;
    expect(withNoteDefaults(full)).toEqual(full);
  });
});
