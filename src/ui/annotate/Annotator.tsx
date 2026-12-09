/**
 * 그림·PDF 위에 그리기 창. 쪽(그림 한 장 또는 PDF 한 쪽)마다 바탕 캔버스 위에 투명한 그리기 캔버스를 겹친다.
 * 펜 · 형광펜 · 화살표 · 사각형 · 글자, 색, 실행 취소. 저장은 부른 쪽(annotate.ts)이 새 파일로 만든다.
 */
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowUpRight, Highlighter, Loader2, Pencil, Redo2, Square, Type, Undo2, X } from 'lucide-react';
import { SKETCH_COLORS, baseWidth, drawAll, type Shape, type SketchTool } from '../../core/sketch';

export interface SketchPage {
  width: number;
  height: number;
  /** 바탕 그리기 (그림 또는 PDF 쪽) */
  paint(ctx: CanvasRenderingContext2D): void | Promise<void>;
}

const TOOLS: { id: SketchTool; label: string; icon: typeof Pencil }[] = [
  { id: 'pen', label: '펜', icon: Pencil },
  { id: 'marker', label: '형광펜', icon: Highlighter },
  { id: 'arrow', label: '화살표', icon: ArrowUpRight },
  { id: 'rect', label: '사각형', icon: Square },
  { id: 'text', label: '글자', icon: Type },
];

export function Annotator({ title, pages, onSave, onClose }: { title: string; pages: SketchPage[]; onSave(shapes: Shape[][]): Promise<void>; onClose(): void }) {
  const [tool, setTool] = useState<SketchTool>('pen');
  const [color, setColor] = useState(SKETCH_COLORS[0]);
  const [shapes, setShapes] = useState<Shape[][]>(() => pages.map(() => []));
  const [undo, setUndo] = useState<number[]>([]); // 그린 쪽 번호 순서
  const [redo, setRedo] = useState<{ page: number; shape: Shape }[]>([]);
  const [saving, setSaving] = useState(false);
  const [text, setText] = useState<null | { page: number; x: number; y: number; left: number; top: number; value: string }>(null);
  const dirty = undo.length > 0;

  const add = (page: number, s: Shape) => {
    setShapes((all) => all.map((l, i) => (i === page ? [...l, s] : l)));
    setUndo((u) => [...u, page]);
    setRedo([]);
  };
  const doUndo = () => {
    const page = undo[undo.length - 1];
    if (page === undefined) return;
    const shape = shapes[page][shapes[page].length - 1];
    setShapes((all) => all.map((l, i) => (i === page ? l.slice(0, -1) : l)));
    setUndo((u) => u.slice(0, -1));
    setRedo((r) => [...r, { page, shape }]);
  };
  const doRedo = () => {
    const last = redo[redo.length - 1];
    if (!last) return;
    setShapes((all) => all.map((l, i) => (i === last.page ? [...l, last.shape] : l)));
    setUndo((u) => [...u, last.page]);
    setRedo((r) => r.slice(0, -1));
  };
  const close = () => {
    if (dirty && !window.confirm('그린 것을 저장하지 않고 닫을까요?')) return;
    onClose();
  };
  const save = async () => {
    setSaving(true);
    try {
      await onSave(shapes);
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (text) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); }
      if (e.key === 'Escape') close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  const commitText = () => {
    if (text?.value.trim()) {
      const pg = pages[text.page];
      add(text.page, { tool: 'text', color, width: baseWidth(pg.width, pg.height), points: [{ x: text.x, y: text.y }], text: text.value });
    }
    setText(null);
  };

  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col" style={{ background: 'rgba(12, 12, 12, 0.88)' }} role="dialog" aria-label={`${title} 위에 그리기`}>
      <div className="flex min-h-12 shrink-0 flex-wrap items-center gap-1 whitespace-nowrap bg-app px-3 py-1.5 text-ink [&>*]:shrink-0">
        <span className="mr-2 max-w-[220px] truncate text-[14px] font-semibold max-sm:hidden">{title}</span>
        {TOOLS.map((t) => (
          <button key={t.id} type="button" title={t.label} aria-label={t.label} aria-pressed={tool === t.id} onClick={() => setTool(t.id)} className={`flex h-8 w-8 items-center justify-center rounded-md ${tool === t.id ? 'bg-surface text-primary' : 'text-ink-2 hover:bg-surface'}`}>
            <t.icon size={17} />
          </button>
        ))}
        <span className="mx-1 h-5 w-px bg-line" />
        {SKETCH_COLORS.map((c) => (
          <button key={c} type="button" title="색" aria-label={`색 ${c}`} aria-pressed={color === c} onClick={() => setColor(c)} className={`h-6 w-6 rounded-full border ${color === c ? 'border-2 border-primary' : 'border-line'}`} style={{ background: c }} />
        ))}
        <span className="mx-1 h-5 w-px bg-line" />
        <button type="button" title="실행 취소" aria-label="실행 취소" disabled={!undo.length} onClick={doUndo} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface disabled:opacity-40"><Undo2 size={17} /></button>
        <button type="button" title="다시 실행" aria-label="다시 실행" disabled={!redo.length} onClick={doRedo} className="flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface disabled:opacity-40"><Redo2 size={17} /></button>
        <div className="min-w-2 flex-1" />
        <button type="button" onClick={close} className="h-8 rounded-full px-3 text-[13px] text-ink-2 hover:bg-surface">취소</button>
        <button type="button" disabled={!dirty || saving} onClick={save} className="flex h-8 items-center gap-1.5 rounded-full bg-primary px-4 text-[13px] font-semibold text-on-primary disabled:opacity-50">
          {saving && <Loader2 size={14} className="animate-spin" />} 저장
        </button>
        <button type="button" aria-label="닫기" onClick={close} className="ml-1 flex h-8 w-8 items-center justify-center rounded-md text-ink-2 hover:bg-surface"><X size={18} /></button>
      </div>
      <div className="flex-1 overflow-auto p-6">
        <div className="mx-auto flex max-w-[1100px] flex-col items-center gap-6">
          {pages.map((p, i) => (
            <PageCanvas key={i} page={p} index={i} shapes={shapes[i]} tool={tool} color={color} onShape={(s) => add(i, s)} onText={(x, y, left, top) => { commitText(); setText({ page: i, x, y, left, top, value: '' }); }} />
          ))}
        </div>
      </div>
      {text && (
        <textarea
          autoFocus
          aria-label="넣을 글"
          value={text.value}
          placeholder="글자 입력 · Enter로 넣기"
          onChange={(e) => setText({ ...text, value: e.target.value })}
          onBlur={commitText}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); commitText(); }
            if (e.key === 'Escape') setText(null);
          }}
          className="fixed z-[90] w-60 rounded-md border border-primary bg-app p-1.5 text-[14px] text-ink outline-none"
          style={{ left: text.left, top: text.top }}
        />
      )}
    </div>,
    document.body,
  );
}

