import { describe, expect, it } from 'vitest';
import { clampCrop, cropPixels, resizeCrop } from './crop';

const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);

describe('사진 자르기 틀', () => {
  it('끌어 옮겨도 그림 밖으로 나가지 않는다', () => {
    expect(clampCrop({ x: 0.8, y: -0.2, w: 0.5, h: 0.5 })).toEqual({ x: 0.5, y: 0, w: 0.5, h: 0.5 });
  });
  it('자유 비율: 모서리를 끌면 반대 모서리는 그대로', () => {
    const r = resizeCrop({ x: 0, y: 0, w: 1, h: 1 }, 'se', -0.3, -0.5, null);
    expect(r).toEqual({ x: 0, y: 0, w: 0.7, h: 0.5 });
    const l = resizeCrop({ x: 0.2, y: 0.2, w: 0.6, h: 0.6 }, 'w', -0.5, 0, null);
    near(l.x, 0);
    near(l.w, 0.8);
  });
  it('가장 작은 크기 아래로 줄지 않는다', () => {
    const r = resizeCrop({ x: 0, y: 0, w: 1, h: 1 }, 'e', -2, 0, null, 0.1);
    near(r.w, 0.1);
  });
  it('비율 고정: 틀 비율을 지키고 그림 안에 남는다', () => {
    const r = resizeCrop({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 'se', 0.4, 0.1, 1);
    near(r.w / r.h, 1);
    expect(r.x + r.w).toBeLessThanOrEqual(1 + 1e-9);
    expect(r.y + r.h).toBeLessThanOrEqual(1 + 1e-9);
    near(r.x, 0.25);
    const e = resizeCrop({ x: 0.25, y: 0.25, w: 0.5, h: 0.5 }, 'e', 0.1, 0, 2);
    near(e.w / e.h, 2);
    // 변을 끌면 가운데 기준으로 높이가 맞춰진다
    near(e.y + e.h / 2, 0.5);
  });
  it('픽셀로 바꿀 때 반올림하고 그림 안에 둔다', () => {
    expect(cropPixels({ x: 0.1, y: 0.2, w: 0.5, h: 0.9 }, 1000, 500)).toEqual({ x: 100, y: 100, w: 500, h: 400 });
    expect(cropPixels({ x: 0, y: 0, w: 0, h: 0 }, 10, 10)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
  });
});
