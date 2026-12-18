/**
 * 아래 내비게이션 (실물 Evernote 휴대폰 앱 11.x, 드라이브 '모바일' 기록 21·22절):
 * 떠 있는 흰 캡슐 안에 탭 3칸 + 더보기, 캡슐 오른쪽에 따로 떨어진 검은 원 AI 버튼.
 * 선택한 탭은 캡슐 안 옅은 강조색 알약. 아래로 스크롤하면 캡슐·AI 버튼이 숨는다.
 * 더보기는 오른쪽 아래 흰 카드 팝업(숨긴 섹션 + 모서리의 톱니 = 내비게이션 편집).
 * 어떤 섹션을 탭에 둘지는 설정 → 내비게이션에서 고른다(노트는 항상 보임).
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Animated, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Book, CalendarDays, CheckCircle2, FileText, House, LayoutGrid, LayoutTemplate, MoreHorizontal, Settings, Sparkles, Star, Tag, Users, Boxes } from 'lucide-react-native';
import { getSession } from '../lib/server';
import { getSetting, setSetting, useVersion } from '../lib/store';
import { useAiStatus } from '../lib/ai';
import { useTheme } from '../lib/theme';
import { toast } from './dialogs';

export type SectionId = 'home' | 'notes' | 'notebooks' | 'shortcuts' | 'tasks' | 'calendar' | 'tags' | 'shared' | 'templates' | 'spaces' | 'widgets';

interface SectionDef {
  id: SectionId;
  label: string;
  /** 탭 칸에 둘 수 있으면 (tabs) 안 화면 이름, 아니면 스택 화면 경로 */
  tab?: string;
  path?: string;
  icon(color: string, size: number): ReactNode;
  /** 로그인해야 쓰는 섹션 */
  online?: boolean;
}

export const SECTIONS: SectionDef[] = [
  { id: 'home', label: '홈', tab: 'index', icon: (c, s) => <House size={s} color={c} /> },
  { id: 'notes', label: '노트', tab: 'notes', icon: (c, s) => <FileText size={s} color={c} /> },
  { id: 'notebooks', label: '노트북', tab: 'notebooks', icon: (c, s) => <Book size={s} color={c} /> },
  { id: 'shortcuts', label: '바로가기', tab: 'shortcuts', icon: (c, s) => <Star size={s} color={c} /> },
  { id: 'tasks', label: '작업', tab: 'tasks', icon: (c, s) => <CheckCircle2 size={s} color={c} /> },
  { id: 'calendar', label: '캘린더', tab: 'calendar', icon: (c, s) => <CalendarDays size={s} color={c} /> },
  { id: 'tags', label: '태그', tab: 'tags', icon: (c, s) => <Tag size={s} color={c} /> },
  { id: 'shared', label: '공유', path: '/shared', online: true, icon: (c, s) => <Users size={s} color={c} /> },
  { id: 'templates', label: '템플릿', path: '/templates', icon: (c, s) => <LayoutTemplate size={s} color={c} /> },
  { id: 'spaces', label: '스페이스', path: '/spaces', online: true, icon: (c, s) => <Boxes size={s} color={c} /> },
  { id: 'widgets', label: '내 위젯', tab: 'widgets', icon: (c, s) => <LayoutGrid size={s} color={c} /> },
];
export const section = (id: SectionId) => SECTIONS.find((x) => x.id === id)!;
/** 탭 칸에 둘 수 있는 섹션 (노트는 늘 보임) */
export const TAB_SECTIONS = SECTIONS.filter((x) => x.tab);
const DEFAULT_TABS: SectionId[] = ['home', 'notes', 'notebooks'];
export const TAB_SLOTS = 3;

/** 지금 탭에 보이는 섹션 3개 (설정 'navTabs') */
export function getNavTabs(): SectionId[] {
  const v = getSetting<SectionId[]>('navTabs');
  const ok = Array.isArray(v) ? v.filter((id) => TAB_SECTIONS.some((x) => x.id === id)) : [];
  const list = ok.length === TAB_SLOTS && ok.includes('notes') ? ok : DEFAULT_TABS;
  return list;
}
export function setNavTabs(ids: SectionId[]) {
  setSetting('navTabs', ids.join() === DEFAULT_TABS.join() ? null : ids);
}
/** 앱을 열 때 처음 보일 화면 (설정 'startPage', 기본 홈) */
export const getStartPage = () => getSetting<SectionId>('startPage') ?? 'home';

