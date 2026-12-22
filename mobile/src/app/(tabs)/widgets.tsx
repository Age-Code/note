/**
 * 내 위젯 (실물 Evernote 휴대폰, 드라이브 보충 기록 316·323~331):
 * 머리 = 프로필 / 오른쪽 '위젯 사용자 지정'. 위젯마다 따로 된 판(제목 › + ···), 판 사이는 띠(다크는 검정).
 * 위젯 종류·순서는 사용자 지정 화면(/widgets-edit)에서 고른다. 기본 = 노트 · 스크래치 패드 · 최근 캡처한 항목.
 * 맨 아래 '위젯 사용자 지정' 링크.
 */
import { noteTitle } from '@core/diary';
import { useMemo, useState, type ReactNode } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { ArrowLeft, ArrowRight, Book, ChevronRight, FilePlus2, Filter, LayoutGrid, MoreHorizontal, Pin, Plus, SquarePen, Star, Tag as TagIcon } from 'lucide-react-native';
import type { Note } from '@core/types';
import { EMPTY_FILTER } from '@core/noteFilter';
import { addDays, compareTasks, occurrences, startOfDay, timeLabel } from '@core/tasks';
import { activeNotes, all, get, getShortcuts, useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { relDate } from '../../lib/format';
import { IconBtn, newNote, openNote, tagChipColor, thumbOf } from '../../ui/kit';
import { Scratch } from '../../ui/Scratch';
import { newTaskScreen, openEvent, TaskRow } from '../../ui/planner';
import { TabHeader } from '../../ui/TopBar';
import { openSection, useHideOnScroll } from '../../ui/nav';
import { ShortcutIcon, shortcutInfo } from '../../ui/shortcuts';
import { newNotebookFlow, newTagFlow } from '../../ui/menus';
import { NotePicker } from '../../ui/NotePicker';
import { filterNotes, NoteFilterModal } from '../../ui/NotesView';
import { prompt, sheet } from '../../ui/dialogs';
import { getWidgets, removeWidget, updateWidget, WIDGET_LABEL, type Widget } from '../../ui/widgets';

const customize = () => router.push('/widgets-edit');

export default function WidgetsTab() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const widgets = useMemo(() => getWidgets(), [v]);
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader right={<IconBtn label="위젯 사용자 지정" onPress={customize}><SquarePen size={21} color={t.ink} /></IconBtn>} />
      <ScrollView style={{ backgroundColor: t.band }} contentContainerStyle={{ paddingBottom: 150, gap: 8 }} {...hide}>
        {widgets.map((w) => <WidgetBlock key={w.id} w={w} />)}
        <View style={[st.footer, { backgroundColor: t.panel }]}>
          <LayoutGrid size={34} color={t.ink3} />
          <Pressable onPress={customize} accessibilityRole="link" hitSlop={8}>
            <Text style={{ color: t.accent, fontSize: 16, fontWeight: '600', marginTop: 10 }}>위젯 사용자 지정</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

function WidgetBlock({ w }: { w: Widget }) {
  const t = useTheme();
  const [picking, setPicking] = useState(false);
  const [filtering, setFiltering] = useState(false);
  const title = w.type === 'filtered' && w.name ? w.name : WIDGET_LABEL[w.type];
  const go: Partial<Record<Widget['type'], () => void>> = {
    notes: () => openSection('notes'),
    tasks: () => openSection('tasks'),
    notebooks: () => openSection('notebooks'),
    shortcuts: () => openSection('shortcuts'),
    calendar: () => openSection('calendar'),
    tags: () => openSection('tags'),
  };
  const menu = () => void sheet([
    ...(w.type === 'pinned' ? [{ label: w.note ? '다른 노트 고정' : '고정할 노트 선택', icon: <Pin size={19} color={t.ink} />, onPress: () => setPicking(true) }] : []),
    ...(w.type === 'filtered' ? [
      { label: '필터 설정', icon: <Filter size={19} color={t.ink} />, onPress: () => setFiltering(true) },
      { label: '위젯 이름', icon: <SquarePen size={19} color={t.ink} />, onPress: async () => { const name = await prompt({ title: '위젯 이름', value: w.name ?? '', placeholder: '위젯 이름을 입력하세요 (선택 사항)', ok: '저장' }); if (name != null) updateWidget(w.id, { name: name.trim() || undefined }); } },
    ] : []),
    { label: '위젯 사용자 지정', icon: <LayoutGrid size={19} color={t.ink} />, onPress: customize },
    { label: '위젯 제거', danger: true, onPress: () => removeWidget(w.id) },
  ], title);

  if (w.type === 'scratch') return <View style={{ backgroundColor: t.panel, paddingBottom: 16 }}><Scratch style={{ marginTop: 16 }} /></View>;
  return (
    <View style={{ backgroundColor: t.panel, paddingTop: 16, paddingBottom: 16 }}>
      <View style={st.head}>
        <Pressable onPress={go[w.type]} disabled={!go[w.type]} accessibilityRole={go[w.type] ? 'link' : 'text'} style={st.headTitle}>
          <Text style={{ color: t.ink, fontSize: 17, fontWeight: '700' }}>{title}</Text>
          {go[w.type] ? <ChevronRight size={18} color={t.accent} /> : null}
        </Pressable>
        <IconBtn label={`${title} 위젯 메뉴`} onPress={menu}><MoreHorizontal size={20} color={t.ink} /></IconBtn>
      </View>
      {w.type === 'notes' ? <NotesWidget /> : null}
      {w.type === 'captures' ? <CapturesWidget /> : null}
      {w.type === 'pinned' ? <PinnedWidget w={w} onPick={() => setPicking(true)} /> : null}
      {w.type === 'tasks' ? <TasksWidget /> : null}
      {w.type === 'notebooks' ? <NotebooksWidget /> : null}
      {w.type === 'shortcuts' ? <ShortcutsWidget /> : null}
      {w.type === 'calendar' ? <CalendarWidget /> : null}
      {w.type === 'tags' ? <TagsWidget /> : null}
      {w.type === 'filtered' ? <FilteredWidget w={w} onSet={() => setFiltering(true)} /> : null}
      <NotePicker visible={picking} onClose={() => setPicking(false)} onPick={(guid) => updateWidget(w.id, { note: guid })} />
      <NoteFilterModal visible={filtering} value={w.filter ?? EMPTY_FILTER} onClose={() => setFiltering(false)} onApply={(f) => { updateWidget(w.id, { filter: f }); setFiltering(false); }} />
    </View>
  );
}

/** 탭 줄 (최근 · 추천 / 웹 클립 · 이미지 …): 고른 것은 강조색 + 밑줄 */
function Tabs<K extends string>({ items, value, onChange }: { items: [K, string][]; value: K; onChange: (k: K) => void }) {
  const t = useTheme();
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={st.tabs}>
      {items.map(([k, label]) => (
        <Pressable key={k} onPress={() => onChange(k)} accessibilityRole="tab" accessibilityState={{ selected: value === k }} style={[st.tab, value === k && { borderBottomColor: t.accent }]}>
          <Text style={{ color: value === k ? t.accent : t.ink2, fontWeight: value === k ? '700' : '500', fontSize: 15 }}>{label}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** 빈 위젯: 그림 + 회색 설명 + 강조 테두리 단추 */
function WEmpty({ icon, text, action, onAction }: { icon: ReactNode; text: string; action?: string; onAction?(): void }) {
  const t = useTheme();
  return (
    <View style={st.empty}>
      <View style={[st.blob, { backgroundColor: t.tile }]}>{icon}</View>
      <Text style={{ color: t.ink2, fontSize: 14, textAlign: 'center', lineHeight: 20, marginTop: 12 }}>{text}</Text>
      {action && onAction ? (
        <Pressable onPress={onAction} accessibilityRole="button" style={({ pressed }) => [st.outline, { borderColor: t.accent, opacity: pressed ? 0.7 : 1 }]}>
          <Text style={{ color: t.accent, fontSize: 14, fontWeight: '600' }}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

function Cards({ children }: { children: ReactNode }) {
  return <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}>{children}</ScrollView>;
}

function NoteCard({ note }: { note: Note }) {
  const t = useTheme();
  const thumb = thumbOf(note);
  const text = note.contentText.replace(/\s+/g, ' ').trim();
  return (
    <Pressable onPress={() => openNote(note.guid)} accessibilityRole="button" accessibilityLabel={noteTitle(note)}
      style={({ pressed }) => [st.card, { backgroundColor: pressed ? t.surface : t.tile }]}>
      <Text style={{ color: t.ink, fontWeight: '700', fontSize: 15 }} numberOfLines={2}>{noteTitle(note)}</Text>
      {thumb ? <Image source={{ uri: thumb }} style={st.thumb} /> : <Text style={{ color: t.ink2, fontSize: 13, marginTop: 6, flex: 1, lineHeight: 19 }} numberOfLines={5}>{text}</Text>}
      <Text style={{ color: t.ink3, fontSize: 12, marginTop: 6 }}>{relDate(note.updated)}</Text>
    </Pressable>
  );
}

/** '새 노트 만들기' 같은 만들기 카드 (가운데 동그라미 + 굵은 글) */
function MakeCard({ label, icon, onPress }: { label: string; icon: ReactNode; onPress(): void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [st.card, st.make, { backgroundColor: pressed ? t.surface : t.tile }]}>
      <View style={[st.plus, { backgroundColor: t.primary }]}>{icon}</View>
      <Text style={{ color: t.ink, fontWeight: '700', fontSize: 15, marginTop: 12, textAlign: 'center' }}>{label}</Text>
    </Pressable>
  );
}

function NotesWidget() {
  const v = useVersion();
  const [tab, setTab] = useState<'recent' | 'pinned'>('recent');
  const notes = useMemo(() => {
    const list = activeNotes();
    return (tab === 'pinned' ? list.filter((n) => n.attributes?.pinned) : list).sort((a, b) => b.updated - a.updated).slice(0, 10);
  }, [v, tab]);
  return (
    <>
      <Tabs items={[['recent', '최근'], ['pinned', '고정됨']]} value={tab} onChange={(k) => setTab(k)} />
      <Cards>
        {notes.map((n) => <NoteCard key={n.guid} note={n} />)}
        <MakeCard label="새 노트 만들기" icon={<FilePlus2 size={22} color="#fff" />} onPress={() => newNote()} />
      </Cards>
    </>
  );
}

type Cap = 'web' | 'image' | 'doc' | 'audio' | 'mail';
const CAPS: [Cap, string][] = [['web', '웹 클립'], ['image', '이미지'], ['doc', '문서'], ['audio', '오디오'], ['mail', '이메일']];
const CAP_EMPTY: Record<Cap, string> = {
  web: '웹에서 찾은 유용한 정보를 웹 클리퍼로 저장하세요.',
  image: '사진을 넣은 노트가 여기에 보여요.',
  doc: 'PDF·문서를 넣은 노트가 여기에 보여요.',
  audio: '녹음을 넣은 노트가 여기에 보여요.',
  mail: '메일로 넣은 노트가 여기에 보여요.',
};
const isCap = (n: Note, c: Cap) => {
  const res = n.resources ?? [];
  if (c === 'web') return n.attributes.source === 'web.clip' || !!n.attributes.sourceURL;
  if (c === 'mail') return (n.attributes.source ?? '').startsWith('mail');
  if (c === 'image') return res.some((r) => r.mime.startsWith('image/'));
  if (c === 'audio') return res.some((r) => r.mime.startsWith('audio/'));
  return res.some((r) => !r.mime.startsWith('image/') && !r.mime.startsWith('audio/'));
};

function CapturesWidget() {
  const v = useVersion();
  const t = useTheme();
  const [tab, setTab] = useState<Cap>('web');
  const notes = useMemo(() => activeNotes().filter((n) => isCap(n, tab)).sort((a, b) => b.created - a.created).slice(0, 10), [v, tab]);
  return (
    <>
      <Tabs items={CAPS} value={tab} onChange={(k) => setTab(k)} />
      {notes.length ? <Cards>{notes.map((n) => <NoteCard key={n.guid} note={n} />)}</Cards> : <WEmpty icon={<FilePlus2 size={34} color={t.ink2} />} text={CAP_EMPTY[tab]} />}
    </>
  );
}

function PinnedWidget({ w, onPick }: { w: Widget; onPick(): void }) {
  useVersion();
  const t = useTheme();
  const n = w.note ? get('note', w.note) : undefined;
  if (!n?.active) return <WEmpty icon={<Pin size={34} color={t.ink2} />} text="자주 사용하는 노트를 고정해 간편하게 이용하세요." action="고정할 노트 선택" onAction={onPick} />;
  return (
    <Pressable onPress={() => openNote(n.guid)} accessibilityRole="button" style={({ pressed }) => [st.pinned, { backgroundColor: pressed ? t.surface : t.tile }]}>
      <Text style={{ color: t.ink, fontWeight: '700', fontSize: 17 }} numberOfLines={2}>{noteTitle(n)}</Text>
      <Text style={{ color: t.ink2, fontSize: 14, marginTop: 8, lineHeight: 20 }} numberOfLines={6}>{n.contentText.trim()}</Text>
      <Text style={{ color: t.ink3, fontSize: 12, marginTop: 8 }}>{relDate(n.updated)}</Text>
    </Pressable>
  );
}

function TasksWidget() {
  const v = useVersion();
  const t = useTheme();
  const tasks = useMemo(() => all('task').filter((x) => !x.completed && (!x.noteGuid || get('note', x.noteGuid)?.active !== false)).sort(compareTasks).slice(0, 5), [v]);
  if (!tasks.length) return <WEmpty icon={<Plus size={34} color={t.task} />} text="노트에 작업을 추가하고 마감일과 플래그로 우선순위를 부여하세요." action="작업 만들기" onAction={() => newTaskScreen()} />;
  return <>{tasks.map((x) => <TaskRow key={x.guid} task={x} />)}</>;
}

function NotebooksWidget() {
  const v = useVersion();
  const t = useTheme();
  const [tab, setTab] = useState<'recent' | 'name'>('recent');
  const items = useMemo(() => {
    const notes = activeNotes();
    return all('notebook').map((nb) => {
      const mine = notes.filter((n) => n.notebookGuid === nb.guid);
      return { nb, count: mine.length, last: Math.max(nb.updated ?? 0, ...mine.map((n) => n.updated)) };
    }).sort((a, b) => (tab === 'recent' ? b.last - a.last : a.nb.name.localeCompare(b.nb.name, 'ko')));
  }, [v, tab]);
  return (
    <>
      <Tabs items={[['recent', '최근'], ['name', '이름순']]} value={tab} onChange={(k) => setTab(k)} />
      <Cards>
        {items.map(({ nb, count, last }) => (
          <Pressable key={nb.guid} onPress={() => router.push({ pathname: '/notebook/[guid]', params: { guid: nb.guid } })} accessibilityRole="button" accessibilityLabel={nb.name}
            style={({ pressed }) => [st.card, st.nbCard, { backgroundColor: pressed ? t.surface : t.tile, borderLeftColor: t.line }]}>
            <Book size={18} color={t.ink2} />
            <Text style={{ color: t.ink, fontWeight: '700', fontSize: 16, marginTop: 6, flex: 1 }} numberOfLines={3}>{nb.name}</Text>
            <Text style={{ color: t.ink3, fontSize: 12 }}>{count}개의 노트</Text>
            <View style={{ height: StyleSheet.hairlineWidth, backgroundColor: t.line, marginVertical: 6 }} />
            <Text style={{ color: t.ink3, fontSize: 12 }}>{new Date(last).toLocaleDateString('ko-KR')}</Text>
          </Pressable>
        ))}
        <MakeCard label="새 노트북 만들기" icon={<Book size={22} color="#fff" />} onPress={() => void newNotebookFlow()} />
      </Cards>
    </>
  );
}

function ShortcutsWidget() {
  const v = useVersion();
  const t = useTheme();
  const items = useMemo(() => getShortcuts().map((sc) => ({ sc, info: shortcutInfo(sc) })).filter((x) => x.info).slice(0, 8), [v]);
  if (!items.length) return <WEmpty icon={<Star size={34} color={t.accent} />} text="바로가기를 통해 중요한 정보에 빠르게 액세스할 수 있습니다. 노트·노트북·태그의 ··· 메뉴에서 추가하세요." />;
  return (
    <>
      {items.map(({ sc, info }) => (
        <Pressable key={`${sc.kind}:${sc.id}`} onPress={info!.open} style={({ pressed }) => [st.row, pressed && { backgroundColor: t.surface }]}>
          <ShortcutIcon kind={info!.kind} color={t.ink2} />
          <Text style={{ flex: 1, color: t.ink, fontSize: 15 }} numberOfLines={1}>{info!.label}</Text>
          {info!.count != null ? <Text style={{ color: t.ink3 }}>{info!.count}</Text> : null}
        </Pressable>
      ))}
    </>
  );
}

function CalendarWidget() {
  const v = useVersion();
  const t = useTheme();
  const [day, setDay] = useState(() => startOfDay(Date.now()));
  const events = useMemo(() => {
    const out: { key: string; guid: string; title: string; start: number; allDay: boolean }[] = [];
    for (const e of all('event')) for (const o of occurrences(e, day, addDays(day, 1))) out.push({ key: `${e.guid}:${o.start}`, guid: e.guid, title: e.title, start: o.start, allDay: e.allDay });
    return out.sort((a, b) => a.start - b.start);
  }, [v, day]);
  const label = new Date(day).toLocaleDateString('ko-KR', { year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' });
  const isToday = day === startOfDay(Date.now());
  return (
    <>
      <View style={st.dayRow}>
        <IconBtn label="전날" onPress={() => setDay(addDays(day, -1))}><ArrowLeft size={20} color={t.ink} /></IconBtn>
        <Text style={{ flex: 1, textAlign: 'center', color: t.ink, fontSize: 15, fontWeight: '700' }}>{label}</Text>
        <IconBtn label="다음날" onPress={() => setDay(addDays(day, 1))}><ArrowRight size={20} color={t.ink} /></IconBtn>
      </View>
      {events.map((e) => (
        <Pressable key={e.key} onPress={() => openEvent(e.guid)} style={({ pressed }) => [st.row, pressed && { backgroundColor: t.surface }]}>
          <View style={{ width: 3, alignSelf: 'stretch', marginVertical: 10, borderRadius: 2, backgroundColor: t.calendar }} />
          <Text style={{ color: t.ink3, fontSize: 13, width: 64 }}>{e.allDay ? '하루 종일' : timeLabel(e.start)}</Text>
          <Text style={{ flex: 1, color: t.ink, fontSize: 15 }} numberOfLines={1}>{e.title || '제목 없는 일정'}</Text>
        </Pressable>
      ))}
      <View style={[st.dayFoot, { borderTopColor: t.line }]}>
        {!events.length ? <Text style={{ color: t.ink3, fontSize: 14 }}>{isToday ? '오늘은 이벤트가 없습니다' : '이벤트가 없습니다'}</Text> : <View />}
        <Pressable onPress={() => openSection('calendar')} hitSlop={6}><Text style={{ color: t.accent, fontSize: 14, fontWeight: '600' }}>모두 보기</Text></Pressable>
      </View>
    </>
  );
}

function TagsWidget() {
  const v = useVersion();
  const t = useTheme();
  const tags = useMemo(() => {
    const notes = activeNotes();
    return all('tag').map((tag) => ({ tag, count: notes.filter((n) => n.tagGuids.includes(tag.guid)).length })).sort((a, b) => b.count - a.count || a.tag.name.localeCompare(b.tag.name, 'ko')).slice(0, 20);
  }, [v]);
  if (!tags.length) return <WEmpty icon={<TagIcon size={34} color={t.ink2} />} text="노트에 키워드를 태그해 더 쉽게 찾으세요." action="새 태그 만들기" onAction={() => void newTagFlow()} />;
  return (
    <View style={st.chips}>
      {tags.map(({ tag, count }) => (
        <Pressable key={tag.guid} onPress={() => router.push({ pathname: '/tag/[guid]', params: { guid: tag.guid } })} accessibilityRole="button"
          style={[st.chip, { backgroundColor: tagChipColor(tag.color) ?? t.chip }]}>
          <TagIcon size={13} color={t.ink2} />
          <Text style={{ color: t.ink, fontSize: 14 }}>{tag.name}</Text>
          <Text style={{ color: t.ink3, fontSize: 13 }}>{count}</Text>
        </Pressable>
      ))}
    </View>
  );
}

function FilteredWidget({ w, onSet }: { w: Widget; onSet(): void }) {
  const v = useVersion();
  const t = useTheme();
  const notes = useMemo(() => (w.filter ? filterNotes(activeNotes(), w.filter).sort((a, b) => b.updated - a.updated).slice(0, 10) : []), [v, w.filter]);
  if (!w.filter) return <WEmpty icon={<Filter size={34} color={t.ink2} />} text="선택한 기준과 일치하는 노트를 표시합니다." action="필터 설정" onAction={onSet} />;
  if (!notes.length) return <WEmpty icon={<Filter size={34} color={t.ink2} />} text="조건에 맞는 노트가 아직 없어요." action="필터 설정" onAction={onSet} />;
  return <Cards>{notes.map((n) => <NoteCard key={n.guid} note={n} />)}</Cards>;
}

const st = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 8, marginBottom: 6 },
  headTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 2 },
  tabs: { gap: 20, paddingHorizontal: 16, marginBottom: 12 },
  tab: { paddingBottom: 6, borderBottomWidth: 2, borderBottomColor: 'transparent' },
  card: { width: 150, height: 196, borderRadius: 10, padding: 14 },
  make: { alignItems: 'center', justifyContent: 'center' },
  nbCard: { borderLeftWidth: 8 },
  plus: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  thumb: { flex: 1, borderRadius: 6, marginTop: 6 },
  empty: { alignItems: 'center', paddingHorizontal: 28, paddingVertical: 12 },
  blob: { width: 110, height: 110, borderRadius: 55, alignItems: 'center', justifyContent: 'center' },
  outline: { marginTop: 14, borderWidth: 1.5, borderRadius: 6, paddingHorizontal: 16, height: 36, justifyContent: 'center' },
  pinned: { marginHorizontal: 16, borderRadius: 10, padding: 16 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, minHeight: 48 },
  dayRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 6 },
  dayFoot: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginHorizontal: 16, marginTop: 8, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, height: 32, borderRadius: 16, paddingHorizontal: 12 },
  footer: { alignItems: 'center', paddingVertical: 30 },
});
