import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', esc);
    };
  }, [open]);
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
      {open && (
        <div
          role="menu"
          className={`absolute ${up ? 'bottom-8' : 'top-8'} z-30 min-w-[200px] rounded-xl border border-line bg-editor p-2 shadow-pop ${align === 'right' ? 'right-0' : 'left-0'}`}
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
        </div>
      )}
    </div>
  );
}
