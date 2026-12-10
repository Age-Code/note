import { beforeEach, describe, expect, it } from 'vitest';
import { clearMulti, multiSelected, rangeMulti, setMulti, toggleMulti } from './multiSelect';

describe('여러 노트 고르기', () => {
  beforeEach(() => clearMulti());
  it('Ctrl+클릭은 열린 노트와 함께 고르고, 다시 누르면 뺀다', () => {
    toggleMulti('b', 'a');
    expect(multiSelected()).toEqual(['a', 'b']);
    toggleMulti('a', 'a');
    expect(multiSelected()).toEqual(['b']);
  });
  it('Shift+클릭은 기준부터 목록 순서대로', () => {
    const order = ['a', 'b', 'c', 'd', 'e'];
    rangeMulti('d', 'b', order);
    expect(multiSelected()).toEqual(['b', 'c', 'd']);
    rangeMulti('a', 'b', order); // 기준(b)은 그대로
    expect(multiSelected()).toEqual(['a', 'b']);
    setMulti(['e', 'e', 'a']);
    expect(multiSelected()).toEqual(['e', 'a']);
  });
});
