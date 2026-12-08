/**
 * 에디터가 첨부 파일을 읽고 넣는 곳. 내 노트는 이 기기(IndexedDB) → 서버 순서로 찾고,
 * 공유받은 노트·링크로 연 노트는 서버에서 바로 읽고 올린다(이 기기에 남기지 않음).
 */
import type { FileApi, FileScope } from '../core/fileApi';
import { md5Bytes } from '../core/files';
import { fetchMyFile, storeFile } from '../db/files';

export interface FileData {
  data: ArrayBuffer;
  mime: string;
}

export interface FileSource {
  read(hash: string): Promise<FileData | null>;
  /** 화면에 그릴 주소 (blob:) — 같은 해시는 한 번만 만든다 */
  url(hash: string, mime?: string): Promise<string | null>;
  /** 새 파일을 넣고 해시를 돌려준다. 못 넣는 곳이면 없음 */
  add?(data: ArrayBuffer, mime: string): Promise<string>;
}

function withUrls(read: (hash: string) => Promise<FileData | null>, add?: FileSource['add']): FileSource {
  const urls = new Map<string, Promise<string | null>>();
  return {
    read,
    add,
    url(hash, mime) {
      let p = urls.get(hash);
      if (!p) {
        p = read(hash).then((f) => (f ? URL.createObjectURL(new Blob([f.data], { type: mime || f.mime })) : null));
        // 실패(오프라인 등)는 기억하지 않아 다음에 다시 시도한다
        p.then((u) => { if (!u) urls.delete(hash); }, () => urls.delete(hash));
        urls.set(hash, p);
      }
      return p;
    },
  };
}

/** 내 노트: 이 기기 먼저, 없으면 (로그인했을 때) 서버에서 받아 저장 */
export function localFileSource(api: () => FileApi | null): FileSource {
  return withUrls(
    async (hash) => {
      const row = await fetchMyFile(hash, api());
      return row ? { data: row.data, mime: row.mime } : null;
    },
    (data, mime) => storeFile(data, mime),
  );
}

/** 공유받은 노트·링크로 연 노트: 서버에서 바로. 넣은 파일은 저장 전에도 보이게 메모리에 둔다. */
export function remoteFileSource(api: FileApi, scope: FileScope, canWrite: boolean): FileSource {
  const mem = new Map<string, FileData>();
  return withUrls(
    async (hash) => {
      const m = mem.get(hash);
      if (m) return m;
      const r = await api.get(hash, scope);
      if (!r) return null;
      const f = { data: r.data, mime: r.mime.split(';')[0] };
      mem.set(hash, f);
      return f;
    },
    canWrite
      ? async (data, mime) => {
          const hash = md5Bytes(data);
          await api.put(hash, data, mime, scope);
          mem.set(hash, { data, mime });
          return hash;
        }
      : undefined,
  );
}
