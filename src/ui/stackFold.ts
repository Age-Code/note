/** 접어 둔 스택 (사이드바와 노트북 화면이 같이 쓴다). 이 기기에만 기억하고, 처음에는 모두 펼쳐져 있다. */
import { useSyncExternalStore } from 'react';

const KEY = 'sn.stacks.closed';
const listeners = new Set<() => void>();
let cacheRaw: string | null = null;
let cache: ReadonlySet<string> = new Set();

/** 저장 글이 그대로면 같은 Set을 돌려준다 (useSyncExternalStore가 요구) */
export function closedStacks(): ReadonlySet<string> {
  const raw = localStorage.getItem(KEY);
  if (raw !== cacheRaw) {
    cacheRaw = raw;
    try {
      const v: unknown = JSON.parse(raw ?? '[]');
      cache = new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);
    } catch { cache = new Set(); }
  }
  return cache;
}

export function toggleStack(name: string) {
  const next = new Set(closedStacks());
  if (!next.delete(name)) next.add(name);
  localStorage.setItem(KEY, JSON.stringify([...next]));
  listeners.forEach((l) => l());
}

function subscribe(l: () => void) {
  const onStorage = (e: StorageEvent) => { if (e.key === KEY || e.key === null) l(); }; // 다른 탭에서 바꿈
  listeners.add(l);
  window.addEventListener('storage', onStorage);
  return () => { listeners.delete(l); window.removeEventListener('storage', onStorage); };
}

export const useClosedStacks = () => useSyncExternalStore(subscribe, closedStacks);
