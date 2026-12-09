import { describe, expect, it } from 'vitest';
import { ApiError, type Http } from './api';
import { randomSecretWeb, sha256HexWeb, startGoogleAppLogin } from './googleLogin';

describe('Google 앱 로그인', () => {
  it('브라우저 주소에는 비밀의 해시만, 끝날 때까지 기다렸다 세션을 받는다', async () => {
    const secret = randomSecretWeb();
    const hash = await sha256HexWeb(secret);
    let calls = 0;
    const http: Http = async (_m, path, body) => {
      expect(path).toBe('/api/auth/google/poll');
      expect(body).toEqual({ secret });
      calls++;
      if (calls === 1) throw new ApiError('연결 끊김', 0);
      return calls < 3 ? { pending: true } : { token: 't', user: { id: 'u' } };
    };
    const login = await startGoogleAppLogin({ baseUrl: 'https://n.example', http, secret, sha256Hex: sha256HexWeb, intervalMs: 1 });
    expect(login.url).toBe(`https://n.example/api/auth/google/start?app=${hash}`);
    expect(login.url).not.toContain(secret);
    expect(login.code).toBe(hash.slice(0, 4).toUpperCase());
    expect(await login.wait()).toEqual({ token: 't', user: { id: 'u' } });
  });

  it('서버 오류는 알리고, 취소하면 null', async () => {
    const fail: Http = async () => {
      throw new ApiError('Google 로그인을 취소했습니다.', 400);
    };
    const a = await startGoogleAppLogin({ baseUrl: '', http: fail, secret: randomSecretWeb(), sha256Hex: sha256HexWeb });
    await expect(a.wait()).rejects.toThrow('취소');
    const wait: Http = async () => ({ pending: true });
    const b = await startGoogleAppLogin({ baseUrl: '', http: wait, secret: randomSecretWeb(), sha256Hex: sha256HexWeb, intervalMs: 50 });
    const p = b.wait();
    b.cancel();
    expect(await p).toBeNull();
  });
});
