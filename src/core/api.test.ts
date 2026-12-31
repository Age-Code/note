// @vitest-environment node
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createBinHttp, createHttp, uploadTimeout } from './api';

describe('파일 올리기 시간 제한', () => {
  // 느린 연결 흉내: 0.4초 뒤에야 답한다
  const server = createServer((req, res) => { req.resume(); req.on('end', () => setTimeout(() => res.end('{}'), 400)); });
  beforeAll(() => new Promise<void>((r) => server.listen(0, '127.0.0.1', r)));
  afterAll(() => { server.closeAllConnections(); server.close(); });
  const bin = () => createBinHttp({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeoutMs: 100 });

  it('작은 파일은 기본 시간, 큰 파일은 크기만큼 더 기다린다', async () => {
    expect(uploadTimeout(1000)).toBe(120_000);
    expect(uploadTimeout(25 * 1024 * 1024)).toBeGreaterThan(800_000);
    await expect(bin().put('/x', new Uint8Array(10), 'image/png')).rejects.toMatchObject({ status: 0 });
    await bin().put('/x', new Uint8Array(60_000), 'image/png');
  });

  it('본문이 큰 노트도 크기만큼 더 기다린다', async () => {
    const http = createHttp({ baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, timeoutMs: 100 });
    await expect(http('PUT', '/x', { a: '짧음' })).rejects.toMatchObject({ status: 0 });
    await http('PUT', '/x', { a: '가'.repeat(20_000) });
  });
});
