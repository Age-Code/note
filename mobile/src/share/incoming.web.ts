/**
 * 브라우저 미리보기에는 공유 받기가 없다. 시험용으로 sessionStorage 'note.shareTest'(SharedItem[] JSON)를 읽는다.
 */
import { useMemo } from 'react';
import type { SharedItem } from '@core/shareIn';

export function useSharedItems(): { items: SharedItem[] | null; clear(): void } {
  const items = useMemo(() => {
    try {
      const raw = globalThis.sessionStorage?.getItem('note.shareTest');
      return raw ? (JSON.parse(raw) as SharedItem[]) : [];
    } catch {
      return [];
    }
  }, []);
  return { items, clear: () => globalThis.sessionStorage?.removeItem('note.shareTest') };
}
