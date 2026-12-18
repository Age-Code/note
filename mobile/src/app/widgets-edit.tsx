/**
 * 위젯 사용자 지정 (실물 Evernote 휴대폰, 드라이브 보충 기록 317·319~322·330):
 * 취소 · 사용자 지정 · 완료(바꾼 게 있어야 켜짐). 위 묶음 = 지금 위젯(빨간 ⊖ 빼기 · 연필 설정 · ⠿ 끌어서 순서),
 * '사용 가능한 위젯' 묶음 = 초록 ⊕ 넣기. 맨 아래 밑줄 '기본 위젯으로 재설정'(확인 창).
 */
import { useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { CircleMinus, CirclePlus, GripVertical, Pencil } from 'lucide-react-native';
import { EMPTY_FILTER } from '@core/noteFilter';
import { useTheme } from '../lib/theme';
import { ModalHeader } from '../ui/TopBar';
import { confirm } from '../ui/dialogs';
import { NotePicker } from '../ui/NotePicker';
import { NoteFilterModal } from '../ui/NotesView';
import { availableWidgets, DEFAULT_WIDGETS, EDITABLE, getWidgets, newWidget, setWidgets, WIDGET_LABEL, type Widget } from '../ui/widgets';

const ROW = 56;
const GREEN = '#3dae4f';

export default function WidgetsEdit() {
  const t = useTheme();
  const saved = useRef(getWidgets()).current;
  const [list, setList] = useState<Widget[]>(saved);
  const [editing, setEditing] = useState<Widget | null>(null);
  const changed = JSON.stringify(list) !== JSON.stringify(saved);
  const back = () => (router.canGoBack() ? router.back() : router.replace('/widgets'));
  const done = () => {
    setWidgets(JSON.stringify(list) === JSON.stringify(DEFAULT_WIDGETS) ? null : list);
    back();
  };
  const move = (from: number, to: number) => setList((l) => {
    const c = [...l];
    const [x] = c.splice(from, 1);
    c.splice(Math.max(0, Math.min(c.length, to)), 0, x);
    return c;
  });
  const patch = (id: string, p: Partial<Widget>) => setList((l) => l.map((w) => (w.id === id ? { ...w, ...p } : w)));
  const reset = async () => {
    if (await confirm({ title: '기본 위젯으로 재설정할까요?', message: '이 동작을 수행하면 내 위젯이 기본 설정으로 복귀돼요.', ok: '재설정', danger: true })) setList(DEFAULT_WIDGETS);
  };
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <ModalHeader title="사용자 지정" left="취소" onLeft={back} right="완료" rightDisabled={!changed} onRight={done} />
      <ScrollView contentContainerStyle={{ paddingBottom: 60 }}>
        <View style={[st.group, { backgroundColor: t.tile }]}>
          {list.map((w, i) => (
            <DragRow key={w.id} index={i} count={list.length} label={w.type === 'filtered' && w.name ? w.name : WIDGET_LABEL[w.type]} last={i === list.length - 1}
              onRemove={() => setList((l) => l.filter((x) => x.id !== w.id))}
              onEdit={EDITABLE.includes(w.type) ? () => setEditing(w) : undefined}
              onMove={(to) => move(i, to)} />
          ))}
          {!list.length ? <Text style={{ color: t.ink3, padding: 16 }}>아래에서 위젯을 넣으세요.</Text> : null}
        </View>
        <Text style={[st.caption, { color: t.ink3 }]}>사용 가능한 위젯</Text>
        <View style={[st.group, { backgroundColor: t.tile }]}>
          {availableWidgets(list).map((ty, i, arr) => (
            <Pressable key={ty} onPress={() => setList((l) => [...l, newWidget(ty)])} accessibilityRole="button" accessibilityLabel={`${WIDGET_LABEL[ty]} 넣기`}
              style={({ pressed }) => [st.row, pressed && { backgroundColor: t.surface }]}>
              <CirclePlus size={22} color={GREEN} />
              <View style={[st.rowBody, i < arr.length - 1 && { borderBottomColor: t.line, borderBottomWidth: StyleSheet.hairlineWidth }]}>
                <Text style={{ color: t.ink, fontSize: 16 }}>{WIDGET_LABEL[ty]}</Text>
              </View>
            </Pressable>
          ))}
        </View>
        <Pressable onPress={() => void reset()} accessibilityRole="button" style={{ alignSelf: 'center', marginTop: 24 }} hitSlop={8}>
          <Text style={{ color: t.ink2, fontSize: 15, textDecorationLine: 'underline' }}>기본 위젯으로 재설정</Text>
        </Pressable>
      </ScrollView>
      <NotePicker visible={editing?.type === 'pinned'} onClose={() => setEditing(null)} onPick={(guid) => editing && patch(editing.id, { note: guid })} />
      <NoteFilterModal visible={editing?.type === 'filtered'} value={editing?.filter ?? EMPTY_FILTER} onClose={() => setEditing(null)}
        onApply={(f) => { if (editing) patch(editing.id, { filter: f }); setEditing(null); }} />
    </View>
  );
}

