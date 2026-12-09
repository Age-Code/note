import { describe, expect, it } from 'vitest';
import { dateGroupLabel, groupNotes } from './noteGroups';

// 2026-12-10 (목) 15:00
const now = new Date(2026, 11, 10, 15).getTime();
const at = (m: number, d: number, h = 9, y = 2026) => new Date(y, m - 1, d, h).getTime();

describe('묶어 보기', () => {
  it('날짜 이름', () => {
    expect(dateGroupLabel(at(12, 10), now)).toBe('오늘');
    expect(dateGroupLabel(at(12, 9), now)).toBe('어제');
    expect(dateGroupLabel(at(12, 7), now)).toBe('이번 주'); // 월요일
    expect(dateGroupLabel(at(12, 2), now)).toBe('이번 달');
    expect(dateGroupLabel(at(10, 3), now)).toBe('10월');
    expect(dateGroupLabel(at(5, 3, 9, 2025), now)).toBe('2025년 5월');
  });
  it('날짜로 묶으면 정렬 순서를 지키고, 노트북으로 묶으면 이름순', () => {
    const xs = [{ t: at(12, 10), nb: '일' }, { t: at(12, 10), nb: '개인' }, { t: at(11, 1), nb: '일' }];
    const byDate = groupNotes(xs, 'date', { time: (x) => x.t, notebook: (x) => x.nb, now });
    expect(byDate.map((g) => [g.label, g.items.length])).toEqual([['오늘', 2], ['11월', 1]]);
    const byNb = groupNotes(xs, 'notebook', { time: (x) => x.t, notebook: (x) => x.nb, now });
    expect(byNb.map((g) => [g.label, g.items.length])).toEqual([['개인', 1], ['일', 2]]);
    expect(groupNotes(xs, 'none', { time: (x) => x.t, notebook: (x) => x.nb })[0].items.length).toBe(3);
  });
});
