import { describe, expect, it } from 'vitest';
import {
  addDays, alertsBetween, quickRemind, compareReminders, completionPatch, dueBucket, makeEvent, makeTask, normalizeTask, occurrences, quickTimes, startOfDay, stepRepeat,
} from './tasks';
import { layoutColumns, monthGrid, mondayOf } from '../ui/planner/CalendarPane';
import { matchNote, parseQuery } from './search';
import type { Note } from './types';

const NOW = new Date(2026, 11, 8, 14, 30).getTime(); // 2026-12-08(화) 14:30
const at = (d: number, h = 0, m = 0) => new Date(2026, 11, d, h, m).getTime();

describe('작업 규칙', () => {
  it('마감이 없으면 반복·알림을 버리고, 하루 종일 마감은 0시로 맞춘다', () => {
    const t = makeTask({ title: '  우유\n사기 ', reminders: [10, 0, 10], repeat: { freq: 'daily', interval: 1 } }, NOW);
    expect(t.title).toBe('우유 사기');
    expect(t.repeat).toBeNull();
    expect(t.reminders).toEqual([]);
    const d = normalizeTask({ ...t, due: at(9, 15), dueAllDay: true, reminders: [10, 0, 10] });
    expect(d.due).toBe(at(9));
    expect(d.reminders).toEqual([0, 10]);
    expect(() => normalizeTask({ ...d, reminders: [0, 5, 10, 30, 60, 1440] })).toThrow('5개');
  });

  it('반복 작업은 완료하면 다음 회차로 넘어간다(지난 회차는 건너뜀)', () => {
    const t = makeTask({ due: at(1, 9), repeat: { freq: 'weekly', interval: 1 } }, NOW);
    const p = completionPatch(t, true, NOW);
    expect(p.completed).toBeNull();
    expect(p.due).toBe(at(15, 9)); // 8일 9시는 이미 지났으므로 15일
    const daily = makeTask({ due: at(8), dueAllDay: true, repeat: { freq: 'daily', interval: 1 } }, NOW);
    expect(completionPatch(daily, true, NOW).due).toBe(at(9)); // 오늘 하루 종일 → 내일
    expect(completionPatch(makeTask({ title: 'x' }, NOW), true, NOW).completed).toBe(NOW);
  });

  it('달 끝 반복은 그달 마지막 날로', () => {
    const jan31 = new Date(2027, 0, 31, 9).getTime();
    expect(new Date(stepRepeat(jan31, { freq: 'monthly', interval: 1 })).getDate()).toBe(28);
    expect(new Date(stepRepeat(jan31, { freq: 'monthly', interval: 1 }, 2)).getDate()).toBe(31);
  });

  it('마감 구역', () => {
    const b = (due: number | null, allDay = false, done = false) => dueBucket(makeTask({ due, dueAllDay: allDay, completed: done ? 1 : null }, NOW), NOW);
    expect(b(at(8, 9))).toBe('overdue');
    expect(b(at(8), true)).toBe('today'); // 오늘 하루 종일은 아직 안 지남
    expect(b(at(8, 20))).toBe('today');
    expect(b(at(9, 1))).toBe('tomorrow');
    expect(b(at(14))).toBe('week');
    expect(b(at(31))).toBe('later');
    expect(b(null)).toBe('none');
    expect(b(at(1), false, true)).toBe('done');
  });
});

describe('일정', () => {
  it('반복 일정을 기간 안에서 펼친다', () => {
    const e = makeEvent({ start: at(1, 10), end: at(1, 11), repeat: { freq: 'weekly', interval: 1 } }, NOW);
    const occ = occurrences(e, at(7), at(22));
    expect(occ.map((o) => new Date(o.start).getDate())).toEqual([8, 15]);
    expect(occ[0].end - occ[0].start).toBe(3_600_000);
    // 아주 먼 미래도 빠르게
    const far = occurrences(e, new Date(2036, 0, 1).getTime(), new Date(2036, 0, 15).getTime());
    expect(far).toHaveLength(2);
  });

  it('종일 일정은 최소 하루, 끝이 시작보다 앞서면 30분으로', () => {
    const a = makeEvent({ start: at(8, 13), end: at(8, 13), allDay: true }, NOW);
    expect([a.start, a.end]).toEqual([at(8), at(9)]);
    const b = makeEvent({ start: at(8, 13), end: at(8, 12) }, NOW);
    expect(b.end - b.start).toBe(30 * 60_000);
  });
});

