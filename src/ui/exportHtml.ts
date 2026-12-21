/**
 * HTML로 내보내기 (노트 하나 · 노트북 전체)와 노트북 전체 인쇄·PDF.
 * 노트 JSON → 편집기와 같은 확장으로 HTML(generateHTML) → 그림은 이 기기의 첨부로 채우고(data: 주소라 파일 하나로 열림), 수식은 KaTeX로 그린다.
 */
import { generateHTML } from '@tiptap/core';
import katex from 'katex';
import type { Note } from '../core/types';
import { noteExtensions, myFiles } from './Editor';
import { saveText } from '../db/enexIO';
import { printNotes } from './printNote';

const safeName = (s: string) => (s || '제목 없음').replace(/[\\/:*?"<>|]/g, '_');

function toDataUrl(data: ArrayBuffer, mime: string): string {
  let bin = '';
  const b = new Uint8Array(data);
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return `data:${mime};base64,${btoa(bin)}`;
}

/** 노트 본문을 그린 요소 (urls: data=파일 하나에 담기, blob=인쇄용) */
export async function renderNoteBody(content: unknown, urls: 'data' | 'blob', /** 그림 주소를 직접 정할 때 (일기 공유 링크) */ resolve?: (hash: string) => string): Promise<HTMLElement> {
  const div = document.createElement('div');
  div.className = 'sn-prose';
  try {
    div.innerHTML = generateHTML(content as never, noteExtensions(''));
  } catch {
    div.textContent = '(이 노트는 그리지 못했습니다)';
    return div;
  }
  for (const img of [...div.querySelectorAll<HTMLImageElement>('img[data-hash]')]) {
    const hash = img.getAttribute('data-hash')!;
    const mime = img.getAttribute('data-mime') || 'image/png';
    try {
      if (resolve) {
        img.src = resolve(hash);
        img.loading = 'lazy';
      } else if (urls === 'blob') {
        const u = await myFiles.url(hash, mime);
        if (u) img.src = u;
      } else {
        const f = await myFiles.read(hash);
        if (f) img.src = toDataUrl(f.data, f.mime || mime);
      }
    } catch {
      /* 이 기기에 없는 첨부는 빈 그림으로 */
    }
    const al = img.getAttribute('data-align');
    if (al) img.style.cssText = `float:${al};max-width:50%;margin:${al === 'left' ? '4px 16px 8px 0' : '4px 0 8px 16px'}`;
    else img.style.maxWidth = '100%';
  }
  // 첨부 파일은 이름만
  div.querySelectorAll('[data-type="attachment"], div[data-hash]').forEach((e) => {
    const name = e.getAttribute('data-file-name') || '첨부 파일';
    const s = document.createElement('p');
    s.textContent = `📎 ${name}`;
    e.replaceWith(s);
  });
  div.querySelectorAll<HTMLElement>('[data-latex]').forEach((e) => {
    try {
      e.innerHTML = katex.renderToString(e.getAttribute('data-latex') ?? '', { displayMode: e.tagName === 'DIV', throwOnError: false, output: 'mathml' });
    } catch {
      e.textContent = e.getAttribute('data-latex') ?? '';
    }
  });
  return div;
}

const CSS = `body{font:15px/1.65 -apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans KR',sans-serif;color:#222;max-width:820px;margin:32px auto;padding:0 20px}
h1.note-title{font-size:26px;margin:40px 0 4px}.meta{color:#888;font-size:12px;margin-bottom:16px}section+section{border-top:1px solid #ddd;margin-top:32px}
img{height:auto;border-radius:6px}table{border-collapse:collapse}td,th{border:1px solid #ccc;padding:4px 8px}pre{background:#f5f5f5;padding:10px;border-radius:6px;overflow:auto}
blockquote{border-left:3px solid #ddd;margin:0;padding-left:12px;color:#555}ul[data-type=taskList]{list-style:none;padding-left:4px}
[data-type=callout]{background:#f3f6fb;border-radius:8px;padding:8px 12px}.sn-linkcard a{display:block;border:1px solid #ddd;border-radius:8px;padding:8px 12px}
mark{background:#fff3a3;color:inherit;border-radius:2px}.sn-pagebreak{break-after:page;page-break-after:always;border:0;height:0;margin:0}.sn-pagebreak span{display:none}`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const when = (t: number) => new Date(t).toLocaleString('ko-KR');

export async function notesHtml(docTitle: string, notes: Note[]): Promise<string> {
  const parts: string[] = [];
  for (const n of notes) {
    const body = await renderNoteBody(n.content, 'data');
    parts.push(`<section><h1 class="note-title">${esc(n.title || '제목 없음')}</h1><div class="meta">만든 날짜 ${esc(when(n.created))} · 수정 ${esc(when(n.updated))}</div>${body.innerHTML}</section>`);
  }
  return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(docTitle)}</title><style>${CSS}</style></head><body>${parts.join('\n')}</body></html>`;
}

export async function exportNotesHtml(docTitle: string, notes: Note[]) {
  saveText(`${safeName(docTitle)}.html`, await notesHtml(docTitle, notes), 'text/html;charset=utf-8');
}

/** 노트북 전체 인쇄 → PDF로 저장 */
export async function printNotebook(title: string, notes: Note[]) {
  const items: { title: string; meta: string; body: HTMLElement }[] = [];
  for (const n of notes) items.push({ title: n.title || '제목 없음', meta: `수정 ${when(n.updated)}`, body: await renderNoteBody(n.content, 'blob') });
  printNotes(title, items);
}
