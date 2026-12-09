import { describe, expect, it } from 'vitest';
import { CalSyncApi, syncedAgo } from './calsync';

describe('calsync', () => {
  it('syncedAgo', () => {
    const now = 10 * 86_400_000;
    expect(syncedAgo(null, now)).toBe('아직 맞추지 않음');
    expect(syncedAgo(now - 10_000, now)).toBe('방금 맞춤');
    expect(syncedAgo(now - 5 * 60_000, now)).toBe('5분 전에 맞춤');
    expect(syncedAgo(now - 3 * 3_600_000, now)).toBe('3시간 전에 맞춤');
    expect(syncedAgo(now - 2 * 86_400_000, now)).toBe('2일 전에 맞춤');
  });
  it('api paths', async () => {
    const calls: unknown[][] = [];
    const api = new CalSyncApi(async (...a: unknown[]) => { calls.push(a); return { url: 'u' }; });
    expect(await api.start('google', 'Asia/Seoul')).toBe('u');
    await api.disconnect('a/b', false);
    await api.setPushNew('x', true);
    expect(calls).toEqual([
      ['POST', '/api/calsync/start', { provider: 'google', tz: 'Asia/Seoul' }],
      ['DELETE', '/api/calsync/a%2Fb?keep=0'],
      ['PATCH', '/api/calsync/x', { pushNew: true }],
    ]);
  });
});