/** 섹션 열기: 탭 화면이면 탭으로 전환, 아니면 스택으로 */
export function openSection(id: SectionId) {
  const d = section(id);
  if (d.online && !getSession()) return toast('서버에 로그인하면 쓸 수 있습니다.');
  if (d.tab) router.navigate(d.tab === 'index' ? '/' : (`/${d.tab}` as never));
  else if (d.path) router.push(d.path as never);
}

// ── 스크롤하면 숨기기 ──
let hidden = false;
const hideListeners = new Set<(h: boolean) => void>();
export function setBarHidden(h: boolean) {
  if (h === hidden) return;
  hidden = h;
  hideListeners.forEach((fn) => fn(h));
}
/** 목록·홈 ScrollView onScroll에 붙인다: 아래로 내리면 숨고, 위로 올리거나 맨 위면 보인다 */
export function useHideOnScroll() {
  const last = useRef(0);
  useEffect(() => () => setBarHidden(false), []);
  return {
    scrollEventThrottle: 32,
    onScroll: (e: { nativeEvent: { contentOffset: { y: number } } }) => {
      const y = e.nativeEvent.contentOffset.y;
      const dy = y - last.current;
      if (y < 24) setBarHidden(false);
      else if (dy > 6) setBarHidden(true);
      else if (dy < -6) setBarHidden(false);
      last.current = y;
    },
  };
}
function useBarHidden() {
  const [h, setH] = useState(hidden);
  useEffect(() => {
    hideListeners.add(setH);
    return () => void hideListeners.delete(setH);
  }, []);
  return h;
}

/** 아래 캡슐 높이·여백 (FAB·목록 아래 여백 계산용) */
export const BAR_HEIGHT = 61;
export function useBarBottom() {
  const insets = useSafeAreaInsets();
  return Math.max(insets.bottom, 12) + 4;
}
/** 목록 맨 아래가 캡슐·FAB에 가리지 않게 둘 여백 */
export function useListPad() {
  return useBarBottom() + BAR_HEIGHT + 90;
}

interface TabBarProps {
  state: { index: number; routes: { name: string; key: string }[] };
  navigation: { navigate(name: string): void; emit(e: { type: 'tabPress'; target: string; canPreventDefault: true }): { defaultPrevented: boolean } };
}

/** expo-router Tabs의 tabBar로 쓴다 */
export function FloatingTabBar({ state, navigation }: TabBarProps) {
  useVersion();
  const t = useTheme();
  const bottom = useBarBottom();
  const hide = useBarHidden();
  const [more, setMore] = useState(false);
  const slide = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.timing(slide, { toValue: hide ? 1 : 0, duration: 180, useNativeDriver: Platform.OS !== 'web' }).start();
  }, [hide]);
  const tabs = getNavTabs().map(section);
  const current = state.routes[state.index]?.name;
  const tabIds = tabs.map((x) => x.tab);
  const onMoreScreen = !tabIds.includes(current);

  const go = (name: string) => {
    const route = state.routes.find((r) => r.name === name);
    if (!route) return;
    const ev = navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
    if (!ev.defaultPrevented) navigation.navigate(name);
  };

  const ty = slide.interpolate({ inputRange: [0, 1], outputRange: [0, BAR_HEIGHT + bottom + 20] });
  return (
    <>
      <Animated.View pointerEvents={hide ? 'none' : 'box-none'} style={[st.wrap, { bottom, transform: [{ translateY: ty }] }]}>
        <View style={[st.capsule, { backgroundColor: t.float, borderColor: t.line }]} accessibilityRole="tablist">
          {tabs.map((sec) => {
            const on = current === sec.tab;
            return (
              <TabItem key={sec.id} label={sec.label} on={on} onPress={() => go(sec.tab!)}>
                {sec.icon(on ? t.accent : t.ink2, 21)}
              </TabItem>
            );
          })}
          <TabItem label="더보기" on={false} labelOn={more || onMoreScreen} onPress={() => setMore(true)} bgOn={onMoreScreen}>
            <MoreHorizontal size={21} color={more || onMoreScreen ? t.accent : t.ink2} />
          </TabItem>
        </View>
        <AiButton />
      </Animated.View>
      <MorePopup visible={more} current={current} hiddenIds={SECTIONS.filter((x) => !tabs.includes(x)).map((x) => x.id)} onClose={() => setMore(false)} bottom={bottom + BAR_HEIGHT + 8} />
    </>
  );
}

