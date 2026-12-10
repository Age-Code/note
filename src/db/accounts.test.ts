import { describe, expect, it } from 'vitest';
import { activateAccount, activeDbName, beginAddAccount, cancelAddAccount, forgetAccount, listAccounts, otherAccounts, settleLogin } from './accounts';

function store() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
}
const sess = (id: string, email: string) => ({ token: `t-${id}`, user: { id, email, emailConfirmed: true } });

describe('여러 계정', () => {
  it('계정을 더하면 새 사본으로 로그인 화면, 로그인하면 둘 다 목록에', () => {
    const s = store();
    s.setItem('note.session', JSON.stringify(sess('a', 'a@x.com')));
    expect(activeDbName(s)).toBe('note');
    beginAddAccount(sess('a', 'a@x.com'), s);
    expect(s.getItem('note.session')).toBeNull();
    const fresh = activeDbName(s);
    expect(fresh).toMatch(/^note-[0-9a-f]{12}$/);
    expect(settleLogin(sess('b', 'b@x.com'), s)).toEqual({ reload: false, dropDb: null });
    expect(listAccounts(s).map((a) => [a.email, a.dbName])).toEqual([['a@x.com', 'note'], ['b@x.com', fresh]]);
    expect(otherAccounts('b', s).map((a) => a.email)).toEqual(['a@x.com']);
  });
  it('이미 있는 계정을 다시 더하면 그 사본으로 옮기고 빈 사본은 버린다', () => {
    const s = store();
    beginAddAccount(sess('a', 'a@x.com'), s);
    const fresh = activeDbName(s);
    const r = settleLogin(sess('a', 'a@x.com'), s);
    expect(r).toEqual({ reload: true, dropDb: fresh });
    expect(activeDbName(s)).toBe('note');
    expect(listAccounts(s)).toHaveLength(1);
  });
  it('더하기를 취소하면 원래 계정으로', () => {
    const s = store();
    beginAddAccount(sess('a', 'a@x.com'), s);
    expect(cancelAddAccount(s)).toBe(true);
    expect(activeDbName(s)).toBe('note');
    expect(JSON.parse(s.getItem('note.session')!).user.id).toBe('a');
  });
  it('로그아웃하면 목록에서 빠지고 남은 계정을 돌려준다', () => {
    const s = store();
    beginAddAccount(sess('a', 'a@x.com'), s);
    settleLogin(sess('b', 'b@x.com'), s);
    const next = forgetAccount('b', s)!;
    expect(next.email).toBe('a@x.com');
    activateAccount(next, s);
    expect(forgetAccount('a', s)).toBeNull();
    expect(s.getItem('note.db')).toBeNull();
  });
  it('이상한 사본 이름은 무시', () => {
    const s = store();
    s.setItem('note.db', '../evil');
    expect(activeDbName(s)).toBe('note');
  });
});
