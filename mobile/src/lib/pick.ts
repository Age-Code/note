/** 사진·카메라·파일 고르기 → 이 기기에 저장 → 편집기에 넣을 노드 */
import { Platform } from 'react-native';
import { rememberPicked } from './diary';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { base64ToBytes } from '@core/enex';
import { checkFileSize, cleanFileName, guessMime, isImageMime } from '@core/files';
import type { InsertNode } from '../editor/protocol';
import { storeFile } from './store';

/**
 * 파일 내용. 한도(25 MB)를 넘는 파일은 읽기 전에 거절한다 — 공유 메뉴로 받은 큰 동영상(수 GB)을
 * 통째로 메모리에 올렸다가 버리면 앱이 멈추거나 꺼진다. name은 오류 글에 쓴다.
 */
async function bytesOf(uri: string, name = '파일'): Promise<Uint8Array> {
  if (Platform.OS === 'web') {
    const blob = await (await fetch(uri)).blob();
    const tooBig = checkFileSize(blob.size);
    if (tooBig) throw new Error(`${name}: ${tooBig}`);
    return new Uint8Array(await blob.arrayBuffer());
  }
  const { File } = await import('expo-file-system');
  const f = new File(uri);
  const tooBig = checkFileSize(f.size ?? 0);
  if (tooBig) throw new Error(`${name}: ${tooBig}`);
  return f.bytes();
}

/**
 * 다른 앱이 공유 메뉴로 'file://이 앱의 내부 폴더/…'를 보내면 이 앱 권한으로 읽혀 노트(→ 서버)에 올라갈 수 있다.
 * 공유받은 파일은 캐시로 복사돼 오므로, 앱 문서 폴더(노트 DB·첨부)나 안드로이드 앱 데이터 폴더의 내부 파일은 거절한다.
 */
async function isAppPrivate(uri: string): Promise<boolean> {
  if (Platform.OS === 'web' || !/^file:/i.test(uri)) return false;
  let path = uri;
  try {
    path = decodeURI(uri);
  } catch {
    /* 그대로 */
  }
  if (/\/\.\.(\/|$)/.test(path)) return true;
  if (/\/(shared_prefs|databases|no_backup|SQLite)(\/|$)/i.test(path)) return true;
  const { Paths } = await import('expo-file-system');
  const doc = Paths.document.uri;
  return !!doc && path.startsWith(doc.endsWith('/') ? doc : `${doc}/`);
}

function toNode(bytes: Uint8Array, name: string, mimeGiven: string | undefined, dim?: { width?: number; height?: number }): InsertNode {
  const tooBig = checkFileSize(bytes.byteLength);
  if (tooBig) throw new Error(`${name}: ${tooBig}`);
  const fileName = cleanFileName(name);
  const mime = guessMime(fileName, mimeGiven ?? '');
  const hash = storeFile(bytes, mime);
  if (isImageMime(mime)) return { type: 'image', attrs: { hash, mime, size: bytes.byteLength, fileName, width: dim?.width ?? null, height: dim?.height ?? null } };
  return { type: 'attachment', attrs: { hash, mime, size: bytes.byteLength, fileName } };
}

/** 다른 앱이 공유한 파일(이 앱 캐시에 복사된 것) → 노드 */
export async function fileNode(uri: string, name: string, mime?: string): Promise<InsertNode> {
  if (await isAppPrivate(uri)) throw new Error(`${name}: 이 앱 내부 파일은 받을 수 없습니다.`);
  return toNode(await bytesOf(uri, name), name, mime);
}

/** 일기에 넣을 원본 사진의 크기 한도. 원본은 촬영 정보를 읽을 때만 쓰고, 저장하는 것은 다시 압축한 사진이다 */
const MAX_ORIGINAL = 100 * 1024 * 1024;

