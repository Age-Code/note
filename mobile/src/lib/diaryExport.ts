/** 휴대폰에서 여행기 내보내기: 고른 일기 → Word(.docx) · PDF 파일 → 공유 시트(저장·메일·메신저) */
import { Platform } from 'react-native';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { blocksHtml, diaryBlocks, exportFileName, type ExportPhoto } from '@core/diaryExport';
import { imageHashes, type DiaryNote } from '@core/diary';
import { buildDocx } from '@core/docx';
import { blobs } from './blobs';
import { ensureFile } from './server';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
/** 한 파일에 넣는 사진 수. 넘으면 휴대폰 메모리가 모자랄 수 있어 기간을 나누게 한다 */
export const MAX_EXPORT_PHOTOS = 400;

/** 사진이 많을수록 작게 줄인다 (파일을 메모리에서 한 번에 만들기 때문) */
const sideFor = (photos: number) => (photos > 150 ? 900 : photos > 50 ? 1200 : 1600);

async function readUri(uri: string): Promise<Uint8Array> {
  if (Platform.OS === 'web') return new Uint8Array(await (await fetch(uri)).arrayBuffer());
  const { File } = await import('expo-file-system');
  const f = new File(uri);
  const b = await f.bytes();
  f.delete();
  return b;
}

/** 긴 변을 side로 줄인 JPEG. 다시 압축하므로 사진 속 촬영 위치(EXIF)는 남지 않는다 */
async function photo(hash: string, mime: string, side: number): Promise<ExportPhoto | null> {
  try {
    if (!(await ensureFile(hash, mime))) return null;
    const ctx = ImageManipulator.manipulate(blobs.uri(hash).replace('application/octet-stream', mime));
    let img = await ctx.renderAsync();
    try {
      if (Math.max(img.width, img.height) > side) {
        const small = await ctx.resize(img.width >= img.height ? { width: side } : { height: side }).renderAsync();
        img.release();
        img = small;
      }
      const r = await img.saveAsync({ format: SaveFormat.JPEG, compress: 0.82 });
      return { data: await readUri(r.uri), mime: 'image/jpeg', width: r.width, height: r.height };
    } finally {
      img.release();
      ctx.release();
    }
  } catch {
    return null; // 읽을 수 없는 사진은 빼고 이어서 만든다 (몇 장인지 알려 준다)
  }
}

async function deliver(name: string, mime: string, uti: string, write: (path: string) => Promise<void>) {
  const { File, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  const f = new File(Paths.cache, name);
  if (f.exists) f.delete();
  await write(f.uri);
  await Sharing.shareAsync(f.uri, { mimeType: mime, UTI: uti, dialogTitle: name });
}

/** 만들어서 공유 시트를 연다. 빠진 사진 수를 돌려준다 */
export async function exportDiary(kind: 'docx' | 'pdf', title: string, list: DiaryNote[], onProgress: (m: string) => void): Promise<number> {
  const mimes = new Map(list.flatMap((n) => (n.resources ?? []).map((r) => [r.hash, r.mime] as const)));
  const count = list.reduce((s, n) => s + imageHashes(n.content).length, 0);
  if (count > MAX_EXPORT_PHOTOS) throw new Error(`사진이 ${count}장이라 한 파일로 만들기에 너무 많습니다. ${MAX_EXPORT_PHOTOS}장 아래로 기간을 나눠 주세요.`);
  const side = sideFor(count);
  const { blocks, missing } = await diaryBlocks(title, list, (h) => photo(h, mimes.get(h) ?? 'image/jpeg', side), (i, n) => onProgress(`파일 만드는 중… (${i}/${n})`));
  const name = exportFileName(title, kind);
  if (kind === 'docx') {
    const bytes = buildDocx(title, blocks);
    if (Platform.OS === 'web') {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([bytes as BlobPart], { type: DOCX }));
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
      return missing;
    }
    const { File } = await import('expo-file-system');
    await deliver(name, DOCX, 'org.openxmlformats.wordprocessingml.document', async (p) => { const f = new File(p); f.create(); f.writeSync(bytes); });
    return missing;
  }
  const html = blocksHtml(title, blocks);
  if (Platform.OS === 'web') {
    const w = window.open('', '_blank');
    if (!w) throw new Error('새 창을 열 수 없습니다.');
    w.document.write(html);
    w.document.close();
    w.onload = () => w.print();
    return missing;
  }
  onProgress('PDF로 바꾸는 중…');
  const Print = await import('expo-print');
  const { File } = await import('expo-file-system');
  const { uri } = await Print.printToFileAsync({ html });
  await deliver(name, 'application/pdf', 'com.adobe.pdf', async (p) => { const src = new File(uri); src.copySync(new File(p)); src.delete(); });
  return missing;
}