describe('알림', () => {
  const note = (guid: string, attributes: Note['attributes'], active = true) => ({ guid, title: guid, active, attributes });
  it('작업·일정·노트 리마인더를 시각 순으로, 완료·휴지통은 빼고', () => {
    const tasks = [
      makeTask({ title: '보고서', due: at(8, 15), reminders: [0, 30] }, NOW),
      makeTask({ title: '끝남', due: at(8, 15), reminders: [0], completed: 1 }, NOW),
      makeTask({ title: '휴지통 노트', due: at(8, 15), reminders: [0], noteGuid: 'gone' }, NOW),
      makeTask({ title: '종일', due: at(9), dueAllDay: true, reminders: [1440] }, NOW), // 전날 9시 = 8일 9시
    ];
    const events = [makeEvent({ title: '회의', start: at(1, 15), end: at(1, 16), repeat: { freq: 'weekly', interval: 1 }, reminders: [10] }, NOW)];
    const notes = [note('n1', { reminderOrder: 1, reminderTime: at(8, 14, 45) }), note('n2', { reminderOrder: 1, reminderTime: at(8, 14, 45), reminderDoneTime: 2 }), note('gone', {}, false)];
    const list = alertsBetween({ tasks, events, notes }, at(8, 9), at(8, 15));
    expect(list.map((a) => a.title)).toEqual(['종일', '보고서', 'n1', '회의', '보고서']);
    expect(list.find((a) => a.title === '회의')!.at).toBe(at(8, 14, 50));
    expect(new Set(list.map((a) => a.key)).size).toBe(list.length);
  });

  it('정해진 시각 알림은 마감이 없어도 울리고, 끝낸 작업은 빼고', () => {
    const tasks = [
      makeTask({ title: '전화', remindAt: at(8, 10) }, NOW),
      makeTask({ title: '끝', remindAt: at(8, 10), completed: 1 }, NOW),
      makeTask({ title: '둘 다', due: at(8, 15), reminders: [0], remindAt: at(8, 11) }, NOW),
    ];
    const list = alertsBetween({ tasks, events: [], notes: [] }, at(8, 9), at(8, 15));
    expect(list.map((a) => a.title)).toEqual(['전화', '둘 다', '둘 다']);
    expect(list[0].body).toBe('작업 알림');
    expect(makeTask({ remindAt: Number.NaN }, NOW).remindAt).toBeNull();
    expect(quickRemind(1, at(8, 9, 0) + 20_000)).toBe(at(8, 10, 1));
  });

  it('리마인더 정렬과 빠른 선택', () => {
    const a = { attributes: { reminderOrder: 5 } };
    const b = { attributes: { reminderOrder: 9, reminderTime: at(9) } };
    expect([a, b].sort(compareReminders)).toEqual([b, a]);
    const q = quickTimes(NOW);
    expect(q[0]).toEqual({ label: '오늘 저녁 6시', at: at(8, 18) });
    expect(new Date(q[2].at).getDay()).toBe(1);
    expect(quickTimes(at(8, 17, 50))[0].label).toBe('내일 오전 9시');
  });
});

describe('캘린더 배치', () => {
  it('월요일 시작 격자', () => {
    expect(new Date(mondayOf(NOW)).getDate()).toBe(7);
    const g = monthGrid(NOW);
    expect(g).toHaveLength(42);
    expect(new Date(g[0]).getDate()).toBe(30); // 11월 30일(월)
    expect(g[1] - g[0]).toBe(addDays(g[0], 1) - g[0]);
    expect(startOfDay(g[41])).toBe(g[41]);
  });
  it('겹치는 일정은 나란히', () => {
    const h = (a: number, b: number) => ({ start: a * 60, end: b * 60 });
    expect(layoutColumns([h(9, 10), h(9, 11), h(10, 12), h(13, 14)])).toEqual([[1, 2], [0, 2], [1, 2], [0, 1]]);
  });
});

describe('검색: 작업·리마인더', () => {
  const base = { guid: 'n', title: '', contentText: '', notebookGuid: 'nb', tagGuids: [], created: 0, updated: 0, hasTodo: false, hasCheckedTodo: false, hasUncheckedTodo: false } as unknown as Note;
  const ctx = { now: NOW, notebookName: () => '', notebookStack: () => null, tagName: () => '', tasksOf: () => ({ open: 1, done: 0 }), hasEvent: () => false };
  const m = (q: string, n: Partial<Note> = {}) => matchNote(parseQuery(q), { ...base, attributes: {}, ...n } as Note, ctx);
  it('contains:task 계열', () => {
    expect(m('contains:task')).toBe(true);
    expect(m('contains:taskNotCompleted')).toBe(true);
    expect(m('contains:taskCompleted')).toBe(false);
    expect(m('contains:calendarEvent')).toBe(false);
    expect(m('-contains:task')).toBe(false);
  });
  it('reminderOrder:* · reminderTime:day', () => {
    expect(m('reminderOrder:*')).toBe(false);
    expect(m('reminderOrder:*', { attributes: { reminderOrder: 1 } })).toBe(true);
    expect(m('reminderTime:day', { attributes: { reminderOrder: 1, reminderTime: at(8, 20) } })).toBe(true);
    expect(m('reminderTime:day+1', { attributes: { reminderOrder: 1, reminderTime: at(8, 20) } })).toBe(false);
    expect(m('reminderDoneTime:*', { attributes: { reminderOrder: 1, reminderDoneTime: 5 } })).toBe(true);
  });
});

describe('오래된 반복 일정', () => {
  it('몇 년 전에 시작한 매월·매년 일정도 달력에 나온다', () => {
    for (const freq of ['monthly', 'yearly'] as const)
      for (let y = 2000; y <= 2026; y++) {
        const start = new Date(y, 5, 15, 10).getTime();
        const e = makeEvent({ start, repeat: { freq, interval: 1 } });
        expect(occurrences(e, new Date(2026, 5, 1).getTime(), new Date(2026, 6, 1).getTime()).map((o) => o.start)).toEqual([new Date(2026, 5, 15, 10).getTime()]);
      }
  });
});
