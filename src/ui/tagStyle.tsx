/** 태그 색을 화면에 쓰는 도우미 */
import type { CSSProperties } from 'react';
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
