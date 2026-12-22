/**
 * 일기 보기(타임라인·달력·지도·사진)용 작은 그림. 원본 사진(수 MB)을 수백 장 그대로 그리면 휴대폰 메모리가 모자라서,
 * 한 번 줄여 JPEG로 만든 뒤 주소를 기억해 둔다. 동시에 두 장씩만 만든다.
 */
import { useEffect, useState } from 'react';
import { myFiles } from '../Editor';

const cache = new Map<string, Promise<string | null>>();
let running = 0;
const queue: (() => void)[] = [];
const slot = () => new Promise<void>((r) => { if (running < 2) { running++; r(); } else queue.push(() => { running++; r(); }); });
const release = () => { running--; queue.shift()?.(); };

async function make(hash: string, size: number): Promise<string | null> {
  // 읽기부터 차례를 기다린다: 원본(수 MB)을 수백 장 한꺼번에 메모리에 올리지 않게
  await slot();
  let mime: string | undefined;
  try {
    const f = await myFiles.read(hash);
    if (!f) return null;
    mime = f.mime;
    const blob = new Blob([f.data], { type: f.mime });
    const bmp = await createImageBitmap(blob);
    const scale = Math.min(1, size / Math.min(bmp.width, bmp.height));
    const w = Math.max(1, Math.round(bmp.width * scale));
    const h = Math.max(1, Math.round(bmp.height * scale));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d')!.drawImage(bmp, 0, 0, w, h);
    bmp.close();
    const out = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', 0.82));
    return out ? URL.createObjectURL(out) : await myFiles.url(hash, mime);
  } catch {
    // 줄이지 못하는 형식이면 원본 그대로 (읽지도 못했으면 없음)
    return mime ? myFiles.url(hash, mime) : null;
  } finally {
    release();
  }
}

export function thumbUrl(hash: string, size = 320): Promise<string | null> {
  const key = `${hash}|${size}`;
  let p = cache.get(key);
  if (!p) {
    p = make(hash, size).catch(() => null);
    cache.set(key, p);
    // 아직 못 받은 사진(오프라인 등)은 기억하지 않는다 → 다음에 그릴 때 다시 받아 본다
    void p.then((u) => { if (!u) cache.delete(key); });
  }
  return p;
}

export function useThumb(hash: string | null | undefined, size = 320): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!hash) return;
    let alive = true;
    thumbUrl(hash, size).then((u) => alive && setUrl(u));
    return () => { alive = false; };
  }, [hash, size]);
  return url;
}
