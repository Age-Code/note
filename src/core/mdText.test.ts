import { describe, expect, it } from 'vitest';
import { linkSelection, stripMd, toggleLines, wrapSelection } from './mdText';

describe('mdText', () => {
  it('wraps and unwraps a selection', () => {
    const a = wrapSelection({ value: 'ab cd', start: 3, end: 5 }, '**');
    expect(a).toEqual({ value: 'ab **cd**', start: 5, end: 7 });
    expect(wrapSelection(a, '**')).toEqual({ value: 'ab cd', start: 3, end: 5 });
    expect(wrapSelection({ value: '**x**', start: 0, end: 5 }, '**').value).toBe('x');
  });
  it('toggles list markers on every touched line', () => {
    const v = 'one\ntwo\nthree';
    const b = toggleLines({ value: v, start: 1, end: 6 }, 'bullet');
    expect(b.value).toBe('- one\n- two\nthree');
    expect(toggleLines(b, 'bullet').value).toBe(v);
    expect(toggleLines({ value: v, start: 0, end: v.length }, 'number').value).toBe('1. one\n2. two\n3. three');
    expect(toggleLines(b, 'number').value).toBe('1. one\n2. two\nthree');
  });
  it('makes links and strips markers for previews', () => {
    expect(linkSelection({ value: 'see docs', start: 4, end: 8 }, 'https://a.b').value).toBe('see [docs](https://a.b)');
    expect(stripMd('- **a** *b* ~~c~~ <u>d</u> [e](http://x)')).toBe('a b c d e');
  });
});
