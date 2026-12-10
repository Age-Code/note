import { describe, expect, it } from 'vitest';
import { commentReactions, findQuote, openCount, quoteOf, quoteReactions, textBlock, threads, type NoteComment, type NoteReaction } from './comments';

const c = (id: string, created: number, extra: Partial<NoteComment> = {}): NoteComment => ({
  id, parentId: null, authorEmail: 'a@x', mine: true, quote: null, body: id, created, updated: created, resolved: false, resolvedBy: null, ...extra,
});

describe('comments', () => {
  it('groups replies and puts open threads first', () => {
    const list = [c('a', 1, { resolved: true }), c('b', 2), c('r2', 5, { parentId: 'a' }), c('r1', 3, { parentId: 'a' })];
    const t = threads(list);
    expect(t.map((x) => x.top.id)).toEqual(['b', 'a']);
    expect(t[1].replies.map((x) => x.id)).toEqual(['r1', 'r2']);
    expect(openCount(list)).toBe(1);
  });

  it('makes quotes from selections', () => {
    expect(quoteOf('  여러\n 줄  ')).toBe('여러 줄');
    expect(quoteOf('   ')).toBeNull();
    expect(quoteOf('가'.repeat(600))!.length).toBe(500);
  });

  it('finds quotes across marks and whitespace', () => {
    // "제주 **3박** 일정" — 서식으로 조각이 나뉜 문단, 문서 위치 10부터
    const b1 = textBlock([{ text: '제주  ', pos: 10 }, { text: '3박', pos: 14 }, { text: ' 일정', pos: 16 }]);
    const b2 = textBlock([{ text: '숙소 예약', pos: 30 }]);
    expect(b1.text).toBe('제주 3박 일정');
    expect(findQuote([b1, b2], '3박 일정')).toEqual({ from: 14, to: 19 });
    expect(findQuote([b1, b2], '숙소')).toEqual({ from: 30, to: 32 });
    // 문단 둘에 걸친 글은 앞부분으로
    expect(findQuote([b1, b2], '제주 3박 일정 숙소 예약')).toEqual({ from: 10, to: 19 });
    expect(findQuote([b1, b2], '없는 글')).toBeNull();
  });

  it('groups reactions by place and emoji', () => {
    const r = (id: string, emoji: string, at: { quote?: string; commentId?: string }, mine = false, created = 1): NoteReaction => ({
      id, emoji, quote: at.quote ?? null, commentId: at.commentId ?? null, authorEmail: `${id}@x`, mine, created,
    });
    const list = [r('a', '👍', { quote: '제주' }, false, 1), r('b', '🎉', { quote: '제주' }, true, 2), r('c', '👍', { quote: '제주' }, true, 3), r('d', '❤️', { commentId: 'k' })];
    const q = quoteReactions(list);
    expect(q).toHaveLength(1);
    expect(q[0].chips).toEqual([
      { emoji: '👍', count: 2, mine: true, people: ['a@x', 'c@x'] },
      { emoji: '🎉', count: 1, mine: true, people: ['b@x'] },
    ]);
    expect(commentReactions(list, 'k').map((c) => c.emoji)).toEqual(['❤️']);
    expect(quoteReactions(undefined)).toEqual([]);
  });
});
