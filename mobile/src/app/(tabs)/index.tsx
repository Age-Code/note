/**
 * 홈 탭: 휴대폰 첫 화면. 웹 홈(src/ui/home/HomePane.tsx)과 실제 Evernote 휴대폰 앱의 홈 구성에 맞춤.
 * 위: 계정 동그라미 · 검색 막대 · 동기화 / 인사말 / 새 노트·새 작업 / 빠른 버튼(오늘 노트·스캔·템플릿·일정)
 * / 스크래치 패드(웹과 같은 pref 'scratch'로 동기화) / 최근 노트(가로로 넘기는 카드) / 할 작업 / 바로가기
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Book, CalendarPlus, CheckCircle2, ChevronRight, FilePlus2, FileText, LayoutTemplate, ScanLine, Search, Sun, Tag as TagIcon } from 'lucide-react-native';
import { greeting, scratchToDoc } from '@core/home';
import { compareTasks } from '@core/tasks';
import { getSession } from '../../lib/server';
import { activeNotes, all, createNote, get, getPref, getShortcuts, openDailyNote, setPref, useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { relDate } from '../../lib/format';
import { newNote, openNote, startScan } from '../../ui/kit';
import { SyncBadge } from '../../ui/SyncBadge';
import { newEventScreen, newTaskScreen, TaskRow } from '../../ui/planner';
import { safe, toast } from '../../ui/dialogs';

export default function HomeTab() {
  const v = useVersion();
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const session = getSession();
  const recent = useMemo(() => activeNotes().sort((a, b) => b.updated - a.updated).slice(0, 10), [v]);
  const tasks = useMemo(
    () => all('task').filter((x) => !x.completed && (!x.noteGuid || get('note', x.noteGuid)?.active !== false)).sort(compareTasks).slice(0, 4),
    [v],
  );
  const shortcuts = useMemo(() => getShortcuts(), [v]);
  const daily = () => {
    const r = safe(() => openDailyNote());
    if (!r) return;
    if (r.created) toast('오늘 노트를 만들었습니다.');
    openNote(r.note.guid);
  };
  const initial = (session?.user.email ?? '나').slice(0, 1).toUpperCase();

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      {/* 위 막대: 계정(더보기) · 검색 · 동기화 */}
      <View style={[st.top, { paddingTop: insets.top + 8 }]}>
        <Pressable onPress={() => router.navigate('/more')} accessibilityRole="button" accessibilityLabel="계정·설정" hitSlop={6}
          style={[st.avatar, { backgroundColor: t.accent }]}>
          <Text style={st.avatarText}>{initial}</Text>
        </Pressable>
        <Pressable onPress={() => router.push('/search')} accessibilityRole="search" accessibilityLabel="검색"
          style={({ pressed }) => [st.searchBox, { backgroundColor: pressed ? t.line : t.surface }]}>
          <Search size={17} color={t.ink3} />
          <Text style={[st.searchText, { color: t.ink3 }]}>검색</Text>
        </Pressable>
        <SyncBadge />
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 32 }} keyboardShouldPersistTaps="handled">
        <Text style={[st.greet, { color: t.ink }]}>{greeting()}</Text>
        <Text style={[st.date, { color: t.ink3 }]}>{new Date().toLocaleDateString('ko-KR', { month: 'long', day: 'numeric', weekday: 'long' })}</Text>

        {/* 새 노트 · 새 작업 */}
        <View style={st.createRow}>
          <BigButton label="새 노트" color={t.primary} icon={<FilePlus2 size={22} color="#fff" />} onPress={() => newNote()} />
          <BigButton label="새 작업" color={t.task} icon={<CheckCircle2 size={22} color="#fff" />} onPress={() => newTaskScreen()} />
        </View>
        <View style={st.quickRow}>
          <Quick label="오늘 노트" icon={<Sun size={20} color={t.ink} />} onPress={daily} />
          <Quick label="문서 스캔" icon={<ScanLine size={20} color={t.ink} />} onPress={() => void startScan()} />
          <Quick label="템플릿" icon={<LayoutTemplate size={20} color={t.ink} />} onPress={() => router.push('/templates')} />
          <Quick label="새 일정" icon={<CalendarPlus size={20} color={t.ink} />} onPress={() => newEventScreen()} />
        </View>

        <Card title="스크래치 패드">
          <Scratch />
        </Card>

        <Card title="최근 노트" onMore={() => router.navigate('/notes')}>
          {recent.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingHorizontal: 12, paddingBottom: 12 }}>
              {recent.map((n) => {
                const snippet = n.contentText.replace(/\s+/g, ' ').trim();
                return (
                  <Pressable key={n.guid} onPress={() => openNote(n.guid)} accessibilityRole="button"
                    style={({ pressed }) => [st.noteCard, { backgroundColor: pressed ? t.line : t.surface }]}>
                    <Text style={[st.noteTitle, koWrap, { color: t.ink }]} numberOfLines={2} lineBreakStrategyIOS="hangul-word">{n.title || '제목 없음'}</Text>
                    <Text style={[st.noteSnippet, koWrap, { color: t.ink2 }]} numberOfLines={3} lineBreakStrategyIOS="hangul-word">{snippet}</Text>
                    <View style={{ flex: 1 }} />
                    <Text style={[st.noteDate, { color: t.ink3 }]}>{relDate(n.updated)}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
          ) : (
            <Pressable onPress={() => newNote()} style={st.emptyLine}><Text style={{ color: t.ink3, fontSize: 14 }}>아직 노트가 없습니다. 새 노트를 써 보세요.</Text></Pressable>
          )}
        </Card>

        <Card title="할 작업" onMore={() => router.navigate('/tasks')}>
          {tasks.length ? (
            <View style={{ paddingBottom: 6 }}>{tasks.map((x) => <TaskRow key={x.guid} task={x} />)}</View>
          ) : (
            <Pressable onPress={() => newTaskScreen()} style={st.emptyLine}><Text style={{ color: t.ink3, fontSize: 14 }}>할 작업이 없습니다. + 새 작업</Text></Pressable>
          )}
        </Card>

        {shortcuts.length ? (
          <Card title="바로가기">
            <View style={{ paddingBottom: 6 }}>
              {shortcuts.map((sc) => {
                const row = (label: string, icon: ReactNode, go: () => void) => (
                  <Pressable key={sc.id} onPress={go} style={({ pressed }) => [st.scRow, pressed && { backgroundColor: t.line }]}>
                    {icon}<Text style={[st.scText, { color: t.ink }]} numberOfLines={1}>{label}</Text>
                  </Pressable>
                );
                if (sc.kind === 'note') { const n = get('note', sc.id); return n?.active ? row(n.title || '제목 없음', <FileText size={17} color={t.primary} />, () => openNote(n.guid)) : null; }
                if (sc.kind === 'notebook') { const nb = get('notebook', sc.id); return nb ? row(nb.name, <Book size={17} color={t.primary} />, () => router.push({ pathname: '/notebook/[guid]', params: { guid: nb.guid } })) : null; }
                if (sc.kind === 'tag') { const tag = get('tag', sc.id); return tag ? row(tag.name, <TagIcon size={17} color={t.primary} />, () => router.push({ pathname: '/tag/[guid]', params: { guid: tag.guid } })) : null; }
                if (sc.kind === 'search') { const s = get('search', sc.id); return s ? row(s.name, <Search size={17} color={t.primary} />, () => router.push({ pathname: '/search', params: { q: s.query } })) : null; }
                return null;
              })}
            </View>
          </Card>
        ) : null}
      </ScrollView>
    </View>
  );
}

