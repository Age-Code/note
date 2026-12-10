import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, MoreHorizontal } from 'lucide-react';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  danger?: boolean;
  disabled?: boolean;
  separatorBefore?: boolean;
  /** 왼쪽 아이콘 (Evernote 메뉴처럼 16px) */
  icon?: ReactNode;
  /** 오른쪽 끝 작은 표시 (단축키·›) */
  hint?: ReactNode;
  /** 강조색 글자 (Evernote 'Customize sidebar' 같은 이동 항목) */
  accent?: boolean;
  /** 마우스를 올리면 오른쪽에 붙어 열리는 하위 메뉴 (Evernote 'Need help? ›') */
  sub?: MenuItem[];
}

/**
 * ··· 버튼 + 팝오버 (Evernote 메뉴: 바탕 편집기색, 모서리 8, 안쪽 8, 항목 14/500 #cdcccb, 아이콘 16, 줄 36~40,
 * 구분선 1px, 위에 작은 회색 머리 글)
 */
export function Menu({ items, trigger, align = 'right', label = '더보기', up = false, header, top, minWidth }: { items: MenuItem[]; trigger?: ReactNode; align?: 'left' | 'right' | 'side'; label?: string; up?: boolean; header?: string; top?: ReactNode; minWidth?: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<CSSProperties>({ position: 'fixed', visibility: 'hidden', top: 0, left: 0 });
  const subRef = useRef<HTMLDivElement>(null);
  const [sub, setSub] = useState<{ i: number; top: number; left: number } | null>(null);
  useEffect(() => { if (!open) setSub(null); }, [open]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !popRef.current?.contains(t) && !subRef.current?.contains(t)) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    // 화면이 움직이면 위치가 어긋나므로 닫는다 (팝업 안 스크롤은 제외)
    const scroll = (e: Event) => !popRef.current?.contains(e.target as Node) && !subRef.current?.contains(e.target as Node) && setOpen(false);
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
    let left = align === 'right' ? btn.right - w : align === 'side' ? btn.right + 8 : btn.left;
    left = Math.max(M, Math.min(left, vw - w - M));
    let top = align === 'side' ? btn.top - 2 : up ? btn.top - 4 - h : btn.bottom + 4;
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
          style={minWidth ? { ...pos, minWidth } : pos}
          onMouseDown={(e) => e.stopPropagation()}
          className="z-[1000] min-w-[210px] overflow-y-auto rounded-lg border border-line/70 bg-editor p-2 shadow-pop"
        >
          {header && <div className="px-2 pb-1.5 pt-1 text-[12px] font-medium text-ink-2">{header}</div>}
          {top}
          {items.map((it, i) => (
            <div key={i}>
              {it.separatorBefore && <div className="-mx-2 my-1.5 border-t border-line/70" />}
              <button
                role="menuitem"
                aria-haspopup={it.sub ? 'menu' : undefined}
                aria-expanded={it.sub ? sub?.i === i : undefined}
                disabled={it.disabled}
                onMouseEnter={(e) => {
                  if (!it.sub) { setSub(null); return; }
                  const r = e.currentTarget.getBoundingClientRect();
                  setSub({ i, top: r.top - 8, left: r.right + 10 });
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (it.sub) { const r = e.currentTarget.getBoundingClientRect(); setSub(sub?.i === i ? null : { i, top: r.top - 8, left: r.right + 10 }); return; }
                  setOpen(false);
                  it.onSelect();
                }}
                className={`flex w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] font-medium hover:bg-surface disabled:opacity-40 ${it.icon ? 'h-10' : 'min-h-9 py-1.5'} ${it.danger ? 'text-danger' : it.accent ? 'text-accent' : 'text-ink-menu'}`}
              >
                {it.icon && <span className="flex w-4 shrink-0 justify-center [&>svg]:h-4 [&>svg]:w-4">{it.icon}</span>}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {it.hint && <span className="shrink-0 text-[12px] text-ink-3">{it.hint}</span>}
                {it.sub && <ChevronRight size={18} className="shrink-0 text-ink-2" />}
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
      {open && sub && items[sub.i]?.sub && createPortal(
        <div ref={subRef} role="menu" aria-label={items[sub.i].label} onMouseDown={(e) => e.stopPropagation()}
          style={{ position: 'fixed', top: Math.max(8, Math.min(sub.top, window.innerHeight - 8 - 48 * items[sub.i].sub!.length)), left: Math.min(sub.left, window.innerWidth - 240) }}
          className="z-[1001] min-w-[220px] rounded-lg border border-line/70 bg-editor p-2 shadow-pop">
          {items[sub.i].sub!.map((it, j) => (
            <div key={j}>
              {it.separatorBefore && <div className="-mx-2 my-1.5 border-t border-line/70" />}
              <button role="menuitem" disabled={it.disabled}
                onClick={(e) => { e.stopPropagation(); setOpen(false); it.onSelect(); }}
                className={`flex h-10 w-full items-center gap-2.5 rounded-md px-2 text-left text-[14px] font-medium hover:bg-surface disabled:opacity-40 ${it.danger ? 'text-danger' : 'text-ink-menu'}`}>
                {it.icon && <span className="flex w-4 shrink-0 justify-center [&>svg]:h-4 [&>svg]:w-4">{it.icon}</span>}
                <span className="min-w-0 flex-1 truncate">{it.label}</span>
                {it.hint && <span className="shrink-0 text-[12px] text-ink-3">{it.hint}</span>}
              </button>
            </div>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