/**
 * 안드로이드 일기: 촬영 위치가 남아 있는 원본으로 사진을 고른다.
 * 시스템 사진 선택기는 앱에 넘기는 사진에서 GPS를 지우고, 사진만 고르는 ACTION_GET_CONTENT(image-picker의 legacy)도
 * 안드로이드 14에서는 그 선택기로 넘어간다. 그래서 문서 선택 화면(ACTION_OPEN_DOCUMENT)을 쓴다.
 * 저장하는 사진은 다시 압축해 위치가 남지 않고, 위치는 일기 칸에만 들어간다.
 */
async function pickOriginalImages(): Promise<InsertNode[]> {
  const r = await DocumentPicker.getDocumentAsync({ type: 'image/*', multiple: true, copyToCacheDirectory: true });
  if (r.canceled) return [];
  const { File } = await import('expo-file-system');
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const out: InsertNode[] = [];
  for (const a of r.assets) {
    const src = new File(a.uri);
    try {
      if ((src.size ?? 0) > MAX_ORIGINAL) throw new Error(`${a.name}: 사진이 너무 큽니다.`);
      const mime = guessMime(a.name, a.mimeType ?? '');
      if (mime === 'image/gif') { // 움직임을 지키려고 그대로 (GIF에는 촬영 정보가 없다)
        out.push(toNode(await bytesOf(a.uri, a.name), a.name, mime));
        continue;
      }
      const original = await src.bytes();
      const png = mime === 'image/png';
      const ctx = ImageManipulator.manipulate(a.uri);
      const img = await ctx.renderAsync().catch(() => { throw new Error(`${a.name}: 읽을 수 없는 사진입니다.`); });
      try {
        const saved = await img.saveAsync(png ? { format: SaveFormat.PNG } : { format: SaveFormat.JPEG, compress: 0.85 });
        const small = new File(saved.uri);
        const name = png ? a.name : a.name.replace(/\.[^.]*$/, '') + '.jpg';
        const node = toNode(await small.bytes(), name, png ? 'image/png' : 'image/jpeg', { width: saved.width, height: saved.height });
        small.delete();
        if ('hash' in node.attrs) rememberPicked(node.attrs.hash, null, original);
        out.push(node);
      } finally {
        img.release();
        ctx.release();
      }
    } finally {
      if (src.exists) src.delete();
    }
  }
  return out;
}

/** keepLocation: 일기처럼 촬영 위치가 필요할 때 (안드로이드만 다르게 고른다) */
export async function pickImages(camera = false, keepLocation = false): Promise<InsertNode[]> {
  if (keepLocation && !camera && Platform.OS === 'android') return pickOriginalImages();
  // exif: 일기에 쓰는 촬영 시각·GPS (다시 압축한 사진 바이트에는 EXIF가 없어 고르기 결과로 받는다)
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85, base64: true, allowsMultipleSelection: !camera, exif: true };
  if (camera) {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) throw new Error('카메라 권한이 없습니다. 설정에서 허용하세요.');
  }
  const r = camera ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled) return [];
  const out: InsertNode[] = [];
  for (const a of r.assets) {
    const bytes = a.base64 ? base64ToBytes(a.base64) : await bytesOf(a.uri);
    const ext = (a.mimeType?.split('/')[1] ?? 'jpg').replace('jpeg', 'jpg');
    const node = toNode(bytes, a.fileName ?? `사진 ${new Date().toLocaleString('ko-KR')}.${ext}`, a.mimeType, { width: a.width, height: a.height });
    if ('hash' in node.attrs) rememberPicked(node.attrs.hash, a.exif as Record<string, unknown> | null | undefined, bytes);
    out.push(node);
  }
  return out;
}

export async function pickFiles(): Promise<InsertNode[]> {
  const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (r.canceled) return [];
  const out: InsertNode[] = [];
  for (const a of r.assets) out.push(toNode(await bytesOf(a.uri, a.name), a.name, a.mimeType ?? undefined));
  return out;
}
