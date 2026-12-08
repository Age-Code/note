/** 편집기 메시지 처리 중 기기·웹이 같은 부분 (첨부 읽기·열기) */
import { Platform } from 'react-native';
import { blobs } from '../lib/blobs';
import { ensureFile } from '../lib/server';
import type { FileScope } from '@core/fileApi';
import type { FromEditor, ToEditor } from './protocol';

export interface EditorEvents {
  onChange?(content: unknown): void;
  onState?(active: Extract<FromEditor, { type: 'state' }>['active']): void;
  onFocus?(focused: boolean): void;
  onReady?(): void;
  onError?(message: string): void;
  /** 첨부를 받아 올 곳 (기본: 내 파일). 공유받은 노트는 { kind: 'shared', owner, guid } */
  files?: FileScope;
}

/** 첨부 하나를 data: 주소로 (없거나 못 받으면 null) */
async function dataUrlOf(hash: string, mime: string, scope?: FileScope): Promise<string | null> {
  try {
    if (!(await ensureFile(hash, mime, scope))) return null;
    const b64 = blobs.readBase64(hash);
    return b64 ? `data:${mime};base64,${b64}` : null;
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
  }
}
