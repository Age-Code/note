/** 편집기 머리줄의 '목록 숨기기(«)'와 '노트 크게 보기(⤢)' 상태 — App이 사이드바·목록을 감출 때 읽는다 */
import { useSyncExternalStore } from 'react';

type S = { listHidden: boolean; expanded: boolean };
let state: S = { listHidden: localStorage.getItem('sn.listHidden') === '1', expanded: false };
const subs = new Set<() => void>();
const emit = () => subs.forEach((f) => f());

export const noteLayout = {
  get: () => state,
  setListHidden(v: boolean) { state = { ...state, listHidden: v }; localStorage.setItem('sn.listHidden', v ? '1' : '0'); emit(); },
  setExpanded(v: boolean) { state = { ...state, expanded: v }; emit(); },
};

export function useNoteLayout(): S {
  return useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => state);
}
