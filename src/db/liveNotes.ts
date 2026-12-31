/**
 * 화면들이 함께 쓰는 노트 전체 목록. 노트가 바뀌면 다시 읽어 알려 준다.
 * 전에는 사이드바·목록·홈 칸이 저마다 노트를 본문까지 모두 읽어 들고 있어서, 노트가 수천 개면 한 번 바뀔 때마다 몇 초씩 멈추고
 * 메모리가 모자라 탭이 꺼지기도 했다. 받은 배열은 함께 쓰는 것이니 그 자리에서 정렬하거나 고치지 않는다.
 */
import { liveQuery, type Subscription } from 'dexie';
import { useSyncExternalStore } from 'react';
import type { Note } from '../core/types';
import { db } from './db';

let snap: { all: Note[]; active: Note[] } | undefined;
let sub: Subscription | null = null;
const listeners = new Set<() => void>();

function subscribe(fn: () => void) {
  listeners.add(fn);
  sub ??= liveQuery(() => db.notes.toArray()).subscribe({
    next: (all) => {
      snap = { all, active: all.filter((n) => n.active) };
      for (const l of [...listeners]) l();
    },
    error: (e) => console.error('노트를 읽지 못했습니다', e),
  });
  return () => {
    listeners.delete(fn);
    // 화면을 바꾸는 순간 잠깐 비는 것까지 버리고 다시 읽지 않게 조금 기다린다
    setTimeout(() => {
      if (listeners.size || !sub) return;
      sub.unsubscribe();
      sub = null;
      snap = undefined;
    }, 1000);
  };
}

/** 휴지통을 포함한 모든 노트 (읽는 중이면 undefined) */
export const useAllNotes = () => useSyncExternalStore(subscribe, () => snap?.all);

const NONE: Note[] = [];
/** 휴지통에 없는 노트 */
export const useActiveNotes = () => useSyncExternalStore(subscribe, () => snap?.active) ?? NONE;
