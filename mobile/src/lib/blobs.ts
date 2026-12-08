/** 첨부 파일 내용(기기): 앱 문서 폴더 files/<해시> */
import { Directory, File, Paths } from 'expo-file-system';

const dir = new Directory(Paths.document, 'files');
const ensure = () => {
  if (!dir.exists) dir.create({ intermediates: true, idempotent: true });
};
const fileOf = (hash: string) => new File(dir, hash);

export const blobs = {
  has: (hash: string) => fileOf(hash).exists,
  write(hash: string, bytes: Uint8Array) {
    ensure();
    const f = fileOf(hash);
    if (!f.exists) f.create();
    f.writeSync(bytes);
  },
  readBase64: (hash: string): string | null => (fileOf(hash).exists ? fileOf(hash).base64Sync() : null),
  readBytes: (hash: string): Uint8Array | null => (fileOf(hash).exists ? fileOf(hash).bytesSync() : null),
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
