/**
 * 작업 탭: 작업(마감일로 묶음) · 일정(앞으로 30일, 날짜별로 일정과 마감 작업) · 달력(한 달 격자, MonthGrid). 웹의 작업 화면·캘린더를 휴대폰에 맞게 줄인 것.
 */
import { useMemo, useState } from 'react';
import { Pressable, SectionList, Text, TextInput, View } from 'react-native';
import { CalendarDays, CheckCircle2 } from 'lucide-react-native';
import { addDays, BUCKET_LABEL, compareTasks, dateLabel, dueBucket, occurrences, startOfDay, timeLabel, type DueBucket } from '@core/tasks';
import type { Task } from '@core/types';
import { all, createTask, get, useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { Empty, Fab, Header } from '../../ui/kit';
import { SyncBadge } from '../../ui/SyncBadge';
import { AssignedTasks } from '../../ui/AssignedTasks';
import { MonthGrid } from '../../ui/MonthGrid';
import { online } from '../../lib/share';
import { safe } from '../../ui/dialogs';
import { Chip, newEventScreen, newTaskScreen, openEvent, openTask, s, TaskCheck, TaskRow } from '../../ui/planner';

type Mode = 'tasks' | 'agenda' | 'month';
type Filter = 'open' | 'flagged' | 'done' | 'assigned';
const ORDER: DueBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'none', 'done'];

export default function TasksTab() {
  const v = useVersion();
  const t = useTheme();
  const [mode, setMode] = useState<Mode>('tasks');
  const [filter, setFilter] = useState<Filter>('open');
  const [draft, setDraft] = useState('');
  const [day, setDay] = useState(() => startOfDay(Date.now()));

  const visible = (x: Task) => !x.noteGuid || get('note', x.noteGuid)?.active !== false;

  const taskSections = useMemo(() => {
    const list = all('task')
      .filter(visible)
      .filter((x) => (filter === 'done' ? !!x.completed : !x.completed && (filter !== 'flagged' || x.flagged)))
      .sort(compareTasks);
    if (filter === 'done') return list.length ? [{ title: '', data: list }] : [];
    const now = Date.now();
    return ORDER.map((b) => ({ title: BUCKET_LABEL[b], key: b, data: list.filter((x) => dueBucket(x, now) === b) })).filter((g) => g.data.length);
  }, [v, filter]);

  type AgendaItem = { key: string; kind: 'event' | 'task'; start: number; allDay: boolean; title: string; guid: string; location?: string; task?: Task };
  const agenda = useMemo(() => {
    const from = startOfDay(Date.now());
    const to = addDays(from, 30);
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

  const add = () => {
    const title = draft.trim();
    if (!title) return;
    if (safe(() => createTask({ title, flagged: filter === 'flagged' }))) setDraft('');
  };

  const sectionHeader = (title: string, key?: string) =>
    title ? <Text style={{ fontSize: 12, fontWeight: '700', paddingHorizontal: 18, paddingTop: 14, paddingBottom: 6, color: key === 'overdue' ? t.danger : t.ink3, backgroundColor: t.panel }}>{title}</Text> : null;

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header title="작업" right={<SyncBadge />} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingVertical: 10 }}>
        <Chip label="작업" on={mode === 'tasks'} onPress={() => setMode('tasks')} color={t.task} />
        <Chip label="일정" on={mode === 'agenda'} onPress={() => setMode('agenda')} color={t.event} />
        <Chip label="달력" on={mode === 'month'} onPress={() => setMode('month')} color={t.event} />
        {mode === 'tasks' ? (
          <View style={{ flexDirection: 'row', gap: 6, marginLeft: 'auto' }}>
            <Chip label="할 일" on={filter === 'open'} onPress={() => setFilter('open')} />
            <Chip label="플래그" on={filter === 'flagged'} onPress={() => setFilter('flagged')} />
            <Chip label="완료" on={filter === 'done'} onPress={() => setFilter('done')} />
            {online() ? <Chip label="맡겨진" on={filter === 'assigned'} onPress={() => setFilter('assigned')} /> : null}
          </View>
        ) : null}
      </View>
      {mode === 'month' ? (
        <MonthGrid v={v} selected={day} onSelect={setDay} />
      ) : mode === 'tasks' && filter === 'assigned' ? (
        <AssignedTasks />
      ) : mode === 'tasks' ? (
        <SectionList
          sections={taskSections}
          keyExtractor={(x) => x.guid}
          renderItem={({ item }) => <TaskRow task={item} />}
          renderSectionHeader={({ section }) => sectionHeader(section.title, (section as { key?: string }).key)}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 110 }}
          ListHeaderComponent={
            filter !== 'done' ? (
              <View style={[s.row, { borderBottomColor: t.line, alignItems: 'center' }]}>
                <View style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderStyle: 'dashed', borderColor: t.ink3 }} />
                <TextInput
                  value={draft}
                  onChangeText={setDraft}
                  onSubmitEditing={add}
                  submitBehavior="submit"
                  returnKeyType="done"
                  placeholder="작업 추가"
                  placeholderTextColor={t.ink3}
                  accessibilityLabel="작업 추가"
                  style={{ flex: 1, fontSize: 16, color: t.ink, paddingVertical: 4 }}
                />
              </View>
            ) : undefined
          }
          ListEmptyComponent={<Empty icon={<CheckCircle2 size={40} color={t.ink3} />} title={filter === 'done' ? '완료한 작업이 없습니다' : '할 작업이 없습니다'} body={filter === 'done' ? undefined : '위 칸에 적거나 + 버튼으로 마감·알림이 있는 작업을 만드세요.'} />}
        />
      ) : (
        <SectionList
          sections={agenda}
          keyExtractor={(x) => x.key}
          renderSectionHeader={({ section }) => sectionHeader(section.title)}
          stickySectionHeadersEnabled={false}
          contentContainerStyle={{ paddingBottom: 110 }}
          renderItem={({ item }) => (
            <Pressable
              onPress={() => (item.kind === 'event' ? openEvent(item.guid) : openTask(item.guid))}
              style={({ pressed }) => [s.row, { alignItems: 'center', backgroundColor: pressed ? t.surface : t.panel, borderBottomColor: t.line }]}
            >
              {item.kind === 'task' && item.task ? <TaskCheck task={item.task} /> : <View style={{ width: 22, alignItems: 'center' }}><View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: t.event }} /></View>}
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 16, color: item.kind === 'task' ? t.task : t.ink }} numberOfLines={1}>{item.title || (item.kind === 'task' ? '제목 없는 작업' : '제목 없는 일정')}</Text>
                <Text style={{ fontSize: 12, color: t.ink3 }} numberOfLines={1}>{item.allDay ? '하루 종일' : timeLabel(item.start)}{item.location ? ` · ${item.location}` : ''}</Text>
              </View>
            </Pressable>
          )}
          ListEmptyComponent={<Empty icon={<CalendarDays size={40} color={t.ink3} />} title="앞으로 30일 동안 일정이 없습니다" body="+ 버튼으로 일정을 만드세요." />}
        />
      )}
      <Fab onPress={() => (mode === 'tasks' ? newTaskScreen() : newEventScreen(mode === 'month' ? { day: String(day) } : {}))} />
    </View>
  );
}
