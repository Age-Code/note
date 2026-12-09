/**
 * 휴대폰 달력(한 달 격자): 날마다 일정·작업 점, 날을 누르면 아래에 그날 일정·마감 작업.
 * 좌우 화살표나 옆으로 밀기로 달을 넘긴다. '오늘'을 누르면 이번 달로.
 */
import { useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import { addDays, occurrences, startOfDay, timeLabel } from '@core/tasks';
import type { Task } from '@core/types';
import { all, get } from '../lib/store';
import { useTheme } from '../lib/theme';
import { openEvent, openTask, s as ps, TaskCheck } from './planner';

const WEEK = ['일', '월', '화', '수', '목', '금', '토'];

type Item = { key: string; kind: 'event' | 'task'; start: number; allDay: boolean; title: string; guid: string; location?: string; task?: Task };

/** 그 달 격자의 첫 칸(일요일)과 줄 수 */
export function monthGrid(year: number, month: number): { first: number; weeks: number } {
  const d1 = new Date(year, month, 1);
  const first = startOfDay(addDays(d1.getTime(), -d1.getDay()));
  const days = new Date(year, month + 1, 0).getDate();
  return { first, weeks: Math.ceil((d1.getDay() + days) / 7) };
}

export function MonthGrid({ v, selected, onSelect }: { v: number; selected: number; onSelect(day: number): void }) {
  const t = useTheme();
  const [ym, setYm] = useState(() => { const d = new Date(selected); return { y: d.getFullYear(), m: d.getMonth() }; });
  const move = (n: number) => setYm((c) => { const d = new Date(c.y, c.m + n, 1); return { y: d.getFullYear(), m: d.getMonth() }; });
  const moveRef = useRef(move);
  moveRef.current = move;
  const pan = useRef(
    PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => Math.abs(g.dx) > 24 && Math.abs(g.dx) > Math.abs(g.dy) * 2,
      onPanResponderRelease: (_, g) => { if (Math.abs(g.dx) > 50) moveRef.current(g.dx < 0 ? 1 : -1); },
    }),
  ).current;

  const { first, weeks } = monthGrid(ym.y, ym.m);
  const end = addDays(first, weeks * 7);
  const today = startOfDay(Date.now());

  // 날짜(0시 ms) → 그날 항목
  const byDay = useMemo(() => {
    const map = new Map<number, Item[]>();
    const push = (d: number, it: Item) => map.set(d, [...(map.get(d) ?? []), it]);
    for (const e of all('event'))
      for (const o of occurrences(e, first, end)) {
        // 여러 날 일정은 걸친 날마다
        const last = e.allDay ? addDays(startOfDay(o.end), -1) : startOfDay(Math.max(o.start, o.end - 1));
        for (let d = Math.max(startOfDay(o.start), first); d <= last && d < end; d = addDays(d, 1))
          push(d, { key: `${e.guid}:${o.start}:${d}`, kind: 'event', start: o.start, allDay: e.allDay, title: e.title, guid: e.guid, location: e.location });
      }
    for (const x of all('task'))
      if (x.due != null && x.due >= first && x.due < end && (!x.noteGuid || get('note', x.noteGuid)?.active !== false))
        push(startOfDay(x.due), { key: x.guid, kind: 'task', start: x.due, allDay: x.dueAllDay, title: x.title, guid: x.guid, task: x });
    for (const list of map.values()) list.sort((a, b) => Number(b.allDay) - Number(a.allDay) || a.start - b.start);
    return map;
  }, [v, first, end]);

  const dayItems = byDay.get(selected) ?? [];
  const sel = new Date(selected);
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 110 }}>
      <View {...pan.panHandlers}>
        <View style={st.head}>
          <Pressable accessibilityLabel="이전 달" hitSlop={10} onPress={() => move(-1)}><ChevronLeft size={22} color={t.ink2} /></Pressable>
          <Text accessibilityRole="header" style={[st.title, { color: t.ink }]}>{ym.y}년 {ym.m + 1}월</Text>
          <Pressable accessibilityLabel="다음 달" hitSlop={10} onPress={() => move(1)}><ChevronRight size={22} color={t.ink2} /></Pressable>
          <Pressable
            accessibilityRole="button"
            onPress={() => { const d = new Date(); setYm({ y: d.getFullYear(), m: d.getMonth() }); onSelect(today); }}
            style={[st.today, { borderColor: t.line }]}
          ><Text style={{ color: t.ink, fontSize: 13 }}>오늘</Text></Pressable>
        </View>
        <View style={st.week}>
          {WEEK.map((w, i) => <Text key={w} style={[st.wd, { color: i === 0 ? t.danger : t.ink3 }]}>{w}</Text>)}
        </View>
        {Array.from({ length: weeks }, (_, w) => (
          <View key={w} style={st.week}>
            {Array.from({ length: 7 }, (_, i) => {
              const d = addDays(first, w * 7 + i);
              const date = new Date(d);
              const inMonth = date.getMonth() === ym.m;
              const items = byDay.get(d) ?? [];
              const isSel = d === selected;
              const isToday = d === today;
              const events = items.filter((x) => x.kind === 'event').length;
              const tasks = items.filter((x) => x.kind === 'task').length;
              return (
                <Pressable
                  key={i}
                  accessibilityRole="button"
                  accessibilityLabel={`${date.getMonth() + 1}월 ${date.getDate()}일${items.length ? `, ${items.length}개` : ''}`}
                  accessibilityState={{ selected: isSel }}
                  onPress={() => { onSelect(d); if (!inMonth) setYm({ y: date.getFullYear(), m: date.getMonth() }); }}
                  style={st.cell}
                >
                  <View style={[st.num, isSel && { backgroundColor: t.accent }, !isSel && isToday && { borderWidth: 1.5, borderColor: t.accent }]}>
                    <Text style={{ fontSize: 15, fontWeight: isToday || isSel ? '700' : '400', color: isSel ? '#fff' : !inMonth ? t.ink3 : i === 0 ? t.danger : t.ink, opacity: inMonth ? 1 : 0.5 }}>{date.getDate()}</Text>
                  </View>
                  <View style={st.dots}>
                    {events ? <View style={[st.dot, { backgroundColor: t.event }]} /> : null}
                    {events > 1 ? <View style={[st.dot, { backgroundColor: t.event }]} /> : null}
                    {tasks ? <View style={[st.dot, { backgroundColor: t.task }]} /> : null}
                  </View>
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
      <Text style={{ fontSize: 12, fontWeight: '700', paddingHorizontal: 18, paddingTop: 16, paddingBottom: 6, color: t.ink3, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.line, marginTop: 8 }}>
        {sel.getMonth() + 1}월 {sel.getDate()}일 {WEEK[sel.getDay()]}요일
      </Text>
      {dayItems.length ? dayItems.map((item) => (
        <Pressable
          key={item.key}
          onPress={() => (item.kind === 'event' ? openEvent(item.guid) : openTask(item.guid))}
          style={({ pressed }) => [ps.row, { alignItems: 'center', backgroundColor: pressed ? t.surface : t.panel, borderBottomColor: t.line }]}
        >
          {item.kind === 'task' && item.task ? <TaskCheck task={item.task} /> : <View style={{ width: 22, alignItems: 'center' }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.event }} /></View>}
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 16, color: item.kind === 'task' ? t.task : t.ink }} numberOfLines={1}>{item.title || (item.kind === 'task' ? '제목 없는 작업' : '제목 없는 일정')}</Text>
            <Text style={{ fontSize: 12, color: t.ink3 }} numberOfLines={1}>{item.allDay ? '하루 종일' : timeLabel(item.start)}{item.location ? ` · ${item.location}` : ''}</Text>
          </View>
        </Pressable>
      )) : <Text style={{ paddingHorizontal: 18, paddingVertical: 12, color: t.ink3, fontSize: 14 }}>이날은 일정이 없습니다. + 버튼으로 만드세요.</Text>}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingBottom: 6 },
  title: { fontSize: 17, fontWeight: '700', minWidth: 110, textAlign: 'center' },
  today: { marginLeft: 'auto', borderWidth: 1, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 4 },
  week: { flexDirection: 'row', paddingHorizontal: 8 },
  wd: { flex: 1, textAlign: 'center', fontSize: 12, paddingVertical: 4 },
  cell: { flex: 1, alignItems: 'center', paddingVertical: 4, minHeight: 50 },
  num: { width: 32, height: 32, borderRadius: 16, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 3, height: 6, marginTop: 3 },
  dot: { width: 5, height: 5, borderRadius: 3 },
});
