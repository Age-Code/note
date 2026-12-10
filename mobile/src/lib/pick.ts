/** 사진·카메라·파일 고르기 → 이 기기에 저장 → 편집기에 넣을 노드 */
import { Platform } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import * as DocumentPicker from 'expo-document-picker';
import { base64ToBytes } from '@core/enex';
import { checkFileSize, cleanFileName, guessMime, isImageMime } from '@core/files';
import type { InsertNode } from '../editor/protocol';
import { storeFile } from './store';

async function bytesOf(uri: string): Promise<Uint8Array> {
  if (Platform.OS === 'web') return new Uint8Array(await (await fetch(uri)).arrayBuffer());
  const { File } = await import('expo-file-system');
  return new File(uri).bytes();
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
  return toNode(await bytesOf(uri), name, mime);
}

export async function pickImages(camera = false): Promise<InsertNode[]> {
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.85, base64: true, allowsMultipleSelection: !camera, exif: false };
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
    out.push(toNode(bytes, a.fileName ?? `사진 ${new Date().toLocaleString('ko-KR')}.${ext}`, a.mimeType, { width: a.width, height: a.height }));
  }
  return out;
}

export async function pickFiles(): Promise<InsertNode[]> {
  const r = await DocumentPicker.getDocumentAsync({ multiple: true, copyToCacheDirectory: true });
  if (r.canceled) return [];
  const out: InsertNode[] = [];
  for (const a of r.assets) out.push(toNode(await bytesOf(a.uri), a.name, a.mimeType ?? undefined));
  return out;
}
