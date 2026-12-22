/**
 * 작업 (실물 Evernote 휴대폰, 드라이브 기록 80~84·240~252): 머리(프로필 / 필터 · ···),
 * 묶는 기준 탭 줄(내 작업 · 노트북 · 노트 · 오늘 · 담당자별, 고른 탭은 굵은 글자 + 밑줄),
 * 그룹 머리 '이름 (개수) ⌄'(접기), 작업 줄(보라 빈 원 + 이름 / 회색 마감), 보라 FAB.
 * 캘린더는 따로 '캘린더' 섹션(calendar.tsx).
 */
import { noteTitle } from '@core/diary';
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, SectionList, StyleSheet, Text, TextInput, View } from 'react-native';
import { Book, ChevronDown, ChevronUp, FileText, ListChecks, ListFilter, MoreHorizontal, SquareCheck } from 'lucide-react-native';
import { assigneeLabel } from '@core/assign';
import { BUCKET_LABEL, compareTasks, dueBucket, type DueBucket } from '@core/tasks';
import type { Task } from '@core/types';
import { all, createTask, get, getSetting, setSetting, useVersion } from '../../lib/store';
import { online } from '../../lib/share';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, IconBtn } from '../../ui/kit';
import { TabHeader } from '../../ui/TopBar';
import { AssignedTasks } from '../../ui/AssignedTasks';
import { safe, sheet } from '../../ui/dialogs';
import { newTaskScreen, TaskRow } from '../../ui/planner';
import { useHideOnScroll } from '../../ui/nav';

type Group = 'mine' | 'notebook' | 'note' | 'due' | 'assignee';
const GROUPS: { id: Group; label: string }[] = [
  { id: 'mine', label: '내 작업' },
  { id: 'notebook', label: '노트북' },
  { id: 'note', label: '노트' },
  { id: 'due', label: '오늘' },
  { id: 'assignee', label: '담당자별' },
];
type Filter = 'all' | 'flagged' | 'assigned';
const ORDER: DueBucket[] = ['overdue', 'today', 'tomorrow', 'week', 'later', 'none', 'done'];

