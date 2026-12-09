/** 첨부 파일 내용(기기): 앱 문서 폴더 files/<해시> */
import { Directory, File, Paths } from 'expo-file-system';

const dir = new Directory(Paths.document, 'files');
const ensure = () => {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
};
// 해시는 노트 본문(공유받은 노트면 남이 쓴 것)에서 온다. '../' 같은 값으로 앱의 다른 파일을 읽거나 쓰지 못하게 모양을 확인한다.
const HASH = /^[0-9a-f]{32}$/;
const fileOf = (hash: string) => {
  if (!HASH.test(hash)) throw new Error('파일 해시 형식이 올바르지 않습니다.');
  return new File(dir, hash);
};

export const blobs = {
  has: (hash: string) => HASH.test(hash) && fileOf(hash).exists,
  write(hash: string, bytes: Uint8Array) {
    ensure();
    const f = fileOf(hash);
    if (!f.exists) f.create();
    f.writeSync(bytes);
  },
  readBase64: (hash: string): string | null => (blobs.has(hash) ? fileOf(hash).base64Sync() : null),
  readBytes: (hash: string): Uint8Array | null => (blobs.has(hash) ? fileOf(hash).bytesSync() : null),
  uri: (hash: string) => fileOf(hash).uri,
  remove(hash: string) {
    const f = fileOf(hash);
    if (f.exists) f.delete();
  },
  clear() {
    if (dir.exists) dir.delete();
  },
  /** 서버에서 바로 파일로 받는다 (없으면 false) */
  async download(url: string, hash: string, headers: Record<string, string>): Promise<boolean> {
    ensure();
    fileOf(hash); // 모양 확인
    const tmp = new File(Paths.cache, `dl-${hash}`);
    if (tmp.exists) tmp.delete();
    try {
      await File.downloadFileAsync(url, tmp, { headers, idempotent: true });
    } catch (e) {
      if (/404/.test(String(e))) return false;
      throw e;
    }
    const f = fileOf(hash);
    if (f.exists) f.delete();
    await tmp.move(f);
    return true;
  },
};