function BigButton({ label, color, icon, onPress }: { label: string; color: string; icon: ReactNode; onPress(): void }) {
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={({ pressed }) => [st.big, { backgroundColor: color, opacity: pressed ? 0.85 : 1 }]}>
      {icon}
      <Text style={st.bigText}>{label}</Text>
    </Pressable>
  );
}

function Quick({ label, icon, onPress }: { label: string; icon: ReactNode; onPress(): void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={st.quick}>
      {({ pressed }) => (
        <>
          <View style={[st.quickCircle, { backgroundColor: pressed ? t.line : t.surface }]}>{icon}</View>
          <Text style={[st.quickText, { color: t.ink2 }]} numberOfLines={1}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

function Card({ title, onMore, children }: { title: string; onMore?(): void; children: ReactNode }) {
  const t = useTheme();
  return (
    <View style={[st.card, { backgroundColor: t.app, borderColor: t.line }]}>
      <Pressable onPress={onMore} disabled={!onMore} style={st.cardHead} accessibilityRole={onMore ? 'button' : undefined}>
        <Text style={[st.cardTitle, { color: t.ink }]}>{title}</Text>
        {onMore ? <ChevronRight size={18} color={t.ink3} /> : null}
      </Pressable>
      {children}
    </View>
  );
}

/** 스크래치 패드: 웹 홈과 같은 공용 설정(pref 'scratch')에 0.6초 뒤 저장. 첫 줄이 노트 제목 */
function Scratch() {
  const v = useVersion();
  const t = useTheme();
  const stored = useMemo(() => getPref<{ text?: string }>('scratch')?.text ?? '', [v]);
  const [text, setText] = useState(stored);
  const editing = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => { if (!editing.current) setText(stored); }, [stored]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const saveNow = (value: string) => { clearTimeout(timer.current); editing.current = false; safe(() => setPref('scratch', { text: value })); };
  const change = (value: string) => {
    setText(value);
    editing.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => saveNow(value), 600);
  };
  const toNote = () => {
    const body = text.trim();
    if (!body) return;
    const [first, ...rest] = body.split('\n');
    const n = safe(() => createNote(undefined, { title: first.slice(0, 120), content: scratchToDoc(rest.join('\n').trim()) }));
    if (!n) return;
    saveNow('');
    setText('');
    toast('스크래치 패드를 노트로 만들었습니다.');
    openNote(n.guid);
  };
  return (
    <View style={{ paddingHorizontal: 12, paddingBottom: 12, gap: 8 }}>
      <TextInput
        value={text}
        onChangeText={change}
        onBlur={() => { if (editing.current) saveNow(text); }}
        multiline
        placeholder="떠오르는 것을 바로 적어 두세요. 첫 줄은 노트 제목이 됩니다."
        placeholderTextColor={t.ink3}
        accessibilityLabel="스크래치 패드 내용"
        style={[st.scratch, { color: t.ink, backgroundColor: t.editor }]}
      />
      {text.trim() ? (
        <Pressable onPress={toNote} accessibilityRole="button" style={({ pressed }) => [st.toNote, { borderColor: t.line, opacity: pressed ? 0.7 : 1 }]}>
          <Text style={{ color: t.ink, fontSize: 13, fontWeight: '600' }}>노트로 만들기</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  top: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingBottom: 8 },
  avatar: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  avatarText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  searchBox: { flex: 1, height: 40, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 14 },
  searchText: { fontSize: 15 },
  greet: { fontSize: 26, fontWeight: '700', paddingHorizontal: 18, marginTop: 10 },
  date: { fontSize: 13, paddingHorizontal: 18, marginTop: 2 },
  createRow: { flexDirection: 'row', gap: 10, paddingHorizontal: 14, marginTop: 18 },
  big: { flex: 1, height: 56, borderRadius: 14, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 },
  bigText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  quickRow: { flexDirection: 'row', justifyContent: 'space-around', paddingHorizontal: 8, marginTop: 16, marginBottom: 6 },
  quick: { alignItems: 'center', width: 76, gap: 6 },
  quickCircle: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  quickText: { fontSize: 12 },
  card: { marginHorizontal: 12, marginTop: 14, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden' },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 14, paddingTop: 12, paddingBottom: 10 },
  cardTitle: { fontSize: 15, fontWeight: '700' },
  noteCard: { width: 150, height: 150, borderRadius: 12, padding: 12 },
  noteTitle: { fontSize: 14, fontWeight: '700', lineHeight: 19 },
  noteSnippet: { fontSize: 12, lineHeight: 17, marginTop: 4 },
  noteDate: { fontSize: 11, marginTop: 4 },
  emptyLine: { paddingHorizontal: 14, paddingBottom: 14 },
  scRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  scText: { fontSize: 15, flex: 1 },
  scratch: { minHeight: 84, borderRadius: 10, padding: 12, fontSize: 14, lineHeight: 20, textAlignVertical: 'top' },
  toNote: { alignSelf: 'flex-end', borderWidth: 1, borderRadius: 16, paddingHorizontal: 12, paddingVertical: 6 },
});

/** 한글을 낱말 중간에서 끊지 않기(웹 미리보기용; iOS는 lineBreakStrategyIOS, 안드로이드는 지원 없음) */
const koWrap = (Platform.OS === 'web' ? { wordBreak: 'keep-all', overflowWrap: 'anywhere' } : {}) as object;