export default function TasksTab() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const [group, setGroup] = useState<Group>(getSetting<Group>('taskGroup') ?? 'mine');
  const [filter, setFilter] = useState<Filter>('all');
  const [closed, setClosed] = useState<string[]>([]);
  const [draft, setDraft] = useState('');
  const showDone = getSetting<boolean>('taskShowDone') ?? true;
  const doneLast = getSetting<boolean>('taskDoneLast') ?? true;

  const sections = useMemo(() => {
    const visible = (x: Task) => !x.noteGuid || get('note', x.noteGuid)?.active !== false;
    let list = all('task').filter(visible).filter((x) => (showDone || !x.completed) && (filter !== 'flagged' || x.flagged)).sort(compareTasks);
    if (doneLast) list = [...list.filter((x) => !x.completed), ...list.filter((x) => x.completed)];
    const by = new Map<string, { title: string; icon?: 'nb' | 'note'; data: Task[] }>();
    const add = (key: string, title: string, x: Task, icon?: 'nb' | 'note') => { const g = by.get(key) ?? { title, icon, data: [] }; g.data.push(x); by.set(key, g); };
    for (const x of list) {
      const note = x.noteGuid ? get('note', x.noteGuid) : undefined;
      if (group === 'mine') add('mine', '내 작업', x);
      else if (group === 'notebook') { const nb = note ? get('notebook', note.notebookGuid) : undefined; add(nb?.guid ?? '-', nb?.name ?? '노트 없는 작업', x, 'nb'); }
      else if (group === 'note') add(note?.guid ?? '-', note ? noteTitle(note) : '노트 없는 작업', x, 'note');
      else if (group === 'assignee') add(x.assignee?.email ?? '-', x.assignee ? assigneeLabel(x.assignee) : '할당되지 않음', x);
      else { const b = dueBucket(x); add(b, BUCKET_LABEL[b], x); }
    }
    const out = [...by.entries()].map(([key, g]) => ({ key, ...g }));
    if (group === 'due') out.sort((a, b) => ORDER.indexOf(a.key as DueBucket) - ORDER.indexOf(b.key as DueBucket));
    else if (group !== 'mine') out.sort((a, b) => (a.key === '-' ? 1 : b.key === '-' ? -1 : a.title.localeCompare(b.title, 'ko')));
    return out.map((g) => ({ ...g, count: g.data.length, data: closed.includes(g.key) ? [] : g.data }));
  }, [v, group, filter, closed, showDone, doneLast]);
  const total = sections.reduce((n, g) => n + g.count, 0);

  const add = () => {
    const title = draft.trim();
    if (title && safe(() => createTask({ title, flagged: filter === 'flagged' }))) setDraft('');
  };
  const pickFilter = () => sheet([
    { label: '모든 작업', selected: filter === 'all', onPress: () => setFilter('all') },
    { label: '플래그 지정됨', selected: filter === 'flagged', onPress: () => setFilter('flagged') },
    ...(online() ? [{ label: '나에게 맡겨진 작업', selected: filter === 'assigned', onPress: () => setFilter('assigned') }] : []),
  ], '작업 필터');
  const menu = () => sheet([
    { label: '완료된 작업 표시', toggle: showDone, onPress: () => setSetting('taskShowDone', showDone ? false : null) },
    { label: '완료된 작업을 아래로 이동', toggle: doneLast, onPress: () => setSetting('taskDoneLast', doneLast ? false : null) },
  ], '보기 옵션');

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader
        right={
          <>
            <IconBtn label="작업 필터" onPress={pickFilter}><ListFilter size={21} color={filter === 'all' ? t.ink : t.accent} /></IconBtn>
            <IconBtn label="작업 메뉴" onPress={menu}><MoreHorizontal size={21} color={t.ink} /></IconBtn>
          </>
        }
      />
      <View style={[st.tabsWrap, { borderBottomColor: t.line }]}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.tabs}>
          {GROUPS.map((g) => {
            const on = g.id === group;
            return (
              <Pressable key={g.id} onPress={() => { setGroup(g.id); setClosed([]); setSetting('taskGroup', g.id === 'mine' ? null : g.id); }} accessibilityRole="tab" accessibilityState={{ selected: on }}
                style={[st.tab, on && { borderBottomColor: t.ink }]}>
                <Text style={{ fontSize: 14, color: on ? t.ink : t.ink2, fontWeight: on ? '700' : '400' }}>{g.label}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      {filter === 'assigned' ? (
        <AssignedTasks />
      ) : (
        <SectionList
          sections={sections}
          keyExtractor={(x) => x.guid}
          renderItem={({ item }) => <TaskRow task={item} showNote={group !== 'note'} />}
          renderSectionHeader={({ section }) => {
            const s = section as (typeof sections)[number];
            const shut = closed.includes(s.key);
            return (
              <Pressable onPress={() => setClosed(shut ? closed.filter((k) => k !== s.key) : [...closed, s.key])} accessibilityRole="button" accessibilityState={{ expanded: !shut }}
                style={[st.gHead, { backgroundColor: t.panel }]}>
                {s.icon === 'nb' ? <Book size={16} color={t.ink2} /> : s.icon === 'note' ? <FileText size={16} color={t.ink2} /> : null}
                <Text style={[st.gTitle, { color: s.key === 'overdue' ? t.danger : t.ink }]} numberOfLines={1}>{s.title} <Text style={{ color: t.ink3, fontWeight: '400' }}>({s.count})</Text></Text>
                {shut ? <ChevronDown size={18} color={t.ink2} /> : <ChevronUp size={18} color={t.ink2} />}
              </Pressable>
            );
          }}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingBottom: 170 }}
          {...hide}
          ListHeaderComponent={
            <View style={[st.addRow, { backgroundColor: t.tile }]}>
              <View style={[st.ring, { borderColor: t.task }]} />
              <TextInput value={draft} onChangeText={setDraft} onSubmitEditing={add} submitBehavior="submit" returnKeyType="done"
                placeholder="작업 입력" placeholderTextColor={t.ink3} accessibilityLabel="작업 입력" style={{ flex: 1, fontSize: 16, color: t.ink, paddingVertical: 6 }} />
            </View>
          }
          ListEmptyComponent={!total ? (
            <EmptyState title="첫 번째 작업 만들기" body="할 일 목록과 실행 항목을 작업으로 관리해 보세요." action="작업 생성" color={t.task} onAction={() => newTaskScreen()}
              icon={<View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}><ListChecks size={56} color={t.task} /></View>} />
          ) : undefined}
        />
      )}
      <Fab onPress={() => newTaskScreen()} label="새 작업" color={t.task} icon={<SquareCheck size={25} color="#fff" />} />
    </View>
  );
}

const st = StyleSheet.create({
  tabsWrap: { borderBottomWidth: StyleSheet.hairlineWidth },
  tabs: { paddingHorizontal: 10 },
  tab: { paddingHorizontal: 10, paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  gHead: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 18, paddingTop: 16, paddingBottom: 6 },
  gTitle: { flex: 1, fontSize: 14, fontWeight: '600' },
  addRow: { flexDirection: 'row', alignItems: 'center', gap: 12, marginHorizontal: 16, marginTop: 12, borderRadius: 8, paddingHorizontal: 12 },
  ring: { width: 20, height: 20, borderRadius: 10, borderWidth: 1.5 },
});
