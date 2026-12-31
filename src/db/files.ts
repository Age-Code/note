/**
 * 첨부 파일의 브라우저 쪽 저장(IndexedDB files 표)과 서버 주고받기.
 * - 넣은 파일은 먼저 이 기기에 저장한다(오프라인에서도 넣고 볼 수 있음).
 * - 동기화할 때 노트보다 먼저, 어느 노트에든 들어 있는 파일만 서버에 올린다.
 * - 다른 기기에서 넣은 파일은 노트를 열어 화면에 그릴 때 받아 와 이 기기에 저장한다.
 * - 어느 노트에도 없는 파일은 한 시간 뒤 정리한다(넣자마자 노트 저장 전에 지워지지 않게).
 */
import { db as defaultDb, type FileRow, type NoteDB } from './db';
import { collectResources, md5Bytes } from '../core/files';
import type { FileApi } from '../core/fileApi';
import { uploadFiles } from '../core/sync';

export const GC_GRACE_MS = 3_600_000;

export async function storeFile(data: ArrayBuffer, mime: string, uploaded: 0 | 1 = 0, d: NoteDB = defaultDb): Promise<string> {
  const hash = md5Bytes(data);
  await d.transaction('rw', d.files, async () => {
    const cur = await d.files.get(hash);
    if (!cur) await d.files.add({ hash, data, mime, size: data.byteLength, uploaded, created: Date.now() });
    else if (uploaded && !cur.uploaded) await d.files.update(hash, { uploaded: 1 });
  });
  return hash;
}

/** 노트(휴지통 포함)·템플릿 본문에 들어 있는 파일 해시 */
export async function referencedHashes(d: NoteDB = defaultDb): Promise<Set<string>> {
  return new Set((await referencedSizes(d)).keys());
}

/** 위와 같지만 노트에 적힌 크기도 함께 (모르면 0) */
async function referencedSizes(d: NoteDB): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  await d.notes.each((n) => {
    for (const r of n.resources ?? collectResources(n.content)) out.set(r.hash, r.size);
  });
  // 템플릿에 든 그림·파일도 남기고 올린다
  await d.templates.each((t) => {
    for (const r of collectResources(t.content)) out.set(r.hash, r.size);
  });
  return out;
}

/** 아직 서버에 없는, 노트에 든 파일 수 */
export async function pendingFileCount(d: NoteDB = defaultDb): Promise<number> {
  const pending = await d.files.where('uploaded').equals(0).primaryKeys();
  if (!pending.length) return 0;
  const refs = await referencedHashes(d);
  return pending.filter((h) => refs.has(h)).length;
}

/** 노트에 든 파일 중 서버에 없는 것을 (limit개까지) 올린다. 올린 개수를 돌려준다. */
export async function uploadPendingFiles(api: FileApi, d: NoteDB = defaultDb, limit = Infinity): Promise<number> {
  const pending = await d.files.where('uploaded').equals(0).primaryKeys();
  if (!pending.length) return 0;
  const sizes = await referencedSizes(d);
  return uploadFiles(
    pending.filter((h) => sizes.has(h)).map((hash) => ({ hash, size: sizes.get(hash)! })),
    limit,
    (hs) => api.missing(hs),
    async ({ hash }) => {
      const row = await d.files.get(hash);
      if (row) await api.put(hash, row.data, row.mime);
      return !!row;
    },
    (hash) => d.files.update(hash, { uploaded: 1 }),
  );
}

/** 이 기기에 없으면 서버(내 파일)에서 받아 저장한다. 서버에도 없으면 null */
export async function fetchMyFile(hash: string, api: FileApi | null, d: NoteDB = defaultDb): Promise<FileRow | null> {
  const local = await d.files.get(hash);
  if (local) return local;
  if (!api) return null;
  const r = await api.get(hash);
  if (!r) return null;
  await storeFile(r.data, r.mime.split(';')[0], 1, d);
  return (await d.files.get(hash)) ?? null;
}

/** 어느 노트에도 없는 오래된 파일을 지운다 */
export async function gcLocalFiles(d: NoteDB = defaultDb, graceMs = GC_GRACE_MS): Promise<number> {
  const cutoff = Date.now() - graceMs;
  const old = await d.files.where('created').below(cutoff).primaryKeys();
  if (!old.length) return 0;
  const refs = await referencedHashes(d);
  const gone = old.filter((h) => !refs.has(h));
  await d.files.bulkDelete(gone);
  return gone.length;
}
