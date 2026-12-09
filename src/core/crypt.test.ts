import { describe, expect, it } from 'vitest';
import { seal, unseal } from './crypt';

describe('고른 글 암호화', () => {
  it('맞는 비밀번호로만 풀린다', async () => {
    const s = await seal('<p>통장 <b>1234</b></p>', '비밀 번호!', '강아지 이름');
    expect(s.v).toBe(1);
    expect(s.hint).toBe('강아지 이름');
    expect(s.data).not.toContain('1234');
    expect(await unseal(s, '비밀 번호!')).toBe('<p>통장 <b>1234</b></p>');
    expect(await unseal(s, '틀림')).toBeNull();
    // 같은 글도 매번 다른 암호문
    expect((await seal('x', 'p')).data).not.toBe((await seal('x', 'p')).data);
  });
  it('빈 비밀번호는 막는다', async () => {
    await expect(seal('x', '')).rejects.toThrow();
  });
});
