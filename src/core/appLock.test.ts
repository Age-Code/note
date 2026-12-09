import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { afterFail, checkPinFormat, failDelay, makeLock, shouldLock, verifyPin } from './appLock';

const sha = async (s: string) => createHash('sha256').update(s).digest('hex');
const rnd = (n: number) => 'ab'.repeat(n);

describe('appLock', () => {
  it('pin format', () => {
    expect(checkPinFormat('12a4')).toMatch(/숫자/);
    expect(checkPinFormat('123')).toMatch(/4~8/);
    expect(checkPinFormat('1111')).toMatch(/같은/);
    expect(checkPinFormat('3456')).toMatch(/연속/);
    expect(checkPinFormat('2580')).toBeNull();
  });
  it('make and verify', async () => {
    const cfg = await makeLock('2580', 5, sha, rnd);
    expect(cfg.hash).not.toContain('2580');
    expect(await verifyPin(cfg, '2580', sha)).toBe(true);
    expect(await verifyPin(cfg, '2581', sha)).toBe(false);
    await expect(makeLock('1234', 0, sha, rnd)).rejects.toThrow();
  });
  it('delays and timeout', async () => {
    expect(failDelay(4)).toBe(0);
    expect(failDelay(5)).toBe(30_000);
    expect(failDelay(6)).toBe(60_000);
    expect(failDelay(30)).toBe(15 * 60_000);
    expect(afterFail({ fails: 4, until: 0 }, 1000)).toEqual({ fails: 5, until: 31_000 });
    const cfg = await makeLock('2580', 5, sha, rnd);
    expect(shouldLock(cfg, 0, 4 * 60_000)).toBe(false);
    expect(shouldLock(cfg, 0, 5 * 60_000)).toBe(true);
    expect(shouldLock({ ...cfg, minutes: 0 }, 100, 100)).toBe(true);
    expect(shouldLock(null, 0, 1e9)).toBe(false);
  });
});
