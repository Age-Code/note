/** 일정 화면 (새로 만들기: guid=new). 날짜는 연-월-일, 시각은 시:분으로 적는다. */
import { noteTitle } from '@core/diary';
import { useState } from 'react';
import { ScrollView, Switch, Text, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Trash2 } from 'lucide-react-native';
import type { CalEvent, Repeat } from '@core/types';
import { addDays, editPatch, fromInputs, makeEvent, REMINDER_OPTIONS, REMINDERS_MAX, REPEAT_LABEL, startOfDay, toDateInput, toTimeInput } from '@core/tasks';
import { createEvent, createNote, deleteEvent, get, updateEvent } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { remindersChanged } from '../../lib/notify';
import { Header, IconBtn } from '../../ui/kit';
import { Button } from '../../ui/form';
import { confirm, safe } from '../../ui/dialogs';
import { Chip, FormRow, s } from '../../ui/planner';

const nextHour = () => { const d = new Date(); d.setMinutes(0, 0, 0); return d.getTime() + 3_600_000; };

export default function EventScreen() {
  const { guid, noteGuid, day } = useLocalSearchParams<{ guid: string; noteGuid?: string; day?: string }>();
  const stored = guid !== 'new' ? get('event', guid) : undefined;
  // 달력에서 고른 날(day, 그날 0시 ms)에 만들면 그날 오전 9시로 시작
  const [e, setE] = useState<CalEvent>(() => stored ?? makeEvent({ start: day && Number(day) > 0 ? Number(day) + 9 * 3_600_000 : nextHour(), noteGuid: noteGuid ?? null }));
  const t = useTheme();
  const set = (p: Partial<CalEvent>) => setE((c) => ({ ...c, ...p }));
  const [f, setF] = useState(() => ({
    sd: toDateInput(e.start), st: toTimeInput(e.start),
    ed: toDateInput(e.allDay ? addDays(e.end, -1) : e.end), et: toTimeInput(e.end),
  }));
  const note = e.noteGuid ? get('note', e.noteGuid) : undefined;

  /** 적은 글자로 시작·끝을 다시 계산 */
  const build = (cur: CalEvent, v: typeof f): CalEvent => {
    const start = fromInputs(v.sd, cur.allDay ? '00:00' : v.st);
    const endDay = fromInputs(v.ed, cur.allDay ? '00:00' : v.et);
    if (start == null || endDay == null) throw new Error('날짜는 2026-12-31, 시각은 14:30 처럼 적어 주세요.');
    return { ...cur, start, end: cur.allDay ? addDays(endDay, 1) : endDay, title: cur.title.trim() || '제목 없는 일정' };
  };
  const persist = () => {
    const clean = build(e, f);
    if (stored) updateEvent(clean.guid, editPatch(stored, clean));
    else if (get('event', clean.guid)) updateEvent(clean.guid, clean);
    else createEvent(clean);
    return clean;
  };
  const save = () => {
    if (!safe(persist)) return;
    if (e.reminders.length) void remindersChanged();
    router.back();
  };
  const field = (key: keyof typeof f, label: string, ph: string) => (
    <TextInput value={f[key]} onChangeText={(v) => setF({ ...f, [key]: v })} placeholder={ph} placeholderTextColor={t.ink3} accessibilityLabel={label} style={[s.input, { color: t.ink, borderColor: t.line }]} />
  );

  if (guid !== 'new' && !stored) return <View style={{ flex: 1, backgroundColor: t.panel }}><Header back title="일정" /><Text style={{ padding: 24, color: t.ink3 }}>이 일정은 지워졌습니다.</Text></View>;

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header
        back
        title={stored ? '일정' : '새 일정'}
        right={stored ? (
          <IconBtn label="일정 삭제" onPress={async () => { if (await confirm({ title: '일정 삭제', message: `'${e.title || '제목 없는 일정'}'${e.repeat ? '(반복 전체)' : ''}을(를) 삭제합니다.`, ok: '삭제', danger: true })) { deleteEvent(e.guid); router.back(); } }}>
            <Trash2 size={20} color={t.danger} />
          </IconBtn>
        ) : null}
      />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: 40 }}>
        <View style={[s.formRow, { borderBottomColor: t.line }]}>
          <TextInput value={e.title} onChangeText={(v) => set({ title: v })} placeholder="일정 이름" placeholderTextColor={t.ink3} autoFocus={!stored} accessibilityLabel="일정 이름" style={{ fontSize: 20, fontWeight: '600', color: t.ink }} />
          {e.external ? <Text style={{ fontSize: 12, color: t.ink3, marginTop: 4 }}>{e.external.provider === 'google' ? '구글 캘린더' : '아웃룩 캘린더'}와 연결된 일정 · 고치면 그쪽에도 반영됩니다</Text> : null}
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            <Switch
              value={e.allDay}
              accessibilityLabel="하루 종일"
              onValueChange={(v) => {
                set({ allDay: v });
                if (!v && f.st === '00:00') setF({ ...f, st: '09:00', et: '10:00' });
              }}
            />
            <Text style={{ color: t.ink2 }}>하루 종일</Text>
          </View>
        </View>
        <FormRow label="시작">
          {field('sd', '시작 날짜 (연-월-일)', '2026-12-31')}
          {!e.allDay ? field('st', '시작 시각 (시:분)', '09:00') : null}
          <Chip label="오늘" onPress={() => setF({ ...f, sd: toDateInput(startOfDay(Date.now())), ed: toDateInput(startOfDay(Date.now())) })} />
          <Chip label="내일" onPress={() => { const d = toDateInput(addDays(startOfDay(Date.now()), 1)); setF({ ...f, sd: d, ed: d }); }} />
        </FormRow>
        <FormRow label="끝">
          {field('ed', '끝 날짜 (연-월-일)', '2026-12-31')}
          {!e.allDay ? field('et', '끝 시각 (시:분)', '10:00') : null}
        </FormRow>
        <FormRow label="반복">
          <Chip label="안 함" on={!e.repeat} onPress={() => set({ repeat: null })} />
          {(Object.keys(REPEAT_LABEL) as Repeat['freq'][]).map((fr) => <Chip key={fr} label={REPEAT_LABEL[fr]} on={e.repeat?.freq === fr} onPress={() => set({ repeat: { freq: fr, interval: 1 } })} />)}
        </FormRow>
        <FormRow label={`알림 (최대 ${REMINDERS_MAX}개)`}>
          {REMINDER_OPTIONS.map((o) => {
            const on = e.reminders.includes(o.minutes);
            return <Chip key={o.minutes} label={o.label} on={on} disabled={!on && e.reminders.length >= REMINDERS_MAX} onPress={() => set({ reminders: on ? e.reminders.filter((m) => m !== o.minutes) : [...e.reminders, o.minutes] })} />;
          })}
        </FormRow>
        <FormRow label="장소·설명">
          <TextInput value={e.location} onChangeText={(v) => set({ location: v })} placeholder="장소" placeholderTextColor={t.ink3} accessibilityLabel="장소" style={[s.input, { color: t.ink, borderColor: t.line, flex: 1 }]} />
          <TextInput value={e.description} onChangeText={(v) => set({ description: v })} placeholder="설명" placeholderTextColor={t.ink3} multiline accessibilityLabel="설명" style={[s.input, { color: t.ink, borderColor: t.line, width: '100%', height: undefined, minHeight: 38, paddingVertical: 8 }]} />
        </FormRow>
        <FormRow label="노트">
          {note ? (
            <Chip label={noteTitle(note)} onPress={() => router.push({ pathname: '/note/[guid]', params: { guid: note.guid } })} />
          ) : (
            <Chip
              label="회의 노트 만들기"
              onPress={() => {
                const saved = safe(persist);
                if (!saved) return;
                const n = createNote(undefined, { title: saved.title });
                updateEvent(saved.guid, { noteGuid: n.guid });
                router.replace({ pathname: '/note/[guid]', params: { guid: n.guid } });
              }}
            />
          )}
        </FormRow>
        <View style={{ paddingHorizontal: 18 }}>
          <Button title="저장" onPress={save} />
        </View>
      </ScrollView>
    </View>
  );
}
