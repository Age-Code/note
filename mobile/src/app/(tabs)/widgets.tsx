/**
 * 내 위젯 (실물 Evernote 휴대폰, 드라이브 기록 95~97·264~266): 홈 아래에 있던 위젯 모음 화면.
 * 노트 위젯(최근·바로가기 탭 + 가로 카드 + '새 노트' 카드) / 스크래치 패드 / 내 작업 / 바로가기.
 * 위젯 사이는 회색 띠로 나눈다.
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ChevronRight, Plus } from 'lucide-react-native';
import type { Note } from '@core/types';
import { compareTasks } from '@core/tasks';
import { activeNotes, all, get, getShortcuts, useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { relDate } from '../../lib/format';
import { newNote, openNote, thumbOf } from '../../ui/kit';
import { Scratch } from '../../ui/Scratch';
import { TaskRow } from '../../ui/planner';
import { TabHeader } from '../../ui/TopBar';
import { openSection, useHideOnScroll } from '../../ui/nav';
import { ShortcutIcon, shortcutInfo } from '../../ui/shortcuts';

type NoteTab = 'recent' | 'pinned';

export default function WidgetsTab() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const [tab, setTab] = useState<NoteTab>('recent');
  const notes = useMemo(() => {
    const list = activeNotes();
    const pinned = tab === 'pinned' ? list.filter((n) => n.attributes?.pinned) : list;
    return pinned.sort((a, b) => b.updated - a.updated).slice(0, 10);
  }, [v, tab]);
  const tasks = useMemo(() => all('task').filter((x) => !x.completed && (!x.noteGuid || get('note', x.noteGuid)?.active !== false)).sort(compareTasks).slice(0, 5), [v]);
  const shortcuts = useMemo(() => getShortcuts().map((sc) => ({ sc, info: shortcutInfo(sc) })).filter((x) => x.info).slice(0, 6), [v]);

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader />
      <ScrollView contentContainerStyle={{ paddingBottom: 150 }} {...hide}>
        <Text style={[st.big, { color: t.ink }]}>내 위젯</Text>

        <Widget title="노트" onTitle={() => openSection('notes')}>
          <View style={st.tabs}>
            {(['recent', 'pinned'] as NoteTab[]).map((k) => (
              <Pressable key={k} onPress={() => setTab(k)} accessibilityRole="tab" accessibilityState={{ selected: tab === k }}
                style={[st.tab, tab === k && { borderBottomColor: t.ink }]}>
                <Text style={{ color: tab === k ? t.ink : t.ink2, fontWeight: tab === k ? '700' : '500', fontSize: 14 }}>{k === 'recent' ? '최근' : '고정됨'}</Text>
              </Pressable>
            ))}
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}>
            <Pressable onPress={() => newNote()} accessibilityRole="button" accessibilityLabel="새 노트"
              style={[st.card, st.newCard, { borderColor: t.line }]}>
              <View style={[st.plus, { backgroundColor: t.primary }]}><Plus size={22} color="#fff" /></View>
              <Text style={{ color: t.ink, fontWeight: '600', marginTop: 10 }}>새 노트</Text>
            </Pressable>
            {notes.map((n) => <NoteCard key={n.guid} note={n} />)}
          </ScrollView>
          {!notes.length ? <Text style={[st.hint, { color: t.ink3 }]}>{tab === 'pinned' ? '노트북에 고정한 노트가 여기에 보여요.' : '최근 노트가 여기에 보여요.'}</Text> : null}
        </Widget>

        <Band />
        <Scratch style={{ marginTop: 18 }} />

        <Band />
        <Widget title="내 작업" onTitle={() => openSection('tasks')}>
          {tasks.length ? tasks.map((x) => <TaskRow key={x.guid} task={x} />) : <Text style={[st.hint, { color: t.ink3 }]}>할 작업이 없어요.</Text>}
        </Widget>

        <Band />
        <Widget title="바로가기" onTitle={() => openSection('shortcuts')}>
          {shortcuts.length ? shortcuts.map(({ sc, info }) => (
            <Pressable key={`${sc.kind}:${sc.id}`} onPress={info!.open} style={({ pressed }) => [st.scRow, pressed && { backgroundColor: t.surface }]}>
              <ShortcutIcon kind={info!.kind} color={t.ink2} />
              <Text style={{ flex: 1, color: t.ink, fontSize: 15 }} numberOfLines={1}>{info!.label}</Text>
              {info!.count != null ? <Text style={{ color: t.ink3 }}>{info!.count}</Text> : null}
            </Pressable>
          )) : <Text style={[st.hint, { color: t.ink3 }]}>노트·노트북·태그의 ··· 메뉴에서 바로가기를 추가하세요.</Text>}
        </Widget>
      </ScrollView>
    </View>
  );
}

function Widget({ title, onTitle, children }: { title: string; onTitle(): void; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={{ paddingTop: 18, paddingBottom: 8 }}>
      <Pressable onPress={onTitle} accessibilityRole="link" style={st.wHead}>
        <Text style={{ color: t.ink, fontSize: 17, fontWeight: '700' }}>{title}</Text>
        <ChevronRight size={18} color={t.ink} />
      </Pressable>
      {children}
    </View>
  );
}

function Band() {
  const t = useTheme();
  return <View style={{ height: 8, backgroundColor: t.tile, marginTop: 14 }} />;
}

function NoteCard({ note }: { note: Note }) {
  const t = useTheme();
  const thumb = thumbOf(note);
  const text = note.contentText.replace(/\s+/g, ' ').trim();
  return (
    <Pressable onPress={() => openNote(note.guid)} accessibilityRole="button" accessibilityLabel={note.title || '제목 없음'}
      style={[st.card, { backgroundColor: t.editor, borderColor: t.line }]}>
      <Text style={{ color: t.ink, fontWeight: '700', fontSize: 15 }} numberOfLines={2}>{note.title || '제목 없음'}</Text>
      {thumb ? <Image source={{ uri: thumb }} style={st.thumb} /> : <Text style={{ color: t.ink2, fontSize: 13, marginTop: 6, flex: 1 }} numberOfLines={4}>{text}</Text>}
      <Text style={{ color: t.ink3, fontSize: 12, marginTop: 6 }}>{relDate(note.updated)}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  big: { fontSize: 28, fontWeight: '700', paddingHorizontal: 16, marginTop: 6 },
  wHead: { flexDirection: 'row', alignItems: 'center', gap: 2, paddingHorizontal: 16, marginBottom: 10, alignSelf: 'flex-start' },
  tabs: { flexDirection: 'row', gap: 18, paddingHorizontal: 16, marginBottom: 12 },
  tab: { paddingBottom: 6, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  card: { width: 140, height: 170, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, padding: 12 },
  newCard: { alignItems: 'center', justifyContent: 'center', borderStyle: 'dashed', borderWidth: 1 },
  plus: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  thumb: { flex: 1, borderRadius: 6, marginTop: 6 },
  hint: { paddingHorizontal: 16, paddingVertical: 10, fontSize: 14 },
  scRow: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, height: 48 },
});
