/**
 * 폴더 동기화 (Evernote 설정 › 폴더 동기화): 컴퓨터의 폴더를 노트북 하나에 연결하면
 * 그 폴더에 새로 생긴 파일을 노트로 가져온다(한쪽 방향, 폴더의 파일은 그대로 둔다).
 * - 폴더를 고르고 읽는 일은 Rust(src-tauri/src/folders.rs)가 한다. 화면은 사용자가 고른 폴더 안만 읽을 수 있다.
 * - 설정과 '이미 가져온 파일' 기록은 계정 사본마다 따로 (localStorage `sn.folderSync:<db 이름>`).
 * - 앱을 켤 때와 5분마다, '변경 사항 적용'을 누를 때 훑는다. 처음 연결하면 이미 있던 파일도 가져온다.
 */
import { isDesktop } from './platform';
import { checkFileSize, cleanFileName, guessMime, isImageMime, ATTACHMENT_NODE, IMAGE_NODE } from '../core/files';

export interface SyncFolder {
  path: string;
  /** 가져올 노트북 (null이면 적용할 때 폴더 이름으로 새 노트북) */
  notebookGuid: string | null;
  includeSub: boolean;
}
export interface FolderFile {
  rel: string;
  size: number;
  modified: number;
}
interface Stored {
  folders: SyncFolder[];
  /** 폴더 → (상대 경로 → 가져온 때의 수정 시각) */
  seen: Record<string, Record<string, number>>;
}

export const FOLDER_SYNC_MINUTES = 5;
const core = () => import('@tauri-apps/api/core');

// ── Rust 부르기 ──
export async function pickFolder(): Promise<string | null> {
  return (await core()).invoke<string | null>('folder_sync_pick');
}
export async function forgetFolder(root: string) {
  await (await core()).invoke('folder_sync_forget', { root });
}
export async function scanFolder(root: string, recursive: boolean): Promise<FolderFile[]> {
  return (await core()).invoke<FolderFile[]>('folder_sync_scan', { root, recursive });
}
export async function readFolderFile(root: string, rel: string): Promise<ArrayBuffer> {
  const r = await (await core()).invoke<ArrayBuffer | number[]>('folder_sync_read', { root, rel });
  return r instanceof ArrayBuffer ? r : new Uint8Array(r).buffer;
}

// ── 설정 ──
const key = (dbName: string) => `sn.folderSync:${dbName}`;
export function loadFolderSync(dbName: string): Stored {
  try {
    const v = JSON.parse(localStorage.getItem(key(dbName)) ?? 'null') as Stored | null;
    return { folders: Array.isArray(v?.folders) ? v!.folders : [], seen: v?.seen && typeof v.seen === 'object' ? v.seen : {} };
  } catch {
    return { folders: [], seen: {} };
  }
}
export function saveFolderSync(dbName: string, s: Stored) {
  localStorage.setItem(key(dbName), JSON.stringify(s));
  window.dispatchEvent(new Event('sn:folder-sync'));
}

/** 폴더 경로의 마지막 이름 (노트북 이름 기본값) */
export const folderName = (p: string) => p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || p;

/** 가져올 파일: 아직 가져오지 않았거나, 가져온 뒤 고쳐진 것. 너무 큰 파일은 건너뛴다 */
export function filesToImport(files: FolderFile[], seen: Record<string, number> = {}): { take: FolderFile[]; tooBig: FolderFile[] } {
  const take: FolderFile[] = [];
  const tooBig: FolderFile[] = [];
  for (const f of files) {
    const was = seen[f.rel];
    if (was !== undefined && was >= f.modified) continue;
    if (checkFileSize(f.size)) tooBig.push(f);
    else take.push(f);
  }
  take.sort((a, b) => a.modified - b.modified || a.rel.localeCompare(b.rel));
  return { take, tooBig };
}

const TEXT_EXT = /\.(txt|md|markdown)$/i;
/** 파일 → 노트 제목·본문 (글 파일은 글로, 그림은 그림으로, 나머지는 첨부로) */
export function fileNoteContent(rel: string, data: ArrayBuffer, hash: string | null): { title: string; content: unknown } {
  const name = cleanFileName(rel);
  const title = name.replace(/\.[^.]{1,8}$/, '') || name;
  if (TEXT_EXT.test(name)) {
    const text = new TextDecoder().decode(data).replace(/^﻿/, '');
    const paras = text.split(/\r?\n/).slice(0, 20000);
    return { title, content: { type: 'doc', content: paras.map((t) => (t ? { type: 'paragraph', content: [{ type: 'text', text: t }] } : { type: 'paragraph' })) } };
  }
  const mime = guessMime(name);
  const node = isImageMime(mime)
    ? { type: IMAGE_NODE, attrs: { hash, mime, size: data.byteLength, fileName: name } }
    : { type: ATTACHMENT_NODE, attrs: { hash, mime, size: data.byteLength, fileName: name } };
  return { title, content: { type: 'doc', content: [node, { type: 'paragraph' }] } };
}

