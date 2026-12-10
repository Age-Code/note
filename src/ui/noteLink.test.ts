import { describe, expect, it } from 'vitest';
import { guidFromInternalUrl, noteInternalUrl } from './noteLink';

describe('내부 링크', () => {
  it('주소를 만들고 다시 읽는다', () => {
    expect(noteInternalUrl('ab-12_x')).toBe('note-app://note/ab-12_x');
    expect(guidFromInternalUrl('note-app://note/ab-12_x')).toBe('ab-12_x');
    expect(guidFromInternalUrl('note-app://note/../etc')).toBeNull();
    expect(guidFromInternalUrl('https://note/abc')).toBeNull();
  });
});
