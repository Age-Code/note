import { describe, expect, it } from 'vitest';
import { withNoteDefaults } from './noteDefaults';
import { matchNote, parseQuery } from './search';
import type { Note } from './types';

describe('받은 일기 칸 다듬기', () => {
  const base = { guid: 'g', title: '', created: 1000, updated: 2000 } as unknown as Note;

  it('형식이 틀린 칸은 버리고 맞는 칸만 남긴다', () => {
    const n = withNoteDefaults({ ...base, diary: { occurredAt: 'x', people: '엄마', placeName: 5, lat: '1', lng: 2, weather: { code: 'a' }, mood: 9, photos: [1], seen: 'a' } } as unknown as Note);
    expect(n.diary).toEqual({ occurredAt: 1000 });
    const ok = withNoteDefaults({ ...base, diary: { occurredAt: 5, people: ['@엄마', 3, '아빠'], placeName: '제주', lat: 33, lng: 126, weather: { code: 0, tempC: 'x' }, mood: 4, photos: { h: { t: 1, lat: 'no' } } } } as unknown as Note);
    expect(ok.diary).toEqual({ occurredAt: 5, people: ['엄마', '아빠'], placeName: '제주', lat: 33, lng: 126, weather: { code: 0, tempC: null }, mood: 4, photos: { h: { t: 1 } } });
  });

  it('일기 칸이 객체가 아니면 보통 노트, 없으면 그대로', () => {
    expect(withNoteDefaults({ ...base, diary: '일기' } as unknown as Note).diary).toBeUndefined();
    expect('diary' in withNoteDefaults(base)).toBe(false);
  });

  it('검색이 이상한 일기 칸에서도 멈추지 않는다', () => {
    const bad = { ...base, contentText: '', tagGuids: [], attributes: {}, diary: { occurredAt: 1, people: '엄마', placeName: 3 } } as unknown as Note;
    const ctx = { now: 0, notebookName: () => '', notebookStack: () => null, tagName: () => '' };
    expect(() => matchNote(parseQuery('엄마'), bad, ctx)).not.toThrow();
  });
});
