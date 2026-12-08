import { describe, expect, it } from 'vitest';
import { quickNoteParts } from './quickNote';

describe('빠른 메모', () => {
  it('제목을 비우면 첫 줄이 제목, 줄마다 문단', () => {
    const p = quickNoteParts('', '\n장보기\n우유\n\n빵\n\n');
    expect(p?.title).toBe('장보기');
    expect((p?.content as { content: unknown[] }).content).toHaveLength(4);
  });
  it('둘 다 비면 저장하지 않음, 제목만 있어도 저장', () => {
    expect(quickNoteParts('  ', ' \n ')).toBeNull();
    expect(quickNoteParts('회의', '')?.content).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });
  it('제목은 255자까지', () => {
    expect(quickNoteParts('가'.repeat(300), '')?.title).toHaveLength(255);
  });
});
