import { describe, expect, it } from 'vitest';
import { textToDoc } from './textDoc';
import { summarize } from './content';
import { addMemory, upsertPrompt } from './settings';

describe('textToDoc', () => {
  it('제목·목록·할 일·굵게', () => {
    const d = textToDoc('# 계획\n- [ ] 표 사기\n- [x] 숙소\n- 바다\n1. 첫째\n**중요** 문단\n\n');
    expect(d.content.map((b) => b.type)).toEqual(['heading', 'taskList', 'bulletList', 'orderedList', 'paragraph']);
    expect(d.content[4].content![0]).toEqual({ type: 'text', text: '중요', marks: [{ type: 'bold' }] });
    const s = summarize(d);
    expect(s.contentText).toBe('계획\n표 사기\n숙소\n바다\n첫째\n중요 문단');
    expect(s.todoDone).toBe(1);
  });
});

describe('저장한 프롬프트·기억', () => {
  it('이름이 같으면 바꾸고 빈 것은 무시', () => {
    let l = upsertPrompt(undefined, { name: '블로그 글', text: '블로그 말투로' });
    l = upsertPrompt(l, { name: '블로그 글', text: '더 짧은 블로그 말투로' });
    l = upsertPrompt(l, { name: ' ', text: 'x' });
    expect(l).toHaveLength(1);
    expect(l[0].text).toBe('더 짧은 블로그 말투로');
  });
  it('기억은 중복 없이', () => {
    expect(addMemory(addMemory([], '채식'), ' 채식 ')).toEqual(['채식']);
  });
});
