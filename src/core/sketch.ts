/**
 * 그림·PDF 위에 그리기(주석) — 화면과 무관한 그리기 자료와 그리는 함수.
 * 좌표는 그 쪽(그림 한 장, PDF 한 쪽)의 실제 픽셀 기준이라 화면 크기와 상관없이 같은 자리에 그려진다.
 */
export type SketchTool = 'pen' | 'marker' | 'arrow' | 'rect' | 'text';

export interface Shape {
  tool: SketchTool;
  color: string;
  /** 선 굵기 (쪽 픽셀) */
  width: number;
  points: { x: number; y: number }[];
  text?: string;
}

export const SKETCH_COLORS = ['#e5383b', '#f2a20c', '#2f9e44', '#1c7ed6', '#7048e8', '#111111', '#ffffff'];

/** 쪽 크기에 맞는 기본 굵기 (긴 변의 0.4%) */
export const baseWidth = (w: number, h: number) => Math.max(2, Math.round(Math.max(w, h) * 0.004));

/** 도형 하나 그리기 (ctx는 쪽 픽셀 좌표계) */
export function drawShape(ctx: CanvasRenderingContext2D, s: Shape) {
  const p = s.points;
  if (!p.length) return;
  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = s.color;
  ctx.fillStyle = s.color;
  ctx.lineWidth = s.tool === 'marker' ? s.width * 4 : s.width;
  if (s.tool === 'marker') ctx.globalAlpha = 0.35;
  switch (s.tool) {
    case 'pen':
    case 'marker': {
      ctx.beginPath();
      ctx.moveTo(p[0].x, p[0].y);
      if (p.length === 1) ctx.lineTo(p[0].x + 0.1, p[0].y + 0.1);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
      ctx.stroke();
      break;
    }
    case 'rect': {
      const a = p[0], b = p[p.length - 1];
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      break;
    }
    case 'arrow': {
      const a = p[0], b = p[p.length - 1];
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      const head = s.width * 5;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - head * Math.cos(ang - Math.PI / 7), b.y - head * Math.sin(ang - Math.PI / 7));
      ctx.lineTo(b.x - head * Math.cos(ang + Math.PI / 7), b.y - head * Math.sin(ang + Math.PI / 7));
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'text': {
      const size = s.width * 8;
      ctx.font = `600 ${size}px system-ui, -apple-system, 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif`;
      ctx.textBaseline = 'top';
      (s.text ?? '').split('\n').forEach((line, i) => ctx.fillText(line, p[0].x, p[0].y + i * size * 1.25));
      break;
    }
  }
  ctx.restore();
}

export function drawAll(ctx: CanvasRenderingContext2D, shapes: Shape[]) {
  for (const s of shapes) drawShape(ctx, s);
}

/** 주석을 넣은 파일 이름: '사진.jpg' → '사진 (주석).png' */
export function annotatedName(name: string | null | undefined, ext: 'png' | 'pdf'): string {
  const base = (name || (ext === 'pdf' ? '문서' : '그림')).replace(/\.[a-z0-9]{1,5}$/i, '').replace(/ \(주석\)$/, '');
  return `${base} (주석).${ext}`;
}
