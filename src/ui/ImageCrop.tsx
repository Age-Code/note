/**
 * 사진 자르기 창. 그림 위에 자를 틀을 놓고 모서리·변을 끌어 크기를, 안쪽을 끌어 자리를 바꾼다.
 * 비율(자유·원래·1:1·4:3·16:9)과 90도 돌리기. 저장하면 자른 그림을 새 파일로 만들어 노트의 그림을 바꾼다(실행 취소로 원래대로).
 * 손가락으로도 되게 포인터 이벤트만 쓴다(휴대폰 편집기에서도 같은 창).
 */
import { useEffect, useRef, useState, type PointerEvent as RPointerEvent } from 'react';
import { createPortal } from 'react-dom';
import { Loader2, RotateCcw, RotateCw } from 'lucide-react';
import { clampCrop, cropPixels, resizeCrop, type CropRect, type CropHandle } from '../core/crop';

export interface CropResult {
  data: ArrayBuffer;
  mime: string;
  width: number;
  height: number;
}

const RATIOS: { id: string; label: string; value: (w: number, h: number) => number | null }[] = [
  { id: 'free', label: '자유', value: () => null },
  { id: 'orig', label: '원래 비율', value: (w, h) => w / h },
  { id: '1:1', label: '1:1', value: () => 1 },
  { id: '4:3', label: '4:3', value: () => 4 / 3 },
  { id: '16:9', label: '16:9', value: () => 16 / 9 },
];

const HANDLES: CropHandle[] = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];

/** 돌린 그림을 캔버스로 */
function rotated(img: HTMLImageElement, turns: number): HTMLCanvasElement {
  const q = ((turns % 4) + 4) % 4;
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const c = document.createElement('canvas');
  c.width = q % 2 ? h : w;
  c.height = q % 2 ? w : h;
  const ctx = c.getContext('2d')!;
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((q * Math.PI) / 2);
  ctx.drawImage(img, -w / 2, -h / 2);
  return c;
}