/** 지금 위젯 한 줄: ⊖ · 이름 · (연필) · ⠿ 손잡이를 끌어 위아래로 옮긴다 */
function DragRow({ index, count, label, last, onRemove, onEdit, onMove }: { index: number; count: number; label: string; last: boolean; onRemove(): void; onEdit?(): void; onMove(to: number): void }) {
  const t = useTheme();
  const y = useRef(new Animated.Value(0)).current;
  const [drag, setDrag] = useState(false);
  const live = useRef({ index, count, onMove });
  live.current = { index, count, onMove };
  const pan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: () => true,
      onMoveShouldSetPanResponder: () => true,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => setDrag(true),
      onPanResponderMove: (_, g) => {
        const { index: i, count: n } = live.current;
        y.setValue(Math.max(-i * ROW, Math.min((n - 1 - i) * ROW, g.dy)));
      },
      onPanResponderRelease: (_, g) => {
        const { index: i, count: n, onMove: mv } = live.current;
        const to = Math.max(0, Math.min(n - 1, i + Math.round(g.dy / ROW)));
        y.setValue(0);
        setDrag(false);
        if (to !== i) mv(to);
      },
      onPanResponderTerminate: () => { y.setValue(0); setDrag(false); },
    }),
  ).current;
  return (
    <Animated.View style={[st.row, { transform: [{ translateY: y }], zIndex: drag ? 10 : 0 }, drag && { backgroundColor: t.surface, borderRadius: 10 }]}>
      <Pressable onPress={onRemove} hitSlop={8} accessibilityRole="button" accessibilityLabel={`${label} 빼기`}>
        <CircleMinus size={22} color={t.danger} />
      </Pressable>
      <View style={[st.rowBody, !last && { borderBottomColor: t.line, borderBottomWidth: StyleSheet.hairlineWidth }]}>
        <Text style={{ flex: 1, color: t.ink, fontSize: 16 }} numberOfLines={1}>{label}</Text>
        {onEdit ? (
          <Pressable onPress={onEdit} hitSlop={8} accessibilityRole="button" accessibilityLabel={`${label} 설정`} style={{ padding: 6 }}>
            <Pencil size={18} color={t.ink2} />
          </Pressable>
        ) : null}
        <View {...pan.panHandlers} accessibilityRole="adjustable" accessibilityLabel={`${label} 순서 옮기기`} style={st.grip}>
          <GripVertical size={20} color={t.ink2} />
        </View>
      </View>
    </Animated.View>
  );
}

const st = StyleSheet.create({
  group: { marginHorizontal: 16, marginTop: 8, borderRadius: 12, overflow: 'visible' },
  caption: { fontSize: 13, paddingHorizontal: 20, marginTop: 22, marginBottom: 2 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 16, height: ROW },
  rowBody: { flex: 1, flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', paddingRight: 8 },
  grip: { paddingHorizontal: 10, alignSelf: 'stretch', justifyContent: 'center' },
});
