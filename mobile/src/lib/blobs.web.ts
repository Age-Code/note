/** 웹 미리보기용 첨부 저장(메모리 + localStorage). 기기 앱은 blobs.ts */
import { base64ToBytes, bytesToBase64 } from '@core/enex';

const K = 'note.m.blob|';

export const blobs = {
  has: (hash: string) => localStorage.getItem(K + hash) != null,
  write(hash: string, bytes: Uint8Array) {
    localStorage.setItem(K + hash, bytesToBase64(bytes).replace(/\n/g, ''));
  },
  readBase64: (hash: string): string | null => localStorage.getItem(K + hash),
  readBytes: (hash: string): Uint8Array | null => {
    const b = localStorage.getItem(K + hash);
    return b ? base64ToBytes(b) : null;
  },
  uri: (hash: string) => `data:application/octet-stream;base64,${localStorage.getItem(K + hash) ?? ''}`,
  remove(hash: string) {
    localStorage.removeItem(K + hash);
  },
  clear() {
    const gone: string[] = [];
    for (let i = 0; i < localStorage.length; i++) if (localStorage.key(i)!.startsWith(K)) gone.push(localStorage.key(i)!);
    gone.forEach((k) => localStorage.removeItem(k));
  },
  async download(url: string, hash: string, headers: Record<string, string>): Promise<boolean> {
    const res = await fetch(url, { headers });
    if (res.status === 404) return false;
    if (!res.ok) throw new Error(`서버 오류 (${res.status})`);
    this.write(hash, new Uint8Array(await res.arrayBuffer()));
    return true;
  },
};
