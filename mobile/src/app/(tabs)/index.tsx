/**
 * 홈 탭 (실물 Evernote 휴대폰 앱 '만들기 홈', 드라이브 기록 14·112·284 픽셀 측정):
 * 머리(프로필) / 가운데 큰 제목 '내 노트' + 오늘 날짜 / 검색칸(높이 47) / 큰 타일 2개(새 노트 코랄·새 작업 보라, 124pt)
 * / 작은 회색 타일 가로 줄(90×100) / 스크래치 패드(연노랑 메모지, 웹과 같은 pref 'scratch').
 * 검색칸 바로 아래 '최근 노트'는 쓰는 사람 요청으로 넣었다(실물 아이폰 캡처 263에는 없음). 작업·바로가기는 '내 위젯' 화면에 있다.
 */
import { useMemo, type ReactNode } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { BookPlus, CalendarPlus, LayoutTemplate, Paperclip, Plus, ScanLine, Search, Sun } from 'lucide-react-native';
import { listDiaries } from '../../lib/diary';
import { openDailyNote, useVersion } from '../../lib/store';
import { RecentNotes } from '../../ui/NoteCards';
import { Memories } from '../../ui/Memories';
import { useTheme } from '../../lib/theme';
import { newNote, openNote, startScan } from '../../ui/kit';
import { Scratch } from '../../ui/Scratch';
import { newEventScreen, newTaskScreen } from '../../ui/planner';
import { safe, toast } from '../../ui/dialogs';
import { newNotebookFlow } from '../../ui/menus';
import { TabHeader } from '../../ui/TopBar';
import { useHideOnScroll } from '../../ui/nav';

export default function HomeTab() {
  const t = useTheme();
  const hide = useHideOnScroll();
  const v = useVersion();
  const diaries = useMemo(() => listDiaries(), [v]); // 오늘의 추억이 있는 날만 보인다
  const daily = () => {
    const r = safe(() => openDailyNote());
    if (!r) return;
    if (r.created) toast('오늘 노트를 만들었습니다.');
    openNote(r.note.guid);
  };
  const today = new Date().toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader />
      <ScrollView contentContainerStyle={{ paddingBottom: 150 }} keyboardShouldPersistTaps="handled" {...hide}>
        <Text style={[st.title, { color: t.ink }]}>내 노트</Text>
        <Text style={[st.date, { color: t.ink2 }]}>{today}</Text>

        <Pressable onPress={() => router.push('/search')} accessibilityRole="search" accessibilityLabel="검색"
          style={({ pressed }) => [st.search, { borderColor: t.line, backgroundColor: pressed ? t.surface : t.editor }]}>
          <Text style={[st.searchText, { color: t.ink3 }]} numberOfLines={1}>노트, 작업 또는 문서를 찾아보세요</Text>
          <Search size={21} color={t.ink2} />
        </Pressable>

        <RecentNotes style={{ marginTop: 24 }} />

        <Memories list={diaries} style={{ marginTop: 22 }} />

        {/* 큰 타일: 새 노트 · 새 작업 */}
        <View style={st.bigRow}>
          <BigTile label="새 노트" color={t.primary} onPress={() => newNote()} art={<PaperArt />} />
          <BigTile label="새 작업" color={t.task} onPress={() => newTaskScreen()} art={<TaskArt color={t.task} />} />
        </View>

        {/* 작은 회색 타일 (가로로 밀기) */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.tiles}>
          <Tile label="이벤트" icon={<CalendarPlus size={22} color={t.ink} />} onPress={() => newEventScreen()} />
          <Tile label="노트북" icon={<BookPlus size={22} color={t.ink} />} onPress={newNotebookFlow} />
          <Tile label="문서 스캔" icon={<ScanLine size={22} color={t.ink} />} onPress={() => void startScan()} />
          <Tile label="오늘 노트" icon={<Sun size={22} color={t.ink} />} onPress={daily} />
          <Tile label="템플릿" icon={<LayoutTemplate size={22} color={t.ink} />} onPress={() => router.push('/templates')} />
          <Tile label="첨부 파일" icon={<Paperclip size={22} color={t.ink} />} onPress={() => router.push('/files')} />
        </ScrollView>

        <Scratch style={{ marginTop: 30 }} />
      </ScrollView>
    </View>
  );
}

