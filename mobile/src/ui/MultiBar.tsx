/**
 * 노트 여러 개 고르기 (휴대폰): 목록에서 노트를 길게 누르면 고르기가 시작되고, 누를 때마다 넣고 뺀다.
 * 아래 막대에 'N개 선택됨'과 한꺼번에 할 동작 — 합치기·이동·태그·바로가기·휴지통 (웹 MultiNotesPane과 같은 동작).
 */
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Combine, FolderInput, Star, Tag as TagIcon, Trash2, X } from 'lucide-react-native';
import type { ReactNode } from 'react';
import { all, addTagToNote, getShortcuts, mergeNotes, moveNote, toggleShortcut, trashNote } from '../lib/store';
import { useTheme } from '../lib/theme';
import { confirm, prompt, safe, sheet, toast } from './dialogs';

export function MultiBar({ picked, onDone }: { picked: string[]; onDone(): void }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const n = picked.length;
  const btn = (icon: ReactNode, label: string, onPress: () => void, disabled = false) => (
    <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityLabel={label} style={[st.btn, { opacity: disabled ? 0.35 : 1 }]}>
      {icon}
      <Text style={{ color: t.ink2, fontSize: 11 }}>{label}</Text>
    </Pressable>
  );
  const allShortcut = picked.every((g) => getShortcuts().some((s) => s.kind === 'note' && s.id === g));
  return (
    <View style={[st.bar, { backgroundColor: t.panel, borderTopColor: t.line, paddingBottom: Math.max(insets.bottom, 8) }]} accessibilityLabel={`노트 ${n}개 선택됨`}>
      <View style={st.head}>
        <Pressable onPress={onDone} hitSlop={10} accessibilityRole="button" accessibilityLabel="선택 해제"><X size={20} color={t.ink2} /></Pressable>
        <Text style={{ color: t.ink, fontSize: 15, fontWeight: '700', flex: 1 }}>노트 {n}개 선택됨</Text>
      </View>
      <View style={st.row}>
        {btn(<Combine size={20} color={t.ink2} />, '합치기', () => void sheet([
          { label: '합치기 (나머지는 휴지통으로)', onPress: () => { const m = safe(() => mergeNotes(picked)); if (m) { toast(`노트 ${n}개를 합쳤습니다`); onDone(); } } },
          { label: '합치기 (원본 남기기)', onPress: () => { const m = safe(() => mergeNotes(picked, { keepOriginals: true })); if (m) { toast('합친 새 노트를 만들었습니다'); onDone(); } } },
          { label: '노트 제목을 넣어 합치기', onPress: () => { const m = safe(() => mergeNotes(picked, { titles: true })); if (m) { toast(`노트 ${n}개를 합쳤습니다`); onDone(); } } },
        ], `고른 순서대로 노트 ${n}개 합치기`), n < 2)}
        {btn(<FolderInput size={20} color={t.ink2} />, '이동', () => void sheet(
          all('notebook').sort((a, b) => a.name.localeCompare(b.name, 'ko')).map((nb) => ({
            label: nb.stack ? `${nb.name}  (${nb.stack})` : nb.name,
            onPress: () => { if (safe(() => { for (const g of picked) moveNote(g, nb.guid); return true; })) { toast(`노트 ${n}개를 '${nb.name}'(으)로 옮겼습니다`); onDone(); } },
          })), `노트 ${n}개 옮기기`))}
        {btn(<TagIcon size={20} color={t.ink2} />, '태그', async () => {
          const name = await prompt({ title: `노트 ${n}개에 태그 추가`, placeholder: '태그 이름 (없으면 새로 만듦)', ok: '추가' });
          if (name?.trim() && safe(() => { for (const g of picked) addTagToNote(g, name); return true; })) toast(`노트 ${n}개에 '${name.trim()}' 태그를 붙였습니다`);
        })}
        {btn(<Star size={20} color={t.ink2} />, allShortcut ? '바로가기 빼기' : '바로가기', () => {
          safe(() => { for (const g of picked) { const has = getShortcuts().some((s) => s.kind === 'note' && s.id === g); if (allShortcut ? has : !has) toggleShortcut({ kind: 'note', id: g }); } });
          onDone();
        })}
        {btn(<Trash2 size={20} color={t.danger} />, '휴지통', async () => {
          if (!(await confirm({ title: `노트 ${n}개를 휴지통으로 옮길까요?`, message: '휴지통에서 다시 되살릴 수 있습니다.', ok: '휴지통으로', danger: true }))) return;
          const ids = [...picked];
          safe(() => { for (const g of ids) trashNote(g); });
          onDone();
          toast(`노트 ${ids.length}개를 휴지통으로 옮겼습니다`);
        })}
      </View>
    </View>
  );
}

const st = StyleSheet.create({
  bar: { position: 'absolute', left: 0, right: 0, bottom: 0, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 8, paddingHorizontal: 12, gap: 6 },
  head: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 4 },
  row: { flexDirection: 'row', justifyContent: 'space-around' },
  btn: { alignItems: 'center', gap: 3, minWidth: 56, paddingVertical: 4 },
});
