/**
 * PDF 주석: 쪽마다 pdfjs로 그려 보여 주고, 저장할 때 pdf-lib로 원래 PDF 위에 그린 것을 겹친다(글자는 그대로 남음).
 * 무거워서(pdfjs·pdf-lib) 쓸 때만 불러오고, 휴대폰 편집기 묶음에는 넣지 않는다(mobile/editor/vite.config.mjs).
 */
import { drawAll, type Shape } from '../../core/sketch';
import type { SketchPage } from './Annotator';
import { canvasBytes } from './annotate';

/** PDF 쪽을 그릴 때 너비 (픽셀) */
const PDF_WIDTH = 1240;
const MAX_PDF_PAGES = 60;

async function pdfjs() {
  const lib = await import('pdfjs-dist');
  if (!lib.GlobalWorkerOptions.workerSrc) {
    lib.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  }
  return lib;
}

export async function pdfSketch(data: ArrayBuffer): Promise<{ pages: SketchPage[]; total: number; save(shapes: Shape[][]): Promise<ArrayBuffer> }> {
  const lib = await pdfjs();
  // pdfjs는 받은 버퍼를 워커로 넘겨 비우므로 사본을 준다 (저장 때 원본이 필요)
  const doc = await lib.getDocument({ data: new Uint8Array(data.slice(0)) }).promise;
  const total = doc.numPages;
  const pages: SketchPage[] = [];
  for (let i = 1; i <= Math.min(total, MAX_PDF_PAGES); i++) {
    const pg = await doc.getPage(i);
    const vp1 = pg.getViewport({ scale: 1 });
    const vp = pg.getViewport({ scale: PDF_WIDTH / vp1.width });
    pages.push({
      width: Math.round(vp.width),
      height: Math.round(vp.height),
      paint: async (ctx) => {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
        await pg.render({ canvas: ctx.canvas, canvasContext: ctx, viewport: vp }).promise;
      },
    });
  }
  return {
    pages,
    total,
    async save(shapes) {
      const { PDFDocument, degrees } = await import('pdf-lib');
      const out = await PDFDocument.load(data, { ignoreEncryption: true });
      const outPages = out.getPages();
      for (let i = 0; i < pages.length; i++) {
        const list = shapes[i] ?? [];
        if (!list.length || !outPages[i]) continue;
        const c = document.createElement('canvas');
        c.width = pages[i].width;
        c.height = pages[i].height;
        drawAll(c.getContext('2d')!, list);
        const png = await out.embedPng(await canvasBytes(c));
        const p = outPages[i];
        const box = p.getCropBox();
        const rot = ((p.getRotation().angle % 360) + 360) % 360;
        // 화면에 보인 쪽(돌린 뒤)에 맞춰 겹친다
        if (rot === 0) p.drawImage(png, { x: box.x, y: box.y, width: box.width, height: box.height });
        else if (rot === 90) p.drawImage(png, { x: box.x + box.width, y: box.y, width: box.height, height: box.width, rotate: degrees(90) });
        else if (rot === 180) p.drawImage(png, { x: box.x + box.width, y: box.y + box.height, width: box.width, height: box.height, rotate: degrees(180) });
        else p.drawImage(png, { x: box.x, y: box.y + box.height, width: box.height, height: box.width, rotate: degrees(270) });
      }
      const bytes = await out.save();
      return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    },
  };
}
