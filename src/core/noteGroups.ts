/**
 * 노트 목록 '묶어 보기' (Evernote 보기 옵션 › 묶기): 날짜(오늘·어제·이번 주·이번 달·월별) 또는 노트북으로.
 * 목록 정렬 순서는 그대로 두고 연속된 같은 묶음을 한 구역으로 만든다 (노트북 묶음은 노트북 이름순).
 */
export type GroupBy = 'none' | 'date' | 'notebook';
export interface NoteGroup<T> { key: string; label: string; items: T[] }

const DAY = 86_400_000;
const startOfDay = (t: number) => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** 시각 → 묶음 이름 (now 기준, 월요일 시작 주) */
export function dateGroupLabel(t: number, now = Date.now()): string {
  const today = startOfDay(now);
  if (t >= today) return '오늘';
  if (t >= today - DAY) return '어제';
  const wd = (new Date(today).getDay() + 6) % 7; // 월=0
  if (t >= today - wd * DAY) return '이번 주';
  const n = new Date(now);
  const d = new Date(t);
  if (d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth()) return '이번 달';
  return d.getFullYear() === n.getFullYear() ? `${d.getMonth() + 1}월` : `${d.getFullYear()}년 ${d.getMonth() + 1}월`;
}

export function groupNotes<T>(items: T[], by: GroupBy, opts: { time(x: T): number; notebook(x: T): string; now?: number }): NoteGroup<T>[] {
  if (by === 'none' || !items.length) return [{ key: '', label: '', items }];
  if (by === 'notebook') {
    const m = new Map<string, T[]>();
    for (const x of items) { const k = opts.notebook(x); (m.get(k) ?? m.set(k, []).get(k)!).push(x); }
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b, 'ko')).map(([k, v]) => ({ key: `nb:${k}`, label: k || '노트북 없음', items: v }));
  }
  const out: NoteGroup<T>[] = [];
  for (const x of items) {
    const label = dateGroupLabel(opts.time(x), opts.now);
    const last = out[out.length - 1];
    if (last && last.label === label) last.items.push(x);
    else out.push({ key: `d:${label}:${out.length}`, label, items: [x] });
  }
  return out;
}
