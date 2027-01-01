/** 표 칸 크기의 한계 (편집기·문서 바로잡기·ENEX가 같이 쓴다) */
export const MIN_COL_WIDTH = 40;
export const MIN_ROW_HEIGHT = 24;
export const MAX_ROW_HEIGHT = 2000;

/** 쓸 수 있는 행 높이(px)면 그 값, 아니면 null */
export const validRowHeight = (v: unknown): number | null =>
  typeof v === 'number' && Number.isFinite(v) && v >= MIN_ROW_HEIGHT && v <= MAX_ROW_HEIGHT ? Math.round(v) : null;
