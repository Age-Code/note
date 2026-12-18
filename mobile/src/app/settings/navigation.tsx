/**
 * 설정 → 내비게이션 (실물 Evernote 휴대폰, 드라이브 기록 24~27):
 * 첫 화면 = 기본 시작 페이지 › / 네비게이션 사용자 정의 ›.
 * 시작 페이지 = 섹션 목록에 강조색 ✓. 사용자 정의 = 취소·저장 머리, '미리보기' 캡슐(3칸 + 더보기),
 * '섹션 사용자 정의' 줄마다 눈 아이콘(보임 = 강조색 눈, 숨김 = 회색 감은 눈, 노트 = 자물쇠).
 */
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Eye, EyeOff, Lock, MoreHorizontal } from 'lucide-react-native';
import { useTheme } from '../../lib/theme';
import { setSetting, useVersion } from '../../lib/store';
import { BackHeader, ModalHeader } from '../../ui/TopBar';
import { SettingRow } from '../../ui/settingsKit';
import { toast } from '../../ui/dialogs';
import { getNavTabs, getStartPage, section, SECTIONS, setNavTabs, TAB_SECTIONS, TAB_SLOTS, type SectionId } from '../../ui/nav';

type Mode = 'menu' | 'start' | 'custom';

export default function NavigationSettings() {
  useVersion();
  const t = useTheme();
  const [mode, setMode] = useState<Mode>('menu');
  if (mode === 'custom') return <Customize onDone={() => setMode('menu')} />;
  const start = getStartPage();
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <BackHeader title={mode === 'start' ? '기본 시작 페이지' : '내비게이션'} onBack={mode === 'start' ? () => setMode('menu') : undefined} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        {mode === 'menu' ? (
          <>
            <SettingRow label="기본 시작 페이지" detail="앱을 열 때 처음 보일 화면이에요." value={section(start).label} onPress={() => setMode('start')} />
            <SettingRow label="네비게이션 사용자 정의" detail="주요 네비게이션에 표시할 섹션을 선택합니다." onPress={() => setMode('custom')} />
          </>
        ) : (
          SECTIONS.map((x) => (
            <SettingRow key={x.id} icon={x.icon(x.id === start ? t.accent : t.ink, 20)} label={x.label} checked={x.id === start}
              onPress={() => { setSetting('startPage', x.id === 'home' ? null : x.id); setMode('menu'); }} />
          ))
        )}
      </ScrollView>
    </View>
  );
}

function Customize({ onDone }: { onDone(): void }) {
  const t = useTheme();
  const saved = getNavTabs();
  const [tabs, setTabs] = useState<SectionId[]>(saved);
  const changed = tabs.join() !== saved.join();
  const toggle = (id: SectionId) => {
    if (id === 'notes') return toast('노트는 늘 보여요.');
    if (tabs.includes(id)) return setTabs(tabs.filter((x) => x !== id));
    if (tabs.length >= TAB_SLOTS) return toast('새로운 섹션을 추가하려면 현재 표시 중인 섹션을 숨기세요.');
    // 원래 순서(섹션 목록 순)를 지킨다
    setTabs(TAB_SECTIONS.map((x) => x.id).filter((x) => x === id || tabs.includes(x)));
  };
  const save = () => {
    if (tabs.length !== TAB_SLOTS) return toast(`섹션을 ${TAB_SLOTS}개 고르세요.`);
    setNavTabs(tabs);
    onDone();
    router.back();
  };
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <ModalHeader title="네비게이션 사용자 정의" left="취소" onLeft={onDone} right="저장" onRight={save} rightDisabled={!changed || tabs.length !== TAB_SLOTS} />
      <ScrollView contentContainerStyle={{ paddingBottom: 40 }}>
        <Text style={[st.h, { color: t.ink }]}>미리보기</Text>
        <View style={[st.previewBox, { backgroundColor: t.tile }]}>
          <View style={[st.capsule, { backgroundColor: t.float, borderColor: t.line }]}>
            {[...tabs, null].map((id, i) => {
              const d = id ? section(id) : null;
              const on = i === 0;
              return (
                <View key={id ?? 'more'} style={[st.cell, on && { backgroundColor: t.accentSoft }]}>
                  {d ? d.icon(on ? t.accent : t.ink2, 18) : <MoreHorizontal size={18} color={t.ink2} />}
                  <Text style={{ fontSize: 10, color: on ? t.accent : t.ink2, marginTop: 2 }} numberOfLines={1}>{d ? d.label : '더보기'}</Text>
                </View>
              );
            })}
            {Array.from({ length: TAB_SLOTS - tabs.length }).map((_, i) => <View key={`e${i}`} style={[st.cell, st.emptyCell, { borderColor: t.line }]} />)}
          </View>
        </View>
        <Text style={[st.h, { color: t.ink }]}>섹션 사용자 정의</Text>
        <Text style={[st.sub, { color: t.ink3 }]}>새로운 섹션을 추가하려면 현재 표시 중인 섹션을 숨기세요.</Text>
        {TAB_SECTIONS.map((x) => {
          const on = tabs.includes(x.id);
          return (
            <Pressable key={x.id} onPress={() => toggle(x.id)} accessibilityRole="switch" accessibilityState={{ checked: on }} accessibilityLabel={x.label}
              style={({ pressed }) => [st.row, { borderBottomColor: t.line }, pressed && { backgroundColor: t.surface }]}>
              {x.icon(on ? t.accent : t.ink3, 20)}
              <Text style={{ flex: 1, fontSize: 16, color: on ? t.accent : t.ink3, fontWeight: on ? '600' : '400' }}>{x.label}</Text>
              {x.id === 'notes' ? <Lock size={18} color={t.ink3} /> : on ? <Eye size={20} color={t.accent} /> : <EyeOff size={20} color={t.ink3} />}
            </Pressable>
          );
        })}
      </ScrollView>
    </View>
  );
}

const st = StyleSheet.create({
  h: { fontSize: 16, fontWeight: '700', paddingHorizontal: 16, marginTop: 18 },
  sub: { fontSize: 13, paddingHorizontal: 16, marginTop: 4, marginBottom: 6 },
  previewBox: { marginHorizontal: 16, marginTop: 10, borderRadius: 12, padding: 18, alignItems: 'center' },
  capsule: { flexDirection: 'row', borderRadius: 30, borderWidth: StyleSheet.hairlineWidth, padding: 5, gap: 4 },
  cell: { width: 62, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  emptyCell: { borderWidth: 1, borderStyle: 'dashed' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16, height: 50, borderBottomWidth: StyleSheet.hairlineWidth },
});
