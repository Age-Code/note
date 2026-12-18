/**
 * 노트 작업 메뉴 (실물 Evernote 휴대폰 노트 ···, 드라이브 기록 151~153·283): 전체 화면, 오른쪽 위 '완료'.
 * 맨 위 회색 큰 타일 3개(아이콘 위·글자 아래) + 구분선으로 나뉜 줄 묶음. '노트 정보'는 같은 창 안의 다음 화면.
 */
import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ChevronLeft } from 'lucide-react-native';
import { useTheme } from '../lib/theme';
import { SheetRow, type SheetItem } from './dialogs';

export interface NoteTile { label: string; icon: ReactNode; onPress(): void; disabled?: boolean }
/** 줄에 › 를 붙이려면 more */
export type NoteActionItem = SheetItem & { more?: boolean };

export function NoteActionsModal({ visible, onClose, tiles, groups, info }: {
  visible: boolean;
  onClose(): void;
  tiles: NoteTile[];
  groups: NoteActionItem[][];
  /** 노트 정보 화면 (null이면 줄 없음) */
  info?: { title: string; rows: [string, string][] } | null;
}) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const [showInfo, setShowInfo] = useState(false);
  const close = () => { setShowInfo(false); onClose(); };
  // 메뉴를 먼저 닫고 동작한다 (다른 화면·시트가 이 창 아래에 깔리지 않게)
  const run = (fn: () => void) => () => { close(); setTimeout(fn, 60); };
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} presentationStyle="fullScreen">
      <View style={{ flex: 1, backgroundColor: t.panel, paddingTop: insets.top }}>
        <View style={st.head}>
          {showInfo ? (
            <Pressable onPress={() => setShowInfo(false)} hitSlop={8} accessibilityRole="button" accessibilityLabel="뒤로" style={st.side}>
              <ChevronLeft size={26} color={t.ink} />
            </Pressable>
          ) : <View style={st.side} />}
          <Text style={[st.title, { color: t.ink }]}>{showInfo ? '노트 정보' : '노트 작업 메뉴'}</Text>
          <Pressable onPress={close} hitSlop={8} accessibilityRole="button" style={[st.side, { alignItems: 'flex-end' }]}>
            <Text style={{ color: t.accent, fontSize: 16, fontWeight: '600' }}>완료</Text>
          </Pressable>
        </View>
        {showInfo && info ? (
          <ScrollView contentContainerStyle={{ padding: 20, paddingBottom: insets.bottom + 40 }}>
            <Text style={{ color: t.ink, fontSize: 20, fontWeight: '700', marginBottom: 16 }}>{info.title || '제목 없음'}</Text>
            {info.rows.map(([k, v]) => (
              <View key={k} style={{ marginBottom: 14 }}>
                <Text style={{ color: t.ink3, fontSize: 13 }}>{k}</Text>
                <Text style={{ color: t.ink, fontSize: 15, marginTop: 2 }} selectable>{v}</Text>
              </View>
            ))}
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 30 }}>
            {tiles.length ? (
              <View style={st.tiles}>
                {tiles.map((x) => (
                  <Pressable key={x.label} onPress={run(x.onPress)} disabled={x.disabled} accessibilityRole="button" accessibilityLabel={x.label}
                    style={({ pressed }) => [st.tile, { backgroundColor: pressed ? t.line : t.tile, opacity: x.disabled ? 0.4 : 1 }]}>
                    {x.icon}
                    <Text style={{ color: t.ink, fontSize: 13, marginTop: 6 }}>{x.label}</Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
            {groups.filter((g) => g.length).map((g, gi) => (
              <View key={gi}>
                {gi || tiles.length ? <View style={[st.divider, { backgroundColor: t.line }]} /> : null}
                {g.map((it) => (
                  <View key={it.label}>
                    <SheetRow item={{ ...it, detail: it.detail ?? (it.more ? '›' : undefined) }} onPress={it.toggle !== undefined ? it.onPress : run(it.onPress)} />
                  </View>
                ))}
              </View>
            ))}
            {info ? (
              <>
                <View style={[st.divider, { backgroundColor: t.line }]} />
                <SheetRow item={{ label: '노트 정보', detail: '›', onPress: () => undefined }} onPress={() => setShowInfo(true)} />
              </>
            ) : null}
          </ScrollView>
        )}
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 16, height: 50 },
  side: { width: 60 },
  title: { fontSize: 17, fontWeight: '700' },
  tiles: { flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingTop: 6, paddingBottom: 12 },
  tile: { flex: 1, height: 72, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  divider: { height: StyleSheet.hairlineWidth, marginVertical: 4, marginHorizontal: 0 },
});
