import { describe, expect, it } from 'vitest';
import { dateLabel, parseDateWord } from './dateWords';

const now = new Date(2026, 11, 10, 15); // 2026-12-10 목
const ymd = (d: Date | null) => d && `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

describe('parseDateWord', () => {
  it('상대 날짜', () => {
    expect(ymd(parseDateWord('오늘', now))).toBe('2026-12-10');
    expect(ymd(parseDateWord('내일', now))).toBe('2026-12-11');
    expect(ymd(parseDateWord('모레', now))).toBe('2026-12-12');
    expect(ymd(parseDateWord('3일 뒤', now))).toBe('2026-12-13');
    expect(ymd(parseDateWord('2주 후', now))).toBe('2026-12-24');
  });
  it('요일', () => {
    expect(ymd(parseDateWord('금요일', now))).toBe('2026-12-11');
    expect(ymd(parseDateWord('목요일', now))).toBe('2026-12-17');
    expect(ymd(parseDateWord('다음 주 월요일', now))).toBe('2026-12-14');
    expect(ymd(parseDateWord('이번 주 월요일', now))).toBe('2026-12-7');
  });
  it('숫자 날짜', () => {
    expect(ymd(parseDateWord('2027-01-05', now))).toBe('2027-1-5');
    expect(ymd(parseDateWord('12/25', now))).toBe('2026-12-25');
    expect(ymd(parseDateWord('1월 3일', now))).toBe('2027-1-3');
    expect(parseDateWord('2/30', now)).toBeNull();
    expect(parseDateWord('아무거나', now)).toBeNull();
  });
  it('표시', () => {
    expect(dateLabel(new Date(2026, 11, 11), now)).toBe('12월 11일 (금)');
    expect(dateLabel(new Date(2027, 0, 1), now)).toBe('2027년 1월 1일 (금)');
  });
});
