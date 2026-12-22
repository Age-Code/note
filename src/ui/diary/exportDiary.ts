/**
 * 일기 여행기 내보내기: Word(.docx) 파일 · 인쇄/PDF. 고른 기간의 일기를 날짜순으로 한 문서에.
 * 사진은 이 기기(없으면 서버)에서 읽어, 너무 크면 긴 변 1600px JPEG로 줄여 넣는다(파일이 수백 MB가 되지 않게).
 */
import { buildDocx } from '../../core/docx';
import type { DiaryNote } from '../../core/diary';
import { byDate, diaryBlocks, entryMeta, entryTitle, exportFileName, type ExportPhoto } from '../../core/diaryExport';
import { saveBlob } from '../../db/enexIO';
import { myFiles } from '../Editor';
import { renderNoteBody } from '../exportHtml';
import { printNotes } from '../printNote';

const MAX_SIDE = 1600;

async function photo(hash: string): Promise<ExportPhoto | null> {
  const f = await myFiles.read(hash);
  if (!f) return null;
  try {
    const bmp = await createImageBitmap(new Blob([f.data], { type: f.mime }));
    const { width, height } = bmp;
    const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
    if (scale === 1 && /^image\/(png|jpeg)$/.test(f.mime) && f.data.byteLength < 3 * 1024 * 1024) {
      bmp.close();
      return { data: new Uint8Array(f.data), mime: f.mime, width, height };
    }
    const c = document.createElement('canvas');
    c.width = Math.round(width * scale);
    c.height = Math.round(height * scale);
    const g = c.getContext('2d')!;
    g.fillStyle = '#fff';
    g.fillRect(0, 0, c.width, c.height);
    g.drawImage(bmp, 0, 0, c.width, c.height);
    bmp.close();
    const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.85));
    return blob ? { data: new Uint8Array(await blob.arrayBuffer()), mime: 'image/jpeg', width: c.width, height: c.height } : null;
  } catch {
    return null;
  }
}

export async function exportDiaryDocx(title: string, list: DiaryNote[], onProgress?: (m: string) => void): Promise<void> {
  const { blocks } = await diaryBlocks(title, list, photo, (i, n) => onProgress?.(`Word 파일 만드는 중… (${i}/${n})`));
  const bytes = buildDocx(title, blocks);
  saveBlob(exportFileName(title, 'docx'), new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
}

/** 인쇄 창 → 'PDF로 저장' */
export async function printDiary(title: string, list: DiaryNote[]): Promise<void> {
  const items: { title: string; meta: string; body: HTMLElement }[] = [];
  for (const n of byDate(list)) items.push({ title: entryTitle(n), meta: entryMeta(n), body: await renderNoteBody(n.content, 'blob') });
  printNotes(title, items);
}
