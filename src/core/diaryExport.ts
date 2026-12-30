/**
 * 일기 여행기 내보내기의 공용 규칙 (웹·휴대폰): 기간 고르기, 항목 제목·정보 줄, Word 블록, PDF용 HTML.
 * 사진 읽기·줄이기는 화면마다 달라서 부르는 쪽이 준다.
 */
import { autoTitle, formatDiaryDate, weatherLine, type DiaryNote } from './diary';
import { docBlocks, type DocxBlock, type Run } from './docx';
import { bytesToBase64 } from './enex';

export interface ExportPhoto { data: Uint8Array; mime: string; width: number; height: number }

export const entryTitle = (n: DiaryNote) => n.title || autoTitle(n.diary) || '일기';
export function entryMeta(n: DiaryNote): string {
  const d = n.diary;
  return [formatDiaryDate(d.occurredAt), d.placeName, weatherLine(d.weather), Array.isArray(d.people) && d.people.length ? `함께: ${d.people.join(', ')}` : ''].filter(Boolean).join(' · ');
}
export const byDate = (list: DiaryNote[]) => [...list].sort((a, b) => a.diary.occurredAt - b.diary.occurredAt);
/** 날짜순 목록의 기간 이름 */
export function rangeLabel(list: DiaryNote[]): string {
  if (!list.length) return '';
  const a = formatDiaryDate(list[0].diary.occurredAt, false);
  const b = formatDiaryDate(list[list.length - 1].diary.occurredAt, false);
  return a === b ? a : `${a} ~ ${b}`;
}

const day = (s: string, plus = 0) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d + plus).getTime(); };
/**
 * 시작·끝 날짜('YYYY-MM-DD', 끝 날 포함) 안의 일기, 날짜순.
 * 끝은 다음 날 0시: 24시간을 더하면 서머타임이 바뀌는 날에 한 시간이 빠지거나 겹친다
 */
export function inDays(list: DiaryNote[], from: string, to: string): DiaryNote[] {
  const a = day(from);
  const b = day(to, 1);
  return byDate(list).filter((n) => n.diary.occurredAt >= a && n.diary.occurredAt < b);
}

export const exportFileName = (title: string, ext: string) => `${title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) || '일기'}.${ext}`;

/** 고른 일기들 → 한 문서의 블록 (사진 내용까지). 못 읽은 사진은 빠지고, 몇 장인지 돌려준다 */
export async function diaryBlocks(title: string, list: DiaryNote[], photo: (hash: string) => Promise<ExportPhoto | null>, onEntry?: (i: number, total: number) => void): Promise<{ blocks: DocxBlock[]; missing: number }> {
  const sorted = byDate(list);
  let missing = 0;
  const blocks: DocxBlock[] = [{ kind: 'title', runs: [{ text: title }] }, { kind: 'meta', runs: [{ text: `${rangeLabel(sorted)} · 일기 ${sorted.length}개` }] }];
  for (const [i, n] of sorted.entries()) {
    onEntry?.(i + 1, sorted.length);
    blocks.push({ kind: 'h1', runs: [{ text: entryTitle(n) }] }, { kind: 'meta', runs: [{ text: entryMeta(n) }] });
    for (const b of docBlocks(n.content)) {
      if (b.kind !== 'image') { blocks.push(b); continue; }
      const p = await photo(b.hash);
      if (p) blocks.push({ ...b, ...p });
      else missing++;
    }
  }
  return { blocks, missing };
}

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const runHtml = (r: Run) => {
  let h = esc(r.text).replace(/\n/g, '<br>');
  if (r.bold) h = `<b>${h}</b>`;
  if (r.italic) h = `<i>${h}</i>`;
  if (r.underline) h = `<u>${h}</u>`;
  if (r.strike) h = `<s>${h}</s>`;
  return h;
};
const runsHtml = (rs: Run[]) => rs.map(runHtml).join('');

const CSS = `@page{margin:16mm 14mm}body{font:11pt/1.6 -apple-system,'Noto Sans KR','Noto Sans CJK KR',sans-serif;color:#222;margin:0}
h1.t{font-size:20pt;margin:0 0 4pt}h1{font-size:16pt;margin:22pt 0 2pt;break-after:avoid}h2{font-size:13pt;margin:12pt 0 4pt}h3{font-size:11.5pt;margin:10pt 0 4pt}
.m{color:#777;font-size:9pt;margin:0 0 8pt}p{margin:0 0 6pt;white-space:pre-wrap;overflow-wrap:anywhere}blockquote{margin:0 0 6pt;padding-left:9pt;border-left:2pt solid #ddd;color:#555}
pre{background:#f3f3f3;padding:6pt;white-space:pre-wrap;font-size:9.5pt}figure{margin:6pt 0 10pt;text-align:center;break-inside:avoid}img{max-width:100%;max-height:230mm}figcaption{color:#777;font-size:9pt}
hr{border:0;border-top:1px solid #ccc}`;

/** 블록 → 파일 하나로 열리는 HTML (휴대폰의 PDF 만들기). 사진은 data: 주소로 담는다 */
export function blocksHtml(title: string, blocks: DocxBlock[]): string {
  const body = blocks.map((b) => {
    switch (b.kind) {
      case 'title': return `<h1 class="t">${runsHtml(b.runs)}</h1>`;
      case 'h1': case 'h2': case 'h3': return `<${b.kind}>${runsHtml(b.runs)}</${b.kind}>`;
      case 'meta': return `<p class="m">${runsHtml(b.runs)}</p>`;
      case 'quote': return `<blockquote>${runsHtml(b.runs)}</blockquote>`;
      case 'code': return `<pre>${runsHtml(b.runs)}</pre>`;
      case 'item': return `<p style="padding-left:${14 + b.level * 14}pt;text-indent:-12pt">${b.mark ? `${esc(b.mark)} ` : ''}${runsHtml(b.runs)}</p>`;
      case 'rule': return '<hr>';
      case 'pagebreak': return '<div style="break-after:page"></div>';
      case 'image': return b.data && b.mime && /^image\/(png|jpeg)$/.test(b.mime)
        ? `<figure><img src="data:${b.mime};base64,${bytesToBase64(b.data).replace(/\s/g, '')}">${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ''}</figure>` : '';
      default: return `<p>${runsHtml(b.runs) || '&nbsp;'}</p>`;
    }
  }).join('\n');
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${CSS}</style></head><body>${body}</body></html>`;
}
