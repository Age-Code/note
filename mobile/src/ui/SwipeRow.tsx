/**
 * 노트 줄 왼쪽으로 밀기 (실물 Evernote 휴대폰, 드라이브 보충 기록 312):
 * 줄이 왼쪽으로 밀리고 오른쪽에 동그라미 단추 3개(아래 작은 글자) — 더보기(회색) · 바로가기(청록) · 삭제(빨강).
 * 한 번에 한 줄만 열린다. 다른 곳을 밀거나 단추를 누르면 닫힌다.
 */
import { useRef, type ReactNode } from 'react';
import { Animated, PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTheme } from '../lib/theme';

export interface SwipeAction { label: string; icon: ReactNode; color: string; onPress(): void }

const BTN = 72;
let closeOpen: (() => void) | null = null;
let lastSwipe = 0;
/** 방금 민 줄이면 true (웹은 밀고 손을 떼면 click이 따라와 줄이 열리므로 그 누르기를 무시한다) */
export const swipeJustEnded = () => Date.now() - lastSwipe < 400;

export function SwipeRow({ actions, children, disabled }: { actions: SwipeAction[]; children: ReactNode; disabled?: boolean }) {
  const t = useTheme();
  const width = actions.length * BTN;
  const x = useRef(new Animated.Value(0)).current;
  const open = useRef(false);
  const settle = (to: number) => {
    open.current = to !== 0;
    Animated.spring(x, { toValue: to, useNativeDriver: false, bounciness: 0, speed: 20 }).start();
  };
  const close = () => settle(0);
  const pan = useRef(
    PanResponder.create({
      // 줄 안의 Pressable이 먼저 잡고 있으므로, 가로로 밀 때는 부모가 가로챈다(Capture)
      onMoveShouldSetPanResponderCapture: (_, g) => !disabled && Math.abs(g.dx) > 12 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderTerminationRequest: () => false,
      onPanResponderGrant: () => {
        if (closeOpen && closeOpen !== close) closeOpen();
        closeOpen = close;
      },
      onPanResponderMove: (_, g) => {
        const base = open.current ? -width : 0;
        x.setValue(Math.max(-width - 24, Math.min(0, base + g.dx)));
      },
      onPanResponderRelease: (_, g) => {
        lastSwipe = Date.now();
        const base = open.current ? -width : 0;
        settle(base + g.dx < -width / 2.5 || g.vx < -0.5 ? -width : 0);
      },
      onPanResponderTerminate: () => settle(open.current ? -width : 0),
    }),
  ).current;
  return (
    <View style={{ overflow: 'hidden' }}>
      <View style={[st.actions, { width, backgroundColor: t.panel }]}>
        {actions.map((a) => (
          <Pressable key={a.label} onPress={() => { close(); a.onPress(); }} accessibilityRole="button" accessibilityLabel={a.label} style={st.btn}>
            <View style={[st.circle, { backgroundColor: a.color }]}>{a.icon}</View>
            <Text style={[st.label, { color: t.ink2 }]}>{a.label}</Text>
          </Pressable>
        ))}
      </View>
      <Animated.View style={{ transform: [{ translateX: x }], backgroundColor: t.panel }} {...pan.panHandlers}>
        {children}
      </Animated.View>
    </View>
  );
}

const st = StyleSheet.create({
  actions: { position: 'absolute', right: 0, top: 0, bottom: 0, flexDirection: 'row', alignItems: 'center' },
  btn: { width: BTN, alignItems: 'center', justifyContent: 'center', gap: 6 },
  circle: { width: 46, height: 46, borderRadius: 23, alignItems: 'center', justifyContent: 'center' },
  label: { fontSize: 12 },
});
