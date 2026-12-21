/** 사진 촬영 정보(EXIF) 기억 — 편집기가 사진을 넣을 때 읽어 두고, 일기 칸이 꺼내 쓴다 */
import { db as defaultDb, type NoteDB } from './db';
import type { PhotoMeta } from '../core/diary';
import { freshPhotoMeta } from '../core/photoFresh';
import { readPhotoMeta } from '../core/exif';
import { isImageMime } from '../core/files';

export { rememberPhotoMeta } from '../core/photoFresh';

/** 해시의 촬영 정보: 넣을 때 읽은 것, 없으면 저장된 파일에서 */
export async function photoMetaOf(hash: string, d: NoteDB = defaultDb): Promise<PhotoMeta> {
  const m = freshPhotoMeta(hash);
  if (m) return m;
  const row = await d.files.get(hash);
  return row && isImageMime(row.mime) ? readPhotoMeta(row.data) : {};
}

