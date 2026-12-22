/**
 * 작업·일정 공용 조각 (모바일). 규칙은 웹과 같은 @core/tasks.
 */
import { noteTitle } from '@core/diary';
import { assigneeLabel } from '@core/assign';
import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Bell, Check, Flag, Repeat } from 'lucide-react-native';
import type { Task } from '@core/types';
import { dueBucket, dueLabel } from '@core/tasks';
import { get, setTaskDone, updateTask } from '../lib/store';
import { useTheme } from '../lib/theme';

export const openTask = (guid: string) => router.push({ pathname: '/task/[guid]', params: { guid } });
export const newTaskScreen = (params: Record<string, string> = {}) => router.push({ pathname: '/task/[guid]', params: { guid: 'new', ...params } });
export const openEvent = (guid: string) => router.push({ pathname: '/event/[guid]', params: { guid } });
export const newEventScreen = (params: Record<string, string> = {}) => router.push({ pathname: '/event/[guid]', params: { guid: 'new', ...params } });

export function TaskCheck({ task, size = 22 }: { task: Task; size?: number }) {
  const t = useTheme();
  const done = !!task.completed;
  return (
    <Pressable
      onPress={() => setTaskDone(task.guid, !done)}
      hitSlop={10}
      accessibilityRole="checkbox"
      accessibilityState={{ checked: done }}
      accessibilityLabel={done ? `'${task.title}' 완료 취소` : `'${task.title}' 완료`}
      style={{ width: size, height: size, borderRadius: size / 2, borderWidth: 1.5, borderColor: done ? t.ink3 : t.task, backgroundColor: done ? t.ink3 : 'transparent', alignItems: 'center', justifyContent: 'center' }}
    >
      {done ? <Check size={size - 8} color="#fff" strokeWidth={3} /> : null}
    </Pressable>
  );
}

export function TaskRow({ task, showNote = true }: { task: Task; showNote?: boolean }) {
  const t = useTheme();
  const b = dueBucket(task);
  const note = showNote && task.noteGuid ? get('note', task.noteGuid) : undefined;
  const done = !!task.completed;
  return (
    <Pressable onPress={() => openTask(task.guid)} style={({ pressed }) => [s.row, { backgroundColor: pressed ? t.surface : t.panel, borderBottomColor: t.line }]} accessibilityRole="button">
      <View style={{ paddingTop: 1 }}><TaskCheck task={task} /></View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[s.title, { color: done ? t.ink3 : t.ink, textDecorationLine: done ? 'line-through' : 'none' }]} numberOfLines={2}>{task.title || '제목 없는 작업'}</Text>
        {task.due != null || note || task.repeat || task.reminders.length || task.assignee ? (
          <View style={s.meta}>
            {task.due != null ? <Text style={[s.metaText, { color: b === 'overdue' ? t.danger : b === 'today' ? t.task : t.ink2, fontWeight: b === 'overdue' || b === 'today' ? '600' : '400' }]}>{dueLabel(task)}</Text> : null}
            {task.repeat ? <Repeat size={12} color={t.ink3} /> : null}
            {task.reminders.length ? <Bell size={12} color={t.ink3} /> : null}
            {note ? <Text style={[s.metaText, { color: t.ink3, flexShrink: 1 }]} numberOfLines={1}>· {noteTitle(note)}</Text> : null}
            {task.assignee ? <Text style={[s.metaText, { color: t.ink2 }]} numberOfLines={1}>· 👤 {assigneeLabel(task.assignee)}</Text> : null}
          </View>
        ) : null}
      </View>
      <Pressable onPress={() => updateTask(task.guid, { flagged: !task.flagged })} hitSlop={10} accessibilityLabel={task.flagged ? '플래그 빼기' : '플래그'}>
        <Flag size={18} color={task.flagged ? t.danger : t.line} fill={task.flagged ? t.danger : 'transparent'} />
      </Pressable>
    </Pressable>
  );
}

export function Chip({ label, on, onPress, disabled, color }: { label: string; on?: boolean; onPress(): void; disabled?: boolean; color?: string }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityState={{ selected: !!on, disabled: !!disabled }}
      style={[s.chip, { backgroundColor: on ? (color ?? t.accent) : t.chip, opacity: disabled ? 0.4 : 1 }]}
    >
      <Text style={{ fontSize: 13, fontWeight: '600', color: on ? '#fff' : t.ink2 }}>{label}</Text>
    </Pressable>
  );
}

export function FormRow({ label, children }: { label: string; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={[s.formRow, { borderBottomColor: t.line }]}>
      <Text style={[s.formLabel, { color: t.ink2 }]}>{label}</Text>
      <View style={s.chips}>{children}</View>
    </View>
  );
}

export const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  title: { fontSize: 16 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  metaText: { fontSize: 12 },
  chip: { height: 32, borderRadius: 16, paddingHorizontal: 12, alignItems: 'center', justifyContent: 'center' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' },
  formRow: { paddingHorizontal: 18, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, gap: 8 },
  formLabel: { fontSize: 13, fontWeight: '600' },
  input: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 10, height: 38, fontSize: 15, minWidth: 110 },
});
