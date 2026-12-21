/**
 * 일기 여행기 내보내기: Word(.docx) 파일 · 인쇄/PDF. 고른 기간의 일기를 날짜순으로 한 문서에.
 * 사진은 이 기기(없으면 서버)에서 읽어, 너무 크면 긴 변 1600px JPEG로 줄여 넣는다(파일이 수백 MB가 되지 않게).
 */
import { buildDocx, docBlocks, type DocxBlock } from '../../core/docx';
import { autoTitle, formatDiaryDate, weatherLine, type DiaryNote } from '../../core/diary';
import { saveBlob } from '../../db/enexIO';
import { myFiles } from '../Editor';
import { renderNoteBody } from '../exportHtml';
import { printNotes } from '../printNote';

const MAX_SIDE = 1600;

export const entryTitle = (n: DiaryNote) => n.title || autoTitle(n.diary) || '일기';
export function entryMeta(n: DiaryNote): string {
  const d = n.diary;
  return [formatDiaryDate(d.occurredAt), d.placeName, weatherLine(d.weather), Array.isArray(d.people) && d.people.length ? `함께: ${d.people.join(', ')}` : ''].filter(Boolean).join(' · ');
}
export function rangeLabel(list: DiaryNote[]): string {
  if (!list.length) return '';
  const a = formatDiaryDate(list[0].diary.occurredAt, false);
  const b = formatDiaryDate(list[list.length - 1].diary.occurredAt, false);
  return a === b ? a : `${a} ~ ${b}`;
}

async function photo(hash: string): Promise<{ data: Uint8Array; mime: string; width: number; height: number } | null> {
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
  const sorted = [...list].sort((a, b) => a.diary.occurredAt - b.diary.occurredAt);
  const blocks: DocxBlock[] = [{ kind: 'title', runs: [{ text: title }] }, { kind: 'meta', runs: [{ text: `${rangeLabel(sorted)} · 일기 ${sorted.length}개` }] }];
  for (const [i, n] of sorted.entries()) {
    onProgress?.(`Word 파일 만드는 중… (${i + 1}/${sorted.length})`);
    blocks.push({ kind: 'h1', runs: [{ text: entryTitle(n) }] }, { kind: 'meta', runs: [{ text: entryMeta(n) }] });
    for (const b of docBlocks(n.content)) {
      if (b.kind === 'image') {
        const p = await photo(b.hash);
        if (p) blocks.push({ ...b, ...p });
      } else blocks.push(b);
    }
  }
  const bytes = buildDocx(title, blocks);
  saveBlob(`${title.replace(/[\\/:*?"<>|]/g, '_') || '일기'}.docx`, new Blob([bytes as BlobPart], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
}

/** 인쇄 창 → 'PDF로 저장' */
export async function printDiary(title: string, list: DiaryNote[]): Promise<void> {
  const sorted = [...list].sort((a, b) => a.diary.occurredAt - b.diary.occurredAt);
  const items: { title: string; meta: string; body: HTMLElement }[] = [];
  for (const n of sorted) items.push({ title: entryTitle(n), meta: entryMeta(n), body: await renderNoteBody(n.content, 'blob') });
  printNotes(title, items);
}