export interface FolderSyncDeps {
  dbName: string;
  createNotebook(name: string): Promise<{ guid: string }>;
  notebookExists(guid: string): Promise<boolean>;
  storeFile(data: ArrayBuffer, mime: string): Promise<string>;
  createNote(notebookGuid: string, init: { title: string; content: unknown }): Promise<unknown>;
  /** 테스트에서 바꿔 끼움 */
  scan?: typeof scanFolder;
  read?: typeof readFolderFile;
}

export interface FolderSyncResult {
  imported: number;
  skipped: string[];
  errors: string[];
}

let running: Promise<FolderSyncResult> | null = null;

/** 연결한 폴더를 모두 훑어 새 파일을 노트로. 이미 도는 중이면 그 결과를 기다린다 */
export function runFolderSync(deps: FolderSyncDeps): Promise<FolderSyncResult> {
  running ??= doSync(deps).finally(() => { running = null; });
  return running;
}

async function doSync(deps: FolderSyncDeps): Promise<FolderSyncResult> {
  const scan = deps.scan ?? scanFolder;
  const read = deps.read ?? readFolderFile;
  const st = loadFolderSync(deps.dbName);
  const out: FolderSyncResult = { imported: 0, skipped: [], errors: [] };
  let changed = false;
  for (const f of st.folders) {
    try {
      // 노트북이 없거나 지워졌으면 폴더 이름으로 새로
      if (!f.notebookGuid || !(await deps.notebookExists(f.notebookGuid))) {
        f.notebookGuid = (await deps.createNotebook(folderName(f.path))).guid;
        changed = true;
      }
      const files = await scan(f.path, f.includeSub);
      const seen = (st.seen[f.path] ??= {});
      const { take, tooBig } = filesToImport(files, seen);
      for (const b of tooBig) {
        out.skipped.push(`${folderName(f.path)}/${b.rel}`);
        seen[b.rel] = b.modified;
        changed = true;
      }
      for (const file of take.slice(0, 200)) {
        try {
          const data = await read(f.path, file.rel);
          const mime = guessMime(file.rel);
          const hash = TEXT_EXT.test(file.rel) ? null : await deps.storeFile(data, mime);
          await deps.createNote(f.notebookGuid, fileNoteContent(file.rel, data, hash));
          out.imported++;
        } catch (e) {
          out.errors.push(`${file.rel}: ${e instanceof Error ? e.message : String(e)}`);
        }
        // 실패한 파일도 기록해 5분마다 같은 오류를 되풀이하지 않는다 (파일을 고치면 다시 가져옴)
        seen[file.rel] = file.modified;
        changed = true;
      }
    } catch (e) {
      out.errors.push(`${f.path}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  if (changed) {
    // 도는 사이 설정 창에서 바꾼 폴더 목록은 살린다
    const now = loadFolderSync(deps.dbName);
    saveFolderSync(deps.dbName, {
      folders: now.folders.map((x) => ({ ...x, notebookGuid: x.notebookGuid ?? st.folders.find((y) => y.path === x.path)?.notebookGuid ?? null })),
      seen: Object.fromEntries(now.folders.map((x) => [x.path, { ...(now.seen[x.path] ?? {}), ...(st.seen[x.path] ?? {}) }])),
    });
  }
  return out;
}

/** 앱을 켤 때와 몇 분마다 (데스크톱 메인 창에서만 부른다). 끄는 함수를 돌려준다 */
export function startFolderSync(deps: FolderSyncDeps, onResult?: (r: FolderSyncResult) => void): () => void {
  if (!isDesktop) return () => {};
  const tick = () => {
    if (!loadFolderSync(deps.dbName).folders.length) return;
    void runFolderSync(deps).then((r) => onResult?.(r), () => undefined);
  };
  const first = setTimeout(tick, 4000);
  const every = setInterval(tick, FOLDER_SYNC_MINUTES * 60_000);
  return () => { clearTimeout(first); clearInterval(every); };
}
