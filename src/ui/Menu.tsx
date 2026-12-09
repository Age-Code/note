import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { MoreHorizontal } from 'lucide-react';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
}

/** ··· 버튼 + 팝오버 (명세 ④: bg 편집기색, radius 12, 패딩 8, 항목 14/500) */
export function Menu({ items, trigger, align = 'right', label = '더보기', up = false }: { items: MenuItem[]; trigger?: ReactNode; align?: 'left' | 'right'; label?: string; up?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden', top: 0, left: 0 });
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !popRef.current?.contains(t)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    // 화면이 움직이면 위치가 어긋나므로 닫는다 (팝업 안 스크롤은 제외)
    const scroll = (e: Event) => !popRef.current?.contains(e.target as Node) && setOpen(false);
    const resize = () => setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    window.addEventListener('scroll', scroll, true);
    window.addEventListener('resize', resize);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
      window.removeEventListener('scroll', scroll, true);
      window.removeEventListener('resize', resize);
    };
  }, [open]);
  // 팝업을 body에 띄워 사이드바·패널의 overflow/z-index에 잘리지 않게 하고, 화면 밖으로 나가지 않게 맞춘다
  useLayoutEffect(() => {
    if (!open) return;
    const btn = ref.current?.getBoundingClientRect();
    const pop = popRef.current;
    if (!btn || !pop) return;
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const M = 8;
    let left = align === 'right' ? btn.right - w : btn.left;
    left = Math.max(M, Math.min(left, vw - w - M));
    let top = up ? btn.top - 4 - h : btn.bottom + 4;
    if (!up && top + h > vh - M && btn.top - 4 - h >= M) top = btn.top - 4 - h;
    if (up && top < M && btn.bottom + 4 + h <= vh - M) top = btn.bottom + 4;
    top = Math.max(M, Math.min(top, vh - h - M));
    setPos({ position: 'fixed', top, left, maxHeight: vh - 2 * M });
  }, [open, align, up, items.length]);
  return (
    <div ref={ref} className="relative">
      <button
        aria-label={label}
        title={label}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        className="flex h-7 min-w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"
      >
        {trigger ?? <MoreHorizontal size={16} />}
      </button>
      {open && createPortal(
        <div
          ref={popRef}
          role="menu"
          style={pos}
          onMouseDown={(e) => e.stopPropagation()}
          className="z-[1000] min-w-[200px] overflow-y-auto rounded-xl border border-line bg-editor p-2 shadow-pop"
        >
          {items.map((it, i) => (
            <div key={i}>
              {it.separatorBefore && <div className="my-1.5 border-t border-line" />}
              <button
                role="menuitem"
                disabled={it.disabled}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  it.onSelect();
                }}
                className={`block w-full rounded-md px-2.5 py-1.5 text-left text-[14px] font-medium hover:bg-surface disabled:opacity-40 ${it.danger ? 'text-danger' : 'text-ink-menu'}`}
              >
                {it.label}
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
