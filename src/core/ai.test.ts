import { describe, expect, it } from 'vitest';
import { AI_EDIT_GROUPS, AI_LABEL, AiApi, AiTextIndex, htmlHashes } from './ai';

describe('AI', () => {
  it('모든 동작에 이름이 있다', () => {
    for (const g of AI_EDIT_GROUPS) for (const i of g.items) expect(AI_LABEL[i.action]).toBe(i.label);
    expect(AI_LABEL.cleanup).toBe('노트 정리');
  });
  it('첨부 글 모음: 합치기·가장 늦은 시각', () => {
    const idx = new AiTextIndex([{ hash: 'a', kind: 'ocr', text: '하나', updated: 5 }]);
    idx.merge([{ hash: 'b', kind: 'audio', text: '', updated: 9 }, { hash: 'a', kind: 'ocr', text: '둘', updated: 7 }]);
    expect(idx.text('a')).toBe('둘');
    expect(idx.text('b')).toBeUndefined(); // 빈 글은 검색에 쓰지 않음
    expect(idx.get('b')?.kind).toBe('audio');
    expect(idx.since).toBe(9);
    expect(idx.size).toBe(2);
  });
  it('HTML 속 첨부 해시', () => {
    const h = 'c'.repeat(32);
    expect([...htmlHashes(`<p>x</p><img data-hash="${h}"><div data-attachment="" data-hash="${h}"></div>`)]).toEqual([h]);
  });
  it('요청 모양', async () => {
    const calls: unknown[][] = [];
    const api = new AiApi(async (...a) => { calls.push(a); return {}; });
    await api.edit('summary', { html: '<p>x</p>' });
    await api.search('예산');
    await api.texts(12);
    expect(calls).toEqual([
      ['POST', '/api/ai/edit', { action: 'summary', html: '<p>x</p>', context: '', instruction: '' }],
      ['POST', '/api/ai/search', { query: '예산' }],
      ['GET', '/api/ai/texts?since=12'],
    ]);
  });
});
