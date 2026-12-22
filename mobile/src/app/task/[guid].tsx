/** 작업 화면 (새로 만들기: guid=new). 고친 내용은 '저장'을 눌러야 들어간다. */
import { noteTitle } from '@core/diary';
import { useState } from 'react';
import { ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Trash2 } from 'lucide-react-native';
import type { Priority, Repeat, Task } from '@core/types';
import { addDays, dateLabel, editPatch, fromInputs, makeTask, PRIORITY_LABEL, quickRemind, REMINDER_OPTIONS, REMINDERS_MAX, REPEAT_LABEL, startOfDay, timeLabel, toDateInput, toTimeInput } from '@core/tasks';
import { createTask, deleteTask, get, updateTask } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { remindersChanged } from '../../lib/notify';
import { Header, IconBtn } from '../../ui/kit';
import { Button } from '../../ui/form';
import { confirm, safe, toast } from '../../ui/dialogs';
import { parseAssignee } from '@core/assign';
import { personLabel } from '@core/comments';
import { authMessage, getSession, sync } from '../../lib/server';
import { assignApi, online } from '../../lib/share';
import { Chip, FormRow, s } from '../../ui/planner';

export default function TaskScreen() {
  const { guid, noteGuid } = useLocalSearchParams<{ guid: string; noteGuid?: string }>();
  const stored = guid !== 'new' ? get('task', guid) : undefined;
  const [x, setX] = useState<Task>(() => stored ?? makeTask({ noteGuid: noteGuid ?? null }));
  const t = useTheme();
  const set = (p: Partial<Task>) => setX((c) => ({ ...c, ...p }));
  const [dateText, setDateText] = useState(x.due != null ? toDateInput(x.due) : '');
  const [timeText, setTimeText] = useState(x.due != null && !x.dueAllDay ? toTimeInput(x.due) : '09:00');
  const hasDue = x.due != null;
  const today = startOfDay(Date.now());
  const note = x.noteGuid ? get('note', x.noteGuid) : undefined;
  const me = getSession()?.user;
  const [who, setWho] = useState(x.assignee?.email ?? '');
  const [remindText, setRemindText] = useState('');

  const setDue = (day: number | null, allDay = x.dueAllDay || x.due == null) => {
    if (day == null) return set({ due: null });
    setDateText(toDateInput(day));
    const at = allDay ? day : fromInputs(toDateInput(day), timeText) ?? day;
    set({ due: at, dueAllDay: allDay });
  };
  const save = () => {
    let assignee: Task['assignee'] = null;
    try {
      assignee = parseAssignee(who, who.trim().toLowerCase() === stored?.assignee?.email ? stored?.assignee?.name : personLabel(who.trim()));
    } catch (e) {
      return toast(e instanceof Error ? e.message : String(e));
    }
    const notifyTo = assignee && assignee.email !== stored?.assignee?.email && assignee.email !== me?.email.toLowerCase();
    const ok = safe(() => {
      const clean = { ...x, assignee, title: x.title.trim() || '제목 없는 작업' };
      if (stored) updateTask(clean.guid, editPatch(stored, clean));
      else createTask(clean);
      return true;
    });
    if (!ok) return;
    if (x.reminders.length || x.remindAt != null || stored?.remindAt != null) void remindersChanged();
    if (notifyTo && online()) {
      void sync.syncNow().then(() => assignApi.notify(x.guid)).then(
        (r) => toast(r.notified ? '담당자에게 알림 메일을 보냈습니다.' : r.account ? '담당자를 정했습니다.' : '담당자를 정했습니다. 그 주소로 가입하면 작업이 보입니다.'),
        (e) => toast(authMessage(e)),
      );
    }
    router.back();
  };

  if (guid !== 'new' && !stored) return <View style={{ flex: 1, backgroundColor: t.panel }}><Header back title="작업" /><Text style={{ padding: 24, color: t.ink3 }}>이 작업은 지워졌습니다.</Text></View>;

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header
        back
        title={stored ? '작업' : '새 작업'}
        right={stored ? (
          <IconBtn label="작업 삭제" onPress={async () => { if (await confirm({ title: '작업 삭제', message: `'${x.title || '제목 없는 작업'}'을(를) 삭제합니다.`, ok: '삭제', danger: true })) { deleteTask(x.guid); router.back(); } }}>
            <Trash2 size={20} color={t.danger} />
          </IconBtn>
        ) : null}
      />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={[s.formRow, { borderBottomColor: t.line }]}>
          <TextInput value={x.title} onChangeText={(v) => set({ title: v })} placeholder="작업 이름" placeholderTextColor={t.ink3} autoFocus={!stored} accessibilityLabel="작업 이름" style={{ fontSize: 20, fontWeight: '600', color: t.ink }} />
          <TextInput value={x.description} onChangeText={(v) => set({ description: v })} placeholder="설명 추가" placeholderTextColor={t.ink3} multiline accessibilityLabel="설명" style={{ fontSize: 15, color: t.ink2, minHeight: 36 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Switch value={!!x.completed} onValueChange={(v) => set({ completed: v ? Date.now() : null })} accessibilityLabel="완료" />
            <Text style={{ color: t.ink2 }}>완료</Text>
          </View>
        </View>
        <FormRow label="마감일">
          <Chip label="없음" on={!hasDue} onPress={() => setDue(null)} />
          <Chip label="오늘" on={hasDue && startOfDay(x.due!) === today} onPress={() => setDue(today)} />
          <Chip label="내일" on={hasDue && startOfDay(x.due!) === addDays(today, 1)} onPress={() => setDue(addDays(today, 1))} />
          <Chip label="다음 주" on={hasDue && startOfDay(x.due!) === addDays(today, 7)} onPress={() => setDue(addDays(today, 7))} />
          <TextInput
            value={dateText}
            onChangeText={(v) => { setDateText(v); const d = fromInputs(v); if (d != null) setDue(d); }}
            placeholder="2026-12-31"
            placeholderTextColor={t.ink3}
            accessibilityLabel="마감 날짜 (연-월-일)"
            style={[s.input, { color: t.ink, borderColor: t.line }]}
          />
        </FormRow>
        {hasDue ? (
          <FormRow label="시각">
            <Chip label="시간 없이" on={x.dueAllDay} onPress={() => set({ dueAllDay: true, due: startOfDay(x.due!) })} />
            <TextInput
              value={x.dueAllDay ? '' : timeText}
              onChangeText={(v) => { setTimeText(v); const at = fromInputs(toDateInput(x.due!), v); if (at != null && /^\d{1,2}:\d{2}$/.test(v)) set({ due: at, dueAllDay: false }); }}
              onFocus={() => x.dueAllDay && set({ dueAllDay: false, due: fromInputs(toDateInput(x.due!), timeText) ?? x.due })}
              placeholder="09:00"
              placeholderTextColor={t.ink3}
              accessibilityLabel="마감 시각 (시:분)"
              style={[s.input, { color: t.ink, borderColor: t.line }]}
            />
          </FormRow>
        ) : null}
        <FormRow label="반복">
          <Chip label="안 함" on={!x.repeat} onPress={() => set({ repeat: null })} disabled={!hasDue} />
          {(Object.keys(REPEAT_LABEL) as Repeat['freq'][]).map((f) => (
            <Chip key={f} label={REPEAT_LABEL[f]} on={x.repeat?.freq === f} onPress={() => set({ repeat: { freq: f, interval: 1 } })} disabled={!hasDue} />
          ))}
        </FormRow>
        <FormRow label="알림">
          {x.remindAt != null ? (
            <>
              <Chip label={`${dateLabel(x.remindAt)} ${timeLabel(x.remindAt)}`} on onPress={() => undefined} />
              <Chip label="지우기" onPress={() => set({ remindAt: null })} />
            </>
          ) : (
            <>
              <Chip label="1시간 뒤" onPress={() => set({ remindAt: quickRemind(1) })} />
              <Chip label="4시간 뒤" onPress={() => set({ remindAt: quickRemind(4) })} />
            </>
          )}
          <TextInput
            value={remindText}
            onChangeText={(v) => { setRemindText(v); const m = /^(\d{4}-\d{1,2}-\d{1,2})\s+(\d{1,2}:\d{2})$/.exec(v.trim()); const at = m ? fromInputs(m[1], m[2]) : null; if (at != null) set({ remindAt: at }); }}
            placeholder="직접: 2026-12-31 09:00"
            placeholderTextColor={t.ink3}
            accessibilityLabel="알림 시각 직접 (연-월-일 시:분)"
            style={[s.input, { color: t.ink, borderColor: t.line }]}
          />
        </FormRow>
        <FormRow label={`마감 기준 알림 (최대 ${REMINDERS_MAX}개)`}>
          {REMINDER_OPTIONS.map((o) => {
            const on = x.reminders.includes(o.minutes);
            return <Chip key={o.minutes} label={o.label} on={on} disabled={!hasDue || (!on && x.reminders.length >= REMINDERS_MAX)} onPress={() => set({ reminders: on ? x.reminders.filter((m) => m !== o.minutes) : [...x.reminders, o.minutes] })} />;
          })}
        </FormRow>
        <FormRow label="플래그·우선순위">
          <Chip label="플래그" on={x.flagged} color={t.danger} onPress={() => set({ flagged: !x.flagged })} />
          <Chip label="없음" on={!x.priority} onPress={() => set({ priority: null })} />
          {(['high', 'medium', 'low'] as Priority[]).map((p) => <Chip key={p} label={PRIORITY_LABEL[p]} on={x.priority === p} onPress={() => set({ priority: p })} />)}
        </FormRow>
        {note ? (
          <FormRow label="노트">
            <Chip label={noteTitle(note)} onPress={() => router.push({ pathname: '/note/[guid]', params: { guid: note.guid } })} />
            <Chip label="노트에서 빼기" onPress={() => set({ noteGuid: null })} />
          </FormRow>
        ) : null}
        {online() || x.assignee ? (
          <FormRow label="담당자">
            <TextInput
              value={who}
              onChangeText={setWho}
              placeholder="이메일 (비우면 없음)"
              placeholderTextColor={t.ink3}
              keyboardType="email-address"
              autoCapitalize="none"
              accessibilityLabel="담당자 이메일"
              editable={online()}
              style={[s.input, { color: t.ink, borderColor: t.line, minWidth: 200 }]}
            />
            {me && who.trim().toLowerCase() !== me.email.toLowerCase() ? <Chip label="나" onPress={() => setWho(me.email)} /> : null}
            {who ? <Chip label="지우기" onPress={() => setWho('')} /> : null}
          </FormRow>
        ) : null}
        <View style={{ paddingHorizontal: 18 }}>
          <Button title="저장" onPress={save} />
        </View>
      </ScrollView>
    </View>
  );
}
