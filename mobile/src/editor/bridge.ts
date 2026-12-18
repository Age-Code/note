/** 편집기 메시지 처리 중 기기·웹이 같은 부분 (첨부 읽기·열기) */
import { Linking, Platform } from 'react-native';
import { blobs } from '../lib/blobs';
import { ensureFile } from '../lib/server';
import type { FileScope } from '@core/fileApi';
import { blobSafeMime } from '@core/files';
import type { FoundItem, FromEditor, Snapshot, ToEditor } from './protocol';
import { base64ToBytes } from '@core/enex';
import { storeFile } from '../lib/store';

export interface EditorEvents {
  onChange?(content: unknown): void;
  onState?(active: Extract<FromEditor, { type: 'state' }>['active']): void;
  onFocus?(focused: boolean): void;
  onReady?(): void;
  onError?(message: string): void;
  /** 첨부를 받아 올 곳 (기본: 내 파일). 공유받은 노트는 { kind: 'shared', owner, guid } */
  files?: FileScope;
  /** [[ 노트 찾기 · @ 사람 찾기 (없으면 빈 목록) */
  onFind?(kind: 'notes' | 'people', query: string): Promise<FoundItem[]> | FoundItem[];
  /** 노트 링크를 눌렀을 때 */
  onOpenNote?(guid: string): void;
  /** 사람을 언급했을 때 */
  onMention?(email: string, label: string): void;
  /** 본문 작업 줄: 열기 · 끝냄 바꾸기 */
  onOpenTask?(guid: string): void;
  onToggleTask?(guid: string): void;
  /** 노트 안 찾기 결과 */
  onFindState?(index: number, total: number): void;
}

/** 첨부 하나를 data: 주소로 (없거나 못 받으면 null) */
async function dataUrlOf(hash: string, mime: string, scope?: FileScope): Promise<string | null> {
  try {
    if (!(await ensureFile(hash, mime, scope))) return null;
    const b64 = blobs.readBase64(hash);
    // 형식은 노트(남이 쓴 것일 수도)에 적힌 값이라 스크립트가 도는 형식(HTML 등)은 쓰지 않는다
    return b64 ? `data:${blobSafeMime(mime)};base64,${b64}` : null;
  } catch {
    return null;
  }
}

/** 첨부를 다른 앱으로 열기(공유 시트) */
async function openFile(hash: string, mime: string, fileName: string, onError?: (m: string) => void, scope?: FileScope) {
  if (!(await ensureFile(hash, mime, scope).catch(() => false))) return onError?.('파일을 불러오지 못했습니다. 인터넷 연결을 확인하세요.');
  if (Platform.OS === 'web') return;
  const { File, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const named = new File(Paths.cache, fileName.replace(/[\\/:*?"<>|]/g, '_') || hash);
  if (named.exists) named.delete();
  new File(blobs.uri(hash)).copySync(named);
  await Sharing.shareAsync(named.uri, { mimeType: mime, dialogTitle: fileName });
}

/** AI 편집: 편집기에 고른 글·전체 HTML을 달라고 하고 답을 기다린다 */
const snapshots = new Map<number, (s: Snapshot) => void>();
let nextId = 1;
export function requestSnapshot(post: (m: ToEditor) => void, timeoutMs = 3000): Promise<Snapshot> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { snapshots.delete(id); reject(new Error('편집기가 응답하지 않습니다.')); }, timeoutMs);
    snapshots.set(id, (s) => { clearTimeout(t); resolve(s); });
    post({ type: 'snapshot', id });
  });
}

/** 인쇄: 편집기에 지금 그려진 본문을 HTML로 달라고 한다 */
const prints = new Map<number, (html: string) => void>();
export function requestPrintHtml(post: (m: ToEditor) => void, timeoutMs = 8000): Promise<string> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => { prints.delete(id); reject(new Error('편집기가 응답하지 않습니다.')); }, timeoutMs);
    prints.set(id, (h) => { clearTimeout(t); resolve(h); });
    post({ type: 'printHtml', id });
  });
}

export function handleMessage(raw: string, post: (m: ToEditor) => void, ev: EditorEvents) {
  let m: FromEditor;
  try {
    m = JSON.parse(raw) as FromEditor;
  } catch {
    return;
  }
  switch (m.type) {
    case 'ready':
      return ev.onReady?.();
    case 'change':
      return ev.onChange?.(m.content);
    case 'state':
      return ev.onState?.(m.active);
    case 'focus':
      return ev.onFocus?.(m.focused);
    case 'needFile':
      void dataUrlOf(m.hash, m.mime, ev.files).then((dataUrl) => post({ type: 'file', id: m.id, dataUrl }));
      return;
    case 'openFile':
      void openFile(m.hash, m.mime, m.fileName, ev.onError, ev.files).catch((e) => ev.onError?.(String(e)));
      return;
    case 'error':
      return ev.onError?.(m.message);
    case 'find': {
      const id = m.id;
      void Promise.resolve(ev.onFind?.(m.kind, m.query) ?? [])
        .catch(() => [])
        .then((items) => post({ type: 'found', id, items: items.slice(0, 8) }));
      return;
    }
    case 'openNote':
      return ev.onOpenNote?.(m.guid);
    case 'openTask':
      return ev.onOpenTask?.(m.guid);
    case 'toggleTask':
      return ev.onToggleTask?.(m.guid);
    case 'findState':
      return ev.onFindState?.(m.index, m.total);
    case 'openUrl':
      if (/^https?:\/\//i.test(m.url)) void Linking.openURL(m.url).catch(() => undefined);
      return;
    case 'addFile': {
      // 내 노트에만 (공유받은 노트의 첨부는 주인의 공간에 올려야 해서 휴대폰에서는 아직 안 함)
      if (ev.files && ev.files.kind !== 'mine') return post({ type: 'added', id: m.id, hash: null, error: '공유받은 노트에서는 그린 그림을 저장할 수 없습니다.' });
      try {
        post({ type: 'added', id: m.id, hash: storeFile(base64ToBytes(m.base64), m.mime) });
      } catch (e) {
        post({ type: 'added', id: m.id, hash: null, error: e instanceof Error ? e.message : String(e) });
      }
      return;
    }
    case 'printHtml': {
      const done = prints.get(m.id);
      prints.delete(m.id);
      done?.(m.html);
      return;
    }
    case 'mentioned':
      return ev.onMention?.(m.email, m.label);
    case 'snapshot': {
      const done = snapshots.get(m.id);
      snapshots.delete(m.id);
      return done?.({ selection: m.selection, whole: m.whole, from: m.from, to: m.to });
    }
  }
}
