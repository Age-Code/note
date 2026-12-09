import { describe, expect, it } from 'vitest';
import { blobSafeMime } from '../core/files';
import { remoteFileSource } from './fileSource';
import type { FileApi } from '../core/fileApi';

describe('첨부 blob 주소의 형식 (같은 출처 스크립트 막기)', () => {
  it('스크립트가 돌 수 있는 형식은 내려받기 전용으로 바꾼다', () => {
    for (const m of ['text/html', 'TEXT/HTML; charset=utf-8', 'application/xhtml+xml', 'text/xml', 'application/xml', 'image/svg+xml+x', 'multipart/x-mixed-replace', '', null]) {
      expect(blobSafeMime(m)).toBe('application/octet-stream');
    }
    for (const m of ['image/png', 'image/jpeg', 'application/pdf', 'text/plain', 'audio/webm', 'video/mp4']) expect(blobSafeMime(m)).toBe(m);
    expect(blobSafeMime('image/svg+xml')).toBe('image/svg+xml');
  });

  it('같은 파일을 다른 형식으로 적은 노드끼리 주소를 같이 쓰지 않는다', async () => {
    const html = new TextEncoder().encode('<script>alert(1)</script>');
    const api = { get: async () => ({ data: html.buffer, mime: 'text/html' }) } as unknown as FileApi;
    const created: Blob[] = [];
    const orig = URL.createObjectURL;
    URL.createObjectURL = ((b: Blob) => { created.push(b); return `blob:test/${created.length}`; }) as typeof URL.createObjectURL;
    try {
      const src = remoteFileSource(api, { kind: 'public', token: 't' }, false);
      const asImage = await src.url('a'.repeat(32), 'text/html');
      const asPdf = await src.url('a'.repeat(32), 'application/pdf');
      const svg = await src.url('a'.repeat(32), 'image/svg+xml');
      expect(asImage).not.toBe(asPdf);
      expect(created.map((b) => b.type)).toEqual(['application/octet-stream', 'application/pdf']);
      expect(svg).toMatch(/^data:image\/svg\+xml;base64,/);
    } finally {
      URL.createObjectURL = orig;
    }
  });
});
