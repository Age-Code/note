/**
 * 편집기가 사진을 넣는 순간 읽은 촬영 정보(EXIF) 기억. 아이폰 HEIC는 JPEG로 바꾸면 EXIF가 사라지므로 바꾸기 전에 읽어 둔다.
 * 저장소(Dexie)를 부르지 않는 가벼운 모듈이라 휴대폰 편집기 묶음에 넣어도 된다.
 */
import { hasCoords, type PhotoMeta } from './diary';

const fresh = new Map<string, PhotoMeta>();

export function rememberPhotoMeta(hash: string, meta: PhotoMeta) {
  if (meta.t || hasCoords(meta)) fresh.set(hash, meta);
}

export const freshPhotoMeta = (hash: string): PhotoMeta | undefined => fresh.get(hash);
