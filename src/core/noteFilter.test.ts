import { describe, expect, it } from 'vitest';
import { applyFilter, EMPTY_FILTER, filterToQuery, pinnedFirst, presetRange } from './noteFilter';
import { firstLetter } from '../ui/OrgPanes';
import type { Note } from './types';

const DAY = 86_400_000;
const now = new Date(2026, 11, 9, 15, 0).getTime();
const note = (p: Partial<Note> & { guid: string }): Note => ({
  notebookGuid: 'nb1', title: p.guid, content: { type: 'doc', content: [] }, contentText: '', contentHash: '', contentLength: 0,
  created: now, updated: now, deleted: null, active: true, tagGuids: [], attributes: {}, hasTodo: false, hasCheckedTodo: false, hasUncheckedTodo: false, usn: 0, dirty: false, ...p,
} as Note);
const ctx = { now, notebookStack: (g: string) => (g === 'nb2' ? '회사' : null), withChildren: (g: string) => new Set(g === 'parent' ? ['parent', 'child'] : [g]), hasTasks: (g: string) => g === 'c' };

describe('노트 목록 필터', () => {
  const notes = [
    note({ guid: 'a', tagGuids: ['child'], created: now - 40 * DAY, resources: [{ hash: 'h', mime: 'image/png', size: 1, fileName: 'x.png' }] }),
    note({ guid: 'b', notebookGuid: 'nb2', updated: now - 2 * DAY, hasTodo: true, resources: [{ hash: 'p', mime: 'application/pdf', size: 1, fileName: 'x.pdf' }] }),
    note({ guid: 'c', attributes: { sourceURL: 'https://e.com', reminderOrder: 1 }, content: { type: 'doc', content: [{ type: 'encrypted' }] } }),
  ];
  const ids = (f: Partial<typeof EMPTY_FILTER>) => applyFilter(notes, { ...EMPTY_FILTER, ...f }, ctx).map((n) => n.guid);
  it('빈 필터는 그대로', () => expect(ids({})).toEqual(['a', 'b', 'c']));
  it('상위 태그를 고르면 하위 태그 노트도', () => expect(ids({ tags: ['parent'] })).toEqual(['a']));
  it('노트북·스택', () => {
    expect(ids({ located: { kind: 'notebook', id: 'nb2' } })).toEqual(['b']);
    expect(ids({ located: { kind: 'stack', id: '회사' } })).toEqual(['b']);
  });
  it('날짜', () => {
    expect(ids({ created: 'month' })).toEqual(['b', 'c']);
    expect(ids({ updated: 'today' })).toEqual(['a', 'c']);
    const [from, to] = presetRange('yesterday', now);
    expect(to - from).toBe(DAY);
  });
  it('포함 (모두 만족)', () => {
    expect(ids({ contains: ['images'] })).toEqual(['a']);
    expect(ids({ contains: ['pdf', 'checklist'] })).toEqual(['b']);
    expect(ids({ contains: ['files'] })).toEqual(['b']);
    expect(ids({ contains: ['encrypted', 'webclip', 'reminders', 'tasks'] })).toEqual(['c']);
  });
  it('검색어로 저장', () => {
    const q = filterToQuery({ ...EMPTY_FILTER, tags: ['t'], located: { kind: 'stack', id: '회사 일' }, created: 'week', contains: ['images'] }, { tag: () => '여행', notebook: () => '' });
    expect(q).toBe('tag:여행 stack:"회사 일" created:day-6 resource:image/*');
  });
  it('고정한 노트는 앞으로, 나중에 고정한 것이 위', () => {
    const r = pinnedFirst([note({ guid: 'x' }), note({ guid: 'y', attributes: { pinned: 1 } }), note({ guid: 'z', attributes: { pinned: 2 } })]);
    expect(r.pinned.map((n) => n.guid)).toEqual(['z', 'y']);
    expect(r.rest.map((n) => n.guid)).toEqual(['x']);
  });
  it('태그 묶음 제목', () => {
    expect(firstLetter('여행')).toBe('ㅇ');
    expect(firstLetter('까치')).toBe('ㄲ');
    expect(firstLetter('work')).toBe('W');
    expect(firstLetter('2026')).toBe('#');
  });
});
