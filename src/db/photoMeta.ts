/** 사진 촬영 정보(EXIF) 기억 — 편집기가 사진을 넣을 때 읽어 두고, 일기 칸이 꺼내 쓴다 */
import { db as defaultDb, type NoteDB } from './db';
import { hasCoords, type PhotoMeta } from '../core/diary';
import { readPhotoMeta } from '../core/exif';
import { isImageMime } from '../core/files';

/** 넣는 순간 읽은 정보 (아이폰 HEIC는 JPEG로 바꾸며 EXIF가 사라지므로 바꾸기 전에 읽어 둔다) */
const fresh = new Map<string, PhotoMeta>();
export function rememberPhotoMeta(hash: string, meta: PhotoMeta) {
  if (meta.t || hasCoords(meta)) fresh.set(hash, meta);
}

/** 해시의 촬영 정보: 넣을 때 읽은 것, 없으면 저장된 파일에서 */
export async function photoMetaOf(hash: string, d: NoteDB = defaultDb): Promise<PhotoMeta> {
  const m = fresh.get(hash);
  if (m) return m;
  const row = await d.files.get(hash);
  return row && isImageMime(row.mime) ? readPhotoMeta(row.data) : {};
}

