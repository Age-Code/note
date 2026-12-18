/**
 * 캘린더 (실물 Evernote 휴대폰, 드라이브 기록 85~88): 머리(프로필 / 오늘 · ···), 보기 = 일정 · 월(··· → 보기 옵션 설정),
 * 캘린더 강조색은 주황(FAB). 로그인했으면 아래 '외부 캘린더 계정 추가'.
 */
import { useMemo, useState } from 'react';
import { Pressable, SectionList, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CalendarDays, CalendarPlus, CalendarRange, List, MoreHorizontal, Settings } from 'lucide-react-native';
import { addDays, dateLabel, occurrences, startOfDay, timeLabel } from '@core/tasks';
import type { Task } from '@core/types';
import { all, get, getSetting, setSetting, useVersion } from '../../lib/store';
import { getSession } from '../../lib/server';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, IconBtn } from '../../ui/kit';
import { TabHeader } from '../../ui/TopBar';
import { MonthGrid } from '../../ui/MonthGrid';
import { sheet } from '../../ui/dialogs';
import { newEventScreen, openEvent, openTask, s, TaskCheck } from '../../ui/planner';
import { useHideOnScroll } from '../../ui/nav';

type Mode = 'agenda' | 'month';

export default function CalendarTab() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const [mode, setModeS] = useState<Mode>(getSetting<Mode>('calView') ?? 'agenda');
  const setMode = (m: Mode) => { setModeS(m); setSetting('calView', m === 'agenda' ? null : m); };
  const [day, setDay] = useState(() => startOfDay(Date.now()));
  const [gridKey, setGridKey] = useState(0);

  type AgendaItem = { key: string; kind: 'event' | 'task'; start: number; allDay: boolean; title: string; guid: string; location?: string; task?: Task };
  const agenda = useMemo(() => {
    const from = startOfDay(Date.now());
    const to = addDays(from, 30);
    const visible = (x: Task) => !x.noteGuid || get('note', x.noteGuid)?.active !== false;
    const items: AgendaItem[] = [];
    for (const e of all('event'))
      for (const o of occurrences(e, from, to)) items.push({ key: `${e.guid}:${o.start}`, kind: 'event', start: o.start, allDay: e.allDay, title: e.title, guid: e.guid, location: e.location });
    for (const x of all('task').filter(visible))
      if (x.due != null && x.due >= from && x.due < to) items.push({ key: x.guid, kind: 'task', start: x.due, allDay: x.dueAllDay, title: x.title, guid: x.guid, task: x });
    items.sort((a, b) => a.start - b.start || Number(b.allDay) - Number(a.allDay));
    const byDay = new Map<number, AgendaItem[]>();
    for (const it of items) {
      const d = Math.max(startOfDay(it.start), from);
      byDay.set(d, [...(byDay.get(d) ?? []), it]);
    }
    return [...byDay.entries()].map(([d, data]) => ({ title: dateLabel(d), key: String(d), data }));
  }, [v]);

  const month = new Date(day).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long' });
  const menu = () => sheet([
    { label: '일정 목록', icon: <List size={19} color={mode === 'agenda' ? t.accent : t.ink} />, selected: mode === 'agenda', onPress: () => setMode('agenda') },
    { label: '월', icon: <CalendarRange size={19} color={mode === 'month' ? t.accent : t.ink} />, selected: mode === 'month', onPress: () => setMode('month') },
    ...(getSession() ? [{ label: '캘린더 계정 추가…', divider: true, icon: <CalendarPlus size={19} color={t.ink} />, onPress: () => router.push('/calendar-feed') }] : []),
    { label: '캘린더 설정', icon: <Settings size={19} color={t.ink} />, onPress: () => router.push('/settings/calendar') },
  ], '보기 옵션 설정');

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader
        right={
          <>
            <IconBtn label="오늘로" onPress={() => { setDay(startOfDay(Date.now())); setGridKey((k) => k + 1); }}><CalendarDays size={21} color={t.ink} /></IconBtn>
            <IconBtn label="캘린더 메뉴" onPress={menu}><MoreHorizontal size={21} color={t.ink} /></IconBtn>
          </>
        }
      >
        <Text style={{ color: t.ink, fontSize: 15, marginLeft: 10 }}>{month}</Text>
      </TabHeader>
      {mode === 'month' ? (
        <MonthGrid key={gridKey} v={v} selected={day} onSelect={setDay} />
      ) : (
        <SectionList
          sections={agenda}
          keyExtractor={(x) => x.key}
          {...hide}
          renderSectionHeader={({ section }) => <Text style={{ fontSize: 13, fontWeight: '700', paddingHorizontal: 18, paddingTop: 16, paddingBottom: 6, color: t.ink2, backgroundColor: t.panel }}>{section.title}</Text>}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: 170 }}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => (item.kind === 'event' ? openEvent(item.guid) : openTask(item.guid))}
              style={({ pressed }) => [s.row, { alignItems: 'center', backgroundColor: pressed ? t.surface : t.panel, borderBottomColor: t.line }]}
            >
              {item.kind === 'task' && item.task ? <TaskCheck task={item.task} /> : <View style={{ width: 4, alignSelf: 'stretch', borderRadius: 2, backgroundColor: t.calendar }} />}
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, color: t.ink }} numberOfLines={1}>{item.title || (item.kind === 'task' ? '제목 없는 작업' : '제목 없는 일정')}</Text>
                <Text style={{ fontSize: 12, color: t.ink3 }} numberOfLines={1}>{item.allDay ? '하루 종일' : timeLabel(item.start)}{item.location ? ` · ${item.location}` : ''}</Text>
              </View>
            </Pressable>
          )}
          ListEmptyComponent={<EmptyState title="앞으로 30일 동안 일정이 없습니다" body="오른쪽 아래 버튼으로 일정을 만드세요." action="일정 만들기" color={t.calendar} onAction={() => newEventScreen()}
            icon={<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><CalendarDays size={56} color={t.calendar} /></View>} />}
        />
      )}
      <Fab onPress={() => newEventScreen(mode === 'month' ? { day: String(day) } : {})} label="새 일정" color={t.calendar} icon={<CalendarPlus size={25} color="#fff" />} />
    </View>
  );
}
