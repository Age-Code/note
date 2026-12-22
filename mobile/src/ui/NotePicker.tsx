/**
 * 노트 하나 고르기 (실물 보충 기록 318 '고정된 노트 위젯 → 노트 선택'):
 * 취소 · 선택(고르기 전엔 흐림), 큰 제목 '노트 선택', 강조 테두리 검색칸, 노트북별로 접히는 목록.
 */
import { noteTitle } from '@core/diary';
import { useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Book, Check, ChevronDown, ChevronRight, FileText } from 'lucide-react-native';
import { activeNotes, all } from '../lib/store';
import { useTheme } from '../lib/theme';
import { ModalHeader } from './TopBar';

export function NotePicker({ visible, onClose, onPick }: { visible: boolean; onClose(): void; onPick(guid: string): void }) {
  const t = useTheme();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState<string | null>(null);
  const [open, setOpen] = useState<string[]>([]);
  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    const notes = activeNotes().filter((n) => !s || `${n.title}\n${n.contentText}`.toLowerCase().includes(s)).sort((a, b) => b.updated - a.updated);
    return all('notebook')
      .sort((a, b) => a.name.localeCompare(b.name, 'ko'))
      .map((nb) => ({ nb, notes: notes.filter((n) => n.notebookGuid === nb.guid) }))
      .filter((g) => g.notes.length);
  }, [visible, q]);
  const close = () => { setQ(''); setSel(null); setOpen([]); onClose(); };
  return (
    <Modal visible={visible} animationType="slide" onRequestClose={close} presentationStyle="fullScreen">
      <View style={{ flex: 1, backgroundColor: t.panel }}>
        <ModalHeader title="" left="취소" onLeft={close} right="선택" rightDisabled={!sel} onRight={() => { if (sel) { onPick(sel); close(); } }} />
        <Text style={[st.big, { color: t.ink }]}>노트 선택</Text>
        <View style={[st.search, { borderColor: t.accent, backgroundColor: t.editor }]}>
          <TextInput value={q} onChangeText={setQ} placeholder="노트를 찾아보세요..." placeholderTextColor={t.ink3} accessibilityLabel="노트 찾기"
            style={{ flex: 1, color: t.ink, fontSize: 16, paddingVertical: 0 }} />
        </View>
        <ScrollView contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
          {groups.map(({ nb, notes }) => {
            const expanded = q.trim() !== '' || open.includes(nb.guid);
            return (
              <View key={nb.guid}>
                <Pressable onPress={() => setOpen(expanded ? open.filter((x) => x !== nb.guid) : [...open, nb.guid])} accessibilityRole="button" accessibilityState={{ expanded }}
                  style={st.nb}>
                  <Book size={20} color={t.ink} />
                  <Text style={{ flex: 1, color: t.ink, fontSize: 17 }} numberOfLines={1}>{nb.name}</Text>
                  {expanded ? <ChevronDown size={20} color={t.ink2} /> : <ChevronRight size={20} color={t.ink2} />}
                </Pressable>
                {expanded ? notes.map((n) => (
                  <Pressable key={n.guid} onPress={() => setSel(n.guid)} accessibilityRole="radio" accessibilityState={{ selected: sel === n.guid }}
                    style={[st.note, sel === n.guid && { backgroundColor: t.pill }]}>
                    <FileText size={18} color={sel === n.guid ? t.accent : t.ink2} />
                    <Text style={{ flex: 1, color: sel === n.guid ? t.accent : t.ink, fontSize: 15 }} numberOfLines={1}>{noteTitle(n)}</Text>
                    {sel === n.guid ? <Check size={18} color={t.accent} /> : null}
                  </Pressable>
                )) : null}
              </View>
            );
          })}
          {!groups.length ? <Text style={{ color: t.ink3, textAlign: 'center', marginTop: 30 }}>찾는 노트가 없어요.</Text> : null}
        </ScrollView>
      </View>
    </Modal>
  );
}

const st = StyleSheet.create({
  big: { fontSize: 28, fontWeight: '700', paddingHorizontal: 16, marginTop: 8 },
  search: { marginHorizontal: 16, marginTop: 14, marginBottom: 8, height: 44, borderRadius: 8, borderWidth: 2, paddingHorizontal: 12, justifyContent: 'center' },
  nb: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: 52 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 48, paddingRight: 16, height: 46 },
});