function PageCanvas({ page, index, shapes, tool, color, onShape, onText }: {
  page: SketchPage; index: number; shapes: Shape[]; tool: SketchTool; color: string; onShape(s: Shape): void; onText(x: number, y: number, left: number, top: number): void;
}) {
  const bg = useRef<HTMLCanvasElement>(null);
  const fg = useRef<HTMLCanvasElement>(null);
  const live = useRef<Shape | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const c = bg.current!;
    let alive = true;
    void Promise.resolve(page.paint(c.getContext('2d')!)).then(() => alive && setReady(true), () => alive && setReady(true));
    return () => { alive = false; };
  }, [page]);

  const redraw = () => {
    const c = fg.current;
    if (!c) return;
    const ctx = c.getContext('2d')!;
    ctx.clearRect(0, 0, c.width, c.height);
    drawAll(ctx, live.current ? [...shapes, live.current] : shapes);
  };
  useEffect(redraw, [shapes]);

  const at = (e: React.PointerEvent) => {
    const r = fg.current!.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * page.width, y: ((e.clientY - r.top) / r.height) * page.height };
  };
  const width = baseWidth(page.width, page.height);
  return (
    <div className="relative w-full bg-white shadow-pop" style={{ maxWidth: Math.min(page.width, 1100), aspectRatio: `${page.width} / ${page.height}` }} aria-label={`${index + 1}쪽`}>
      <canvas ref={bg} width={page.width} height={page.height} className="absolute inset-0 h-full w-full" />
      {!ready && <Loader2 size={22} className="absolute left-1/2 top-1/2 animate-spin text-ink-3" />}
      <canvas
        ref={fg}
        width={page.width}
        height={page.height}
        data-sketch-page={index}
        className="absolute inset-0 h-full w-full touch-none"
        style={{ cursor: tool === 'text' ? 'text' : 'crosshair' }}
        onPointerDown={(e) => {
          if (tool === 'text') {
            e.preventDefault();
            const p = at(e);
            onText(p.x, p.y, e.clientX, e.clientY);
            return;
          }
          (e.target as HTMLElement).setPointerCapture(e.pointerId);
          live.current = { tool, color, width, points: [at(e)] };
          redraw();
        }}
        onPointerMove={(e) => {
          const s = live.current;
          if (!s) return;
          const p = at(e);
          if (s.tool === 'pen' || s.tool === 'marker') s.points.push(p);
          else s.points = [s.points[0], p];
          redraw();
        }}
        onPointerUp={() => {
          const s = live.current;
          live.current = null;
          if (s) onShape(s);
        }}
      />
    </div>
  );
}
