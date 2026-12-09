/**
 * 그림 주석 저장: 그린 것을 합쳐 새 PNG로 만든다. PDF는 annotatePdf.ts(무거워서 따로, 휴대폰 편집기에는 넣지 않음).
 */
import { drawAll, type Shape } from '../../core/sketch';
import type { SketchPage } from './Annotator';

/** 너무 큰 그림은 긴 변을 이만큼으로 줄여 그린다 */
const MAX_SIDE = 4096;

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('그림을 읽지 못했습니다.'));
    img.src = url;
  });
}

export function canvasBytes(c: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? b.arrayBuffer().then(resolve, reject) : reject(new Error('그림을 만들지 못했습니다.'))), 'image/png'));
}

export async function imageSketch(url: string): Promise<{ pages: SketchPage[]; save(shapes: Shape[][]): Promise<{ data: ArrayBuffer; width: number; height: number }> }> {
  const img = await loadImage(url);
  const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
  const width = Math.round(img.naturalWidth * k), height = Math.round(img.naturalHeight * k);
  const page: SketchPage = { width, height, paint: (ctx) => ctx.drawImage(img, 0, 0, width, height) };
  return {
    pages: [page],
    async save(shapes) {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d')!;
      ctx.drawImage(img, 0, 0, width, height);
      drawAll(ctx, shapes[0] ?? []);
      return { data: await canvasBytes(c), width, height };
    },
  };
}

