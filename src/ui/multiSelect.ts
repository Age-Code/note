/**
 * 노트 여러 개 고르기 (Evernote: Ctrl/⌘+클릭 = 하나씩, Shift+클릭 = 범위, Ctrl/⌘+A = 목록 전체).
 * 목록과 편집기 자리(여러 노트 동작 칸)가 같은 값을 보도록 모듈 하나에 둔다.
 */
import { useSyncExternalStore } from 'react';

let picked: string[] = [];
let anchor: string | null = null;
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export function useMultiSelect(): string[] {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => picked);
}
export const multiSelected = () => picked;

export function clearMulti() {
  if (!picked.length && !anchor) return;
  picked = [];
  anchor = null;
  emit();
}
export function setMulti(guids: string[]) {
  picked = [...new Set(guids)];
  anchor = picked[picked.length - 1] ?? null;
  emit();
}

/** Ctrl/⌘+클릭: 하나 넣고 빼기. 처음이면 지금 열린 노트도 함께 고른다 */
export function toggleMulti(guid: string, current: string | null) {
  const base = picked.length ? picked : current && current !== guid ? [current] : [];
  picked = base.includes(guid) ? base.filter((g) => g !== guid) : [...base, guid];
  anchor = guid;
  emit();
}

/** Shift+클릭: 기준 노트(마지막으로 누른 것, 없으면 열린 노트)부터 누른 노트까지 목록 순서대로 */
export function rangeMulti(guid: string, current: string | null, order: string[]) {
  const from = anchor ?? current ?? guid;
  const a = order.indexOf(from);
  const b = order.indexOf(guid);
  if (a < 0 || b < 0) { toggleMulti(guid, current); return; }
  const [lo, hi] = a < b ? [a, b] : [b, a];
  picked = order.slice(lo, hi + 1);
  anchor = from;
  emit();
}