export function ImageCrop({ url, mime, title, onSave, onClose }: { url: string; mime: string | null; title: string; onSave(r: CropResult): Promise<void>; onClose(): void }) {
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [turns, setTurns] = useState(0);
  const [base, setBase] = useState<HTMLCanvasElement | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [rect, setRect] = useState<CropRect>({ x: 0, y: 0, w: 1, h: 1 });
  const [ratioId, setRatioId] = useState('free');
  const [saving, setSaving] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);
  const drag = useRef<null | { handle: CropHandle | 'move'; x: number; y: number; start: CropRect }>(null);

  useEffect(() => {
    const i = new Image();
    i.crossOrigin = 'anonymous';
    i.onload = () => setImg(i);
    i.onerror = () => setError('그림을 불러오지 못했습니다.');
    i.src = url;
  }, [url]);

  useEffect(() => {
    if (!img) return;
    const c = rotated(img, turns);
    setBase(c);
    setPreview(c.toDataURL('image/png'));
    setRect({ x: 0, y: 0, w: 1, h: 1 });
  }, [img, turns]);

  const ratio = base ? RATIOS.find((r) => r.id === ratioId)!.value(base.width, base.height) : null;
  // 화면 비율이 아니라 실제 픽셀 비율로 맞춘다: 틀(0~1) 비율 = ratio × 높이/너비
  const fracRatio = ratio && base ? (ratio * base.height) / base.width : null;

  const pickRatio = (id: string) => {
    setRatioId(id);
    if (!base) return;
    const r = RATIOS.find((x) => x.id === id)!.value(base.width, base.height);
    if (!r) return;
    const fr = (r * base.height) / base.width;
    // 가운데에 가장 큰 틀
    let w = 1;
    let h = w / fr;
    if (h > 1) { h = 1; w = fr; }
    setRect({ x: (1 - w) / 2, y: (1 - h) / 2, w, h });
  };

  const down = (handle: CropHandle | 'move') => (e: RPointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    drag.current = { handle, x: e.clientX, y: e.clientY, start: rect };
  };
  const move = (e: RPointerEvent) => {
    const d = drag.current;
    const box = boxRef.current?.getBoundingClientRect();
    if (!d || !box) return;
    const dx = (e.clientX - d.x) / box.width;
    const dy = (e.clientY - d.y) / box.height;
    if (d.handle === 'move') setRect(clampCrop({ ...d.start, x: d.start.x + dx, y: d.start.y + dy }));
    else setRect(resizeCrop(d.start, d.handle, dx, dy, fracRatio, base ? 24 / Math.min(box.width, box.height) : 0.05));
  };
  const up = () => { drag.current = null; };

  const close = () => { if (!saving) onClose(); };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    };
    window.addEventListener('keydown', k, true);
    return () => window.removeEventListener('keydown', k, true);
  });

  const whole = rect.x <= 0.0005 && rect.y <= 0.0005 && rect.w >= 0.999 && rect.h >= 0.999;
  const changed = turns % 4 !== 0 || !whole;

  const save = async () => {
    if (!base) return;
    setSaving(true);
    try {
      const px = cropPixels(rect, base.width, base.height);
      const c = document.createElement('canvas');
      c.width = px.w;
      c.height = px.h;
      c.getContext('2d')!.drawImage(base, px.x, px.y, px.w, px.h, 0, 0, px.w, px.h);
      const outMime = mime === 'image/jpeg' || mime === 'image/webp' ? mime : 'image/png';
      const blob = await new Promise<Blob | null>((res) => c.toBlob(res, outMime, 0.92));
      if (!blob) throw new Error('그림을 만들지 못했습니다.');
      await onSave({ data: await blob.arrayBuffer(), mime: blob.type || outMime, width: px.w, height: px.h });
    } catch (e) {
      setError(`저장하지 못했습니다: ${e instanceof Error ? e.message : String(e)}`);
      setSaving(false);
    }
  };

  const pct = (v: number) => `${v * 100}%`;
  const px = base ? cropPixels(rect, base.width, base.height) : null;

  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col" style={{ background: 'rgba(12, 12, 12, 0.9)' }} role="dialog" aria-label="사진 자르기">
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-1 whitespace-nowrap bg-app px-3 py-1.5 text-ink [&>*]:shrink-0">
        <span className="mr-2 text-[14px] font-semibold">사진 자르기</span>
        <span className="mr-2 max-w-[200px] truncate text-[12px] text-ink-3 max-sm:hidden">{title}</span>
        <div className="flex items-center gap-0.5" role="radiogroup" aria-label="자를 비율">
          {RATIOS.map((r) => (
            <button key={r.id} type="button" role="radio" aria-checked={ratioId === r.id} onClick={() => pickRatio(r.id)} className={`h-8 rounded-md px-2 text-[13px] ${ratioId === r.id ? 'bg-surface text-ink' : 'text-ink-2 hover:bg-surface'}`}>
              {r.label}
            </button>
          ))}
        </div>
        <span className="mx-1 h-5 w-px bg-line" />
        <button type="button" title="왼쪽으로 돌리기" aria-label="왼쪽으로 돌리기" onClick={() => setTurns((t) => t - 1)} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><RotateCcw size={17} /></button>
        <button type="button" title="오른쪽으로 돌리기" aria-label="오른쪽으로 돌리기" onClick={() => setTurns((t) => t + 1)} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><RotateCw size={17} /></button>
        <button type="button" disabled={!changed} onClick={() => { setTurns(0); setRatioId('free'); setRect({ x: 0, y: 0, w: 1, h: 1 }); }} className="h-8 rounded-md px-2 text-[13px] text-ink-2 hover:bg-surface disabled:opacity-40">처음대로</button>
        {px && <span className="ml-1 text-[12px] tabular-nums text-ink-3" aria-label="자른 크기">{px.w} × {px.h}</span>}
        <div className="min-w-2 flex-1" />
        <button type="button" onClick={close} className="h-8 rounded-full px-3 text-[13px] text-ink-2 hover:bg-surface">취소</button>
        <button type="button" disabled={!changed || saving || !base} onClick={() => void save()} className="flex h-8 items-center gap-1.5 rounded-full bg-primary px-4 text-[13px] font-semibold text-on-primary disabled:opacity-50">
          {saving && <Loader2 size={14} className="animate-spin" />}
          자르기
        </button>
      </div>
      <div className="flex min-h-0 flex-1 items-center justify-center p-6" onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
        {error && <p className="text-[14px] text-danger">{error}</p>}
        {!error && !preview && <Loader2 size={22} className="animate-spin text-ink-3" />}
        {!error && preview && (
          <div ref={boxRef} className="relative select-none" style={{ touchAction: 'none' }}>
            <img src={preview} alt="" draggable={false} className="block max-h-[calc(100vh-140px)] max-w-[calc(100vw-48px)]" />
            {/* 틀 밖은 어둡게 */}
            <div className="pointer-events-none absolute inset-0" style={{ background: 'rgba(0,0,0,0.55)', clipPath: `polygon(0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${pct(rect.x)} ${pct(rect.y)}, ${pct(rect.x)} ${pct(rect.y + rect.h)}, ${pct(rect.x + rect.w)} ${pct(rect.y + rect.h)}, ${pct(rect.x + rect.w)} ${pct(rect.y)}, ${pct(rect.x)} ${pct(rect.y)})` }} />
            <div
              className="absolute cursor-move border-2 border-white"
              style={{ left: pct(rect.x), top: pct(rect.y), width: pct(rect.w), height: pct(rect.h), boxShadow: '0 0 0 1px rgba(0,0,0,0.5)' }}
              onPointerDown={down('move')}
              aria-label="자를 틀"
            >
              {/* 삼등분 안내선 */}
              <div className="pointer-events-none absolute inset-0" style={{ backgroundImage: 'linear-gradient(to right, transparent calc(33.33% - 0.5px), rgba(255,255,255,0.45) calc(33.33% - 0.5px), rgba(255,255,255,0.45) calc(33.33% + 0.5px), transparent calc(33.33% + 0.5px), transparent calc(66.66% - 0.5px), rgba(255,255,255,0.45) calc(66.66% - 0.5px), rgba(255,255,255,0.45) calc(66.66% + 0.5px), transparent calc(66.66% + 0.5px)), linear-gradient(to bottom, transparent calc(33.33% - 0.5px), rgba(255,255,255,0.45) calc(33.33% - 0.5px), rgba(255,255,255,0.45) calc(33.33% + 0.5px), transparent calc(33.33% + 0.5px), transparent calc(66.66% - 0.5px), rgba(255,255,255,0.45) calc(66.66% - 0.5px), rgba(255,255,255,0.45) calc(66.66% + 0.5px), transparent calc(66.66% + 0.5px))' }} />
              {HANDLES.map((h) => (
                <span
                  key={h}
                  data-handle={h}
                  onPointerDown={down(h)}
                  className="absolute h-4 w-4 rounded-sm border-2 border-white bg-black/40"
                  style={{
                    left: h.includes('w') ? -8 : h.includes('e') ? 'calc(100% - 8px)' : 'calc(50% - 8px)',
                    top: h.includes('n') ? -8 : h.includes('s') ? 'calc(100% - 8px)' : 'calc(50% - 8px)',
                    cursor: `${h}-resize`,
                  }}
                />
              ))}
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}
