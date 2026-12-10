/** 태그 색을 화면에 쓰는 도우미 */
import { useState, type CSSProperties } from 'react';
import { X } from 'lucide-react';
import { TAG_COLORS, tagColorHex, type TagColor } from '../core/tagColors';
import type { Tag } from '../core/types';

/** 태그 칩 배경·테두리 (색이 없으면 undefined → 기본 회색 칩) */
export function tagChipStyle(t: Pick<Tag, 'color'> | undefined | null): CSSProperties | undefined {
  const hex = tagColorHex(t?.color);
  return hex ? { background: `color-mix(in srgb, ${hex} 22%, transparent)`, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${hex} 45%, transparent)` } : undefined;
}

export function tagIconStyle(t: Pick<Tag, 'color'> | undefined | null): CSSProperties | undefined {
  const hex = tagColorHex(t?.color);
  return hex ? { color: hex } : undefined;
}

/** 색 고르기 줄 (없음 + 9색) */
export function TagColorPicker({ value, onPick }: { value: TagColor | null | undefined; onPick(c: TagColor | null): void }) {
  return (
    <div className="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="태그 색">
      <button type="button" role="radio" aria-checked={!value} aria-label="색 없음" title="색 없음" onClick={() => onPick(null)}
        className={`h-7 w-7 rounded-full border border-line bg-surface text-[11px] text-ink-3 ${!value ? 'ring-2 ring-accent ring-offset-2 ring-offset-app' : ''}`}>
        ✕
      </button>
      {TAG_COLORS.map((c) => (
        <button key={c.id} type="button" role="radio" aria-checked={value === c.id} aria-label={c.label} title={c.label} onClick={() => onPick(c.id)}
          className={`h-7 w-7 rounded-full ${value === c.id ? 'ring-2 ring-accent ring-offset-2 ring-offset-app' : ''}`} style={{ background: c.hex }} />
      ))}
    </div>
  );
}

/** 새 태그 — 이름 · 상위 태그 · 색 (Evernote 'Create tag' 창: 480폭, 칸 40, 버튼 모서리 8) */
export function NewTagDialog({ tags, onCreate, onClose }: { tags: Tag[]; onCreate(name: string, parent: string | null, color: TagColor | null): void; onClose(): void }) {
  const [name, setName] = useState('');
  const [parent, setParent] = useState<string>('');
  const [color, setColor] = useState<TagColor | null>(null);
  const label = 'mb-2 block text-[14px] font-semibold text-ink';
  return (
    <div className="sn-backdrop fixed inset-0 z-[80] flex items-center justify-center p-4 backdrop-blur-[2px]" role="dialog" aria-label="새 태그" onMouseDown={(e) => e.target === e.currentTarget && onClose()} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <form className="w-full max-w-[480px] rounded-2xl border border-line bg-app px-6 pb-6 pt-4 text-ink shadow-modal" onSubmit={(e) => { e.preventDefault(); if (name.trim()) onCreate(name.trim(), parent || null, color); }}>
        <div className="mb-5 flex items-center"><h2 className="flex-1 text-[16px] font-semibold">새 태그</h2><button type="button" aria-label="닫기" onClick={onClose} className="flex h-7 w-7 items-center justify-center rounded-md text-ink-2 hover:bg-surface hover:text-ink"><X size={18} /></button></div>
        <label className={label} htmlFor="nt-name">태그 이름</label>
        <input id="nt-name" autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="태그 이름" className="mb-5 h-10 w-full rounded-lg border border-line bg-transparent px-3 text-[14px] outline-none placeholder:text-ink-3 focus:border-accent" />
        <label className={label} htmlFor="nt-parent">상위 태그</label>
        <select id="nt-parent" value={parent} onChange={(e) => setParent(e.target.value)} className="mb-5 h-10 w-full rounded-lg border border-line bg-app px-2.5 text-[14px] outline-none focus:border-accent">
          <option value="">없음</option>
          {[...tags].sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((t) => <option key={t.guid} value={t.guid}>{t.name}</option>)}
        </select>
        <div className={label}>태그 색</div>
        <TagColorPicker value={color} onPick={setColor} />
        <div className="mt-8 flex justify-end gap-3">
          <button type="button" onClick={onClose} className="h-10 min-w-24 rounded-lg border border-line px-4 text-[14px] font-semibold hover:bg-surface">취소</button>
          <button type="submit" disabled={!name.trim()} className="h-10 min-w-24 rounded-lg bg-primary px-4 text-[14px] font-semibold text-on-primary disabled:bg-surface disabled:text-ink-3">만들기</button>
        </div>
      </form>
    </div>
  );
}
