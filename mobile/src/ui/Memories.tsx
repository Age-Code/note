/** '몇 년 전 오늘': 지난해들의 같은 날 쓴 일기 (홈과 일기 화면 위). 알림은 여기서 켜고 끈다 */
import { useMemo } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Bell, BellOff } from 'lucide-react-native';
import { noteTitle, throwbacks, type DiaryNote } from '@core/diary';
import { appSettings } from '@core/settings';
import { askPermission, remindersChanged } from '../lib/notify';
import { getPref, setPref } from '../lib/store';
import { useTheme } from '../lib/theme';
import { openNote, thumbOf } from './kit';
import { toast } from './dialogs';

export const memoryAlertsOn = () => !!appSettings(getPref('settings')).diary?.memories;

/** 켜기·끄기 (내 모든 기기에 같이 적용. 알림 허용은 기기마다 묻는다) */
export async function toggleMemoryAlerts() {
  const on = memoryAlertsOn();
  if (!on && !(await askPermission().catch(() => false))) return toast('알림이 막혀 있습니다. 휴대폰 설정에서 note 알림을 허용해 주세요.');
  const s = appSettings(getPref('settings'));
  setPref('settings', { ...s, diary: { ...s.diary, memories: !on } });
  void remindersChanged();
  toast(on ? '몇 년 전 오늘 알림을 껐습니다' : '지난해 같은 날 일기가 있으면 아침 9시에 알려 드립니다');
}

export function Memories({ list, style }: { list: DiaryNote[]; style?: object }) {
  const t = useTheme();
  const memories = useMemo(() => throwbacks(list), [list]);
  if (!memories.length) return null;
  const on = memoryAlertsOn();
  return (
    <View style={style}>
      <View style={st.head}>
        <Text style={[st.section, { color: t.ink2 }]}>오늘의 추억</Text>
        <Pressable onPress={() => void toggleMemoryAlerts()} accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel="몇 년 전 오늘 알림" hitSlop={8} style={st.bell}>
          {on ? <Bell size={14} color={t.accent} /> : <BellOff size={14} color={t.ink3} />}
          <Text style={{ color: on ? t.accent : t.ink2, fontSize: 12.5 }}>{on ? '알림 켜짐' : '알림 받기'}</Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 17 }}>
        {memories.map(({ years, note }) => {
          const img = thumbOf(note);
          return (
            <Pressable key={note.guid} onPress={() => openNote(note.guid)} accessibilityRole="button" accessibilityLabel={`${years}년 전 오늘, ${noteTitle(note)}`}
              style={[st.memory, { backgroundColor: t.surface }]}>
              {img ? <Image source={{ uri: img }} style={st.img} resizeMethod="resize" /> : null}
              <Text style={{ color: t.accent, fontSize: 12, fontWeight: '600' }}>{years}년 전 오늘</Text>
              <Text style={{ color: t.ink, fontSize: 14 }} numberOfLines={1}>{noteTitle(note)}</Text>
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 17, marginBottom: 8 },
  section: { fontSize: 13, fontWeight: '600' },
  bell: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  memory: { width: 150, borderRadius: 12, padding: 10, gap: 3 },
  img: { width: 130, height: 80, borderRadius: 8, marginBottom: 4 },
});
