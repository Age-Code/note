/**
 * 홈 화면 위젯 '최근 노트'에 값을 넘긴다 (개발 빌드에서만 위젯이 있다 — Expo Go·웹에서는 아무것도 하지 않음).
 * 저장소가 바뀌면 2초 뒤 최근 노트 4개를 계산해 updateSnapshot. 같은 값이면 다시 보내지 않는다.
 */
import { noteTitle } from '@core/diary';
import { relDate } from './format';
import { activeNotes, subscribe } from './store';
import RecentNotes from '../widgets/RecentNotes';
import type { RecentNotesProps } from '../widgets/types';

export function widgetProps(): RecentNotesProps {
  const notes = activeNotes();
  const recent = [...notes].sort((a, b) => b.updated - a.updated).slice(0, 4);
  return { total: notes.length, notes: recent.map((n) => ({ title: noteTitle(n), when: relDate(n.updated) })) };
}

let last = '';
let timer: ReturnType<typeof setTimeout> | null = null;

function push() {
  timer = null;
  try {
    const p = widgetProps();
    const key = JSON.stringify(p);
    if (key === last) return;
    last = key;
    RecentNotes.updateSnapshot(p);
  } catch {
    // 위젯 모듈이 없는 환경(Expo Go 등) — 조용히 넘어간다
  }
}

export function startWidgetSync() {
  push();
  return subscribe(() => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(push, 2000);
  });
}
