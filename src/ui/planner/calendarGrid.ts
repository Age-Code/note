/** 달력 격자 계산 (달력 화면은 열 때만 받아 오므로, 알림 창 등에서 쓰는 계산만 따로 둔다) */
import { addDays, startOfDay } from '../../core/tasks';

/** 그 주 월요일 0시 */
export function mondayOf(t: number): number {
  const d = new Date(startOfDay(t));
  const back = (d.getDay() + 6) % 7;
  return addDays(d.getTime(), -back);
}
/** 월 보기 격자: 1일이 든 주 월요일부터 6주 */
export function monthGrid(t: number): number[] {
  const d = new Date(t);
  const first = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
  const start = mondayOf(first);
  return Array.from({ length: 42 }, (_, i) => addDays(start, i));
}