function TabItem({ label, on, labelOn, bgOn, onPress, children }: { label: string; on: boolean; labelOn?: boolean; bgOn?: boolean; onPress(): void; children: ReactNode }) {
  const t = useTheme();
  const lit = on || labelOn;
  return (
    <Pressable onPress={onPress} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={label} style={[st.tab, (on || bgOn) && { backgroundColor: t.accentSoft }]}>
      {children}
      <Text style={[st.tabLabel, { color: lit ? t.accent : t.ink2, fontWeight: lit ? '600' : '400' }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

/** 캡슐 오른쪽 검은 원 AI 버튼 (실물 지름 60pt, #141414) */
export function AiButton() {
  const t = useTheme();
  const ai = useAiStatus();
  const open = () => {
    if (ai?.enabled) return router.push('/assistant');
    if (getSession()) return router.push('/ai-key');
    toast('서버에 로그인하면 AI 비서를 쓸 수 있습니다.');
  };
  return (
    <Pressable onPress={open} accessibilityRole="button" accessibilityLabel="AI 비서" style={({ pressed }) => [st.ai, { backgroundColor: t.ai, opacity: pressed ? 0.85 : 1 }]}>
      <Sparkles size={22} color="#fff" fill="#fff" />
    </Pressable>
  );
}

/** 더보기 팝업: 오른쪽 아래 흰 카드, 오른쪽 위 모서리에 걸친 톱니(내비게이션 편집). 지금 화면은 강조색 + 점 */
function MorePopup({ visible, current, hiddenIds, onClose, bottom }: { visible: boolean; current: string; hiddenIds: SectionId[]; onClose(): void; bottom: number }) {
  const t = useTheme();
  const items = hiddenIds.map(section);
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="닫기" />
      <View style={[st.popup, { bottom, backgroundColor: t.float, borderColor: t.line }]}>
        {items.map((sec) => {
          const on = sec.tab === current;
          return (
            <Pressable key={sec.id} onPress={() => { onClose(); openSection(sec.id); }} accessibilityRole="menuitem" accessibilityLabel={sec.label}
              style={({ pressed }) => [st.popItem, pressed && { backgroundColor: t.surface }]}>
              {sec.icon(on ? t.accent : t.ink, 17)}
              <Text style={[st.popText, { color: on ? t.accent : t.ink }]}>{sec.label}</Text>
              {on ? <View style={[st.dot, { backgroundColor: t.accent }]} /> : null}
            </Pressable>
          );
        })}
        <Pressable onPress={() => { onClose(); router.push('/settings/navigation'); }} accessibilityRole="button" accessibilityLabel="내비게이션 편집"
          style={[st.gear, { backgroundColor: t.float, borderColor: t.line }]}>
          <Settings size={17} color={t.accent} />
        </Pressable>
      </View>
    </Modal>
  );
}

const shadow = Platform.select({
  web: { boxShadow: '0 4px 18px rgba(0,0,0,0.12)' } as object,
  default: { elevation: 6, shadowColor: '#000', shadowOpacity: 0.12, shadowRadius: 12, shadowOffset: { width: 0, height: 4 } },
});

const st = StyleSheet.create({
  wrap: { position: 'absolute', left: 16, right: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  capsule: { flex: 1, height: BAR_HEIGHT, borderRadius: BAR_HEIGHT / 2, borderWidth: StyleSheet.hairlineWidth, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-around', paddingHorizontal: 5, ...shadow },
  tab: { width: 66, height: 51, borderRadius: 26, alignItems: 'center', justifyContent: 'center', gap: 3 },
  tabLabel: { fontSize: 10 },
  ai: { width: 60, height: 60, borderRadius: 30, alignItems: 'center', justifyContent: 'center', ...shadow },
  popup: { position: 'absolute', right: 84, minWidth: 176, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, paddingVertical: 8, ...shadow },
  popItem: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: 42 },
  popText: { fontSize: 15, flex: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  gear: { position: 'absolute', top: -18, right: -14, width: 36, height: 36, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, alignItems: 'center', justifyContent: 'center', ...shadow },
});
