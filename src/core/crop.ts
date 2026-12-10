/** 사진 자르기 틀 계산. 좌표는 그림 크기에 대한 비율(0~1) */
export interface CropRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export type CropHandle = 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 틀을 그림 안으로 (크기는 두고 자리만) */
export function clampCrop(r: CropRect): CropRect {
  const w = clamp(r.w, 0, 1);
  const h = clamp(r.h, 0, 1);
  return { x: clamp(r.x, 0, 1 - w), y: clamp(r.y, 0, 1 - h), w, h };
}

/**
 * 손잡이를 끌어 크기 바꾸기. ratio는 틀의 너비/높이(비율 좌표 기준), null이면 자유.
 * 반대쪽 모서리(변이면 반대 변의 가운데)는 그대로 둔다. min은 가장 작은 변 길이.
 */
export function resizeCrop(start: CropRect, handle: CropHandle, dx: number, dy: number, ratio: number | null, min = 0.05): CropRect {
  let left = start.x;
  let top = start.y;
  let right = start.x + start.w;
  let bottom = start.y + start.h;
  if (handle.includes('w')) left = clamp(left + dx, 0, right - min);
  if (handle.includes('e')) right = clamp(right + dx, left + min, 1);
  if (handle.includes('n')) top = clamp(top + dy, 0, bottom - min);
  if (handle.includes('s')) bottom = clamp(bottom + dy, top + min, 1);
  if (!ratio) return { x: left, y: top, w: right - left, h: bottom - top };

  // 비율 고정: 기준점과 쓸 수 있는 가장 큰 너비·높이를 구해 맞춘다
  const cx = start.x + start.w / 2;
  const cy = start.y + start.h / 2;
  let w = right - left;
  let h = bottom - top;
  const corner = handle.length === 2;
  if (corner) {
    // 많이 움직인 쪽을 따른다
    if (Math.abs(dx) >= Math.abs(dy) * ratio) h = w / ratio;
    else w = h * ratio;
  } else if (handle === 'e' || handle === 'w') h = w / ratio;
  else w = h * ratio;
  // 기준점에서 그림 끝까지 남은 길이
  const ax = handle.includes('w') ? start.x + start.w : handle.includes('e') ? start.x : cx;
  const ay = handle.includes('n') ? start.y + start.h : handle.includes('s') ? start.y : cy;
  const maxW = handle.includes('w') ? ax : handle.includes('e') ? 1 - ax : 2 * Math.min(ax, 1 - ax);
  const maxH = handle.includes('n') ? ay : handle.includes('s') ? 1 - ay : 2 * Math.min(ay, 1 - ay);
  const k = Math.min(1, maxW / w, maxH / h);
  w *= k;
  h *= k;
  const minK = Math.max(min / w, min / h, 0);
  if (minK > 1 && w * minK <= maxW + 1e-9 && h * minK <= maxH + 1e-9) { w *= minK; h *= minK; }
  const x = handle.includes('w') ? ax - w : handle.includes('e') ? ax : ax - w / 2;
  const y = handle.includes('n') ? ay - h : handle.includes('s') ? ay : ay - h / 2;
  return { x, y, w, h };
}

/** 비율 틀 → 실제 픽셀(정수, 최소 1px, 그림 안) */
export function cropPixels(r: CropRect, width: number, height: number): CropRect {
  const x = clamp(Math.round(r.x * width), 0, width - 1);
  const y = clamp(Math.round(r.y * height), 0, height - 1);
  const w = clamp(Math.round(r.w * width), 1, width - x);
  const h = clamp(Math.round(r.h * height), 1, height - y);
  return { x, y, w, h };
}