function BigTile({ label, color, art, onPress }: { label: string; color: string; art: ReactNode; onPress(): void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [st.big, { backgroundColor: color, opacity: pressed ? 0.88 : 1 }]}>
      <View style={st.bigHead}>
        <Plus size={20} color="#fff" strokeWidth={2.4} />
        <Text style={st.bigText}>{label}</Text>
      </View>
      {art}
    </Pressable>
  );
}

/** 새 노트 타일 오른쪽 아래 비스듬한 종이 (자체 그림) */
function PaperArt() {
  return (
    <View style={[st.paper, { transform: [{ rotate: '-14deg' }] }]}>
      <View style={[st.paperLine, { width: '62%' }]} />
      <View style={[st.paperLine, { width: '78%' }]} />
      <View style={[st.paperLine, { width: '50%' }]} />
    </View>
  );
}

/** 새 작업 타일 오른쪽 아래 작업 카드 두 장 (자체 그림) */
function TaskArt({ color }: { color: string }) {
  return (
    <>
      <View style={[st.taskCard, { bottom: 30, right: -14, transform: [{ rotate: '-8deg' }] }]}>
        <View style={[st.taskDot, { backgroundColor: color }]} />
        <View style={[st.taskLine, { backgroundColor: color }]} />
      </View>
      <View style={[st.taskCard, { bottom: -16, right: -6, transform: [{ rotate: '-8deg' }] }]}>
        <View style={[st.taskDot, { borderWidth: 2, borderColor: color, backgroundColor: 'transparent' }]} />
        <View style={[st.taskLine, { backgroundColor: color, opacity: 0.4 }]} />
      </View>
    </>
  );
}

function Tile({ label, icon, onPress }: { label: string; icon: ReactNode; onPress(): void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [st.tile, { backgroundColor: pressed ? t.line : t.tile }]}>
      {icon}
      <Text style={[st.tileText, { color: t.ink }]} numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const st = StyleSheet.create({
  title: { fontSize: 24, fontWeight: '700', textAlign: 'center', marginTop: 6 },
  date: { fontSize: 13, textAlign: 'center', marginTop: 6 },
  search: { marginHorizontal: 16, marginTop: 22, height: 47, borderRadius: 8, borderWidth: 1, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, gap: 8 },
  searchText: { flex: 1, fontSize: 15 },
  bigRow: { flexDirection: 'row', gap: 17, paddingHorizontal: 16, marginTop: 24 },
  big: { flex: 1, height: 124, borderRadius: 8, overflow: 'hidden' },
  bigHead: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: 12 },
  bigText: { color: '#fff', fontSize: 16, fontWeight: '600' },
  paper: { position: 'absolute', right: -12, bottom: -22, width: 104, height: 92, borderRadius: 6, backgroundColor: '#f1f1f1', paddingTop: 18, paddingLeft: 16, gap: 9 },
  paperLine: { height: 6, borderRadius: 3, backgroundColor: '#c4c4c4' },
  taskCard: { position: 'absolute', width: 110, height: 40, borderRadius: 7, backgroundColor: '#f6f0fd', flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 10 },
  taskDot: { width: 14, height: 14, borderRadius: 7 },
  taskLine: { height: 5, width: 56, borderRadius: 3, opacity: 0.6 },
  tiles: { gap: 12, paddingHorizontal: 16, marginTop: 16 },
  tile: { width: 90, height: 100, borderRadius: 8, alignItems: 'center', justifyContent: 'center', gap: 12 },
  tileText: { fontSize: 12 },
});

