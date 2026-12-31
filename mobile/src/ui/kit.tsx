/** 화면들이 같이 쓰는 조각: 머리줄, 아이콘 버튼, 노트 목록, 떠 있는 새 노트 버튼, 빈 화면, 로고 */
import { noteTitle } from '@core/diary';
import { tagColorHex } from '@core/tagColors';
import { useEffect, useState, type ReactNode } from 'react';
import { FlatList, Image, Pressable, StyleSheet, Text, View, type NativeScrollEvent, type NativeSyntheticEvent, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Svg, { Path, Rect } from 'react-native-svg';
import { Bell, CheckCircle2, ChevronLeft, Circle, FilePlus2, MoreHorizontal, Pin, Star, Trash2 } from 'lucide-react-native';
import { MultiBar } from './MultiBar';
import type { Note } from '@core/types';
import { dateLabel } from '@core/tasks';
import { useTheme } from '../lib/theme';
import { relDate } from '../lib/format';
import { createNote, get, getSetting, isShortcut, toggleShortcut, trashNote, useVersion } from '../lib/store';
import { blobs } from '../lib/blobs';
import { BAR_HEIGHT, setBarHidden, useBarBottom } from './nav';
import { scanDocument } from '../lib/scan';
import { safe, toast } from './dialogs';
import { SwipeRow, swipeJustEnded } from './SwipeRow';
import { noteRowMenu } from './menus';

export function Logo({ size = 28 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      <Rect width={64} height={64} rx={16} fill="#F2673F" />
      <Path d="M20 14h18l10 10v24a4 4 0 0 1-4 4H20a4 4 0 0 1-4-4V18a4 4 0 0 1 4-4z" fill="#fff" />
      <Path d="M38 14v6a4 4 0 0 0 4 4h6z" fill="#FFD3C4" />
      <Path d="M23 31h18M23 38h18M23 45h11" stroke="#F2673F" strokeWidth={3.5} strokeLinecap="round" />
    </Svg>
  );
}

export function IconBtn({ onPress, label, children, disabled, style }: { onPress(): void; label: string; children: ReactNode; disabled?: boolean; style?: ViewStyle }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={6}
      style={({ pressed }) => [s.iconBtn, pressed && { backgroundColor: t.surface }, disabled && { opacity: 0.35 }, style]}
    >
      {children}
    </Pressable>
  );
}

/** 화면 위 머리줄. back이면 ‹ 뒤로 */
export function Header({ title, back, left, right, sub }: { title?: ReactNode; back?: boolean; left?: ReactNode; right?: ReactNode; sub?: string }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={[s.header, { paddingTop: insets.top + 6, backgroundColor: t.panel, borderBottomColor: t.line }]}>
      <View style={s.headerRow}>
        {back ? (
          <IconBtn label="뒤로" onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))}>
            <ChevronLeft size={26} color={t.accent} />
          </IconBtn>
        ) : null}
        {left}
        <View style={{ flex: 1, paddingHorizontal: back ? 2 : 6 }}>
          {typeof title === 'string' ? (
            <Text style={[s.headerTitle, { color: t.ink }]} numberOfLines={1}>{title}</Text>
          ) : (
            title
          )}
          {sub ? <Text style={[s.headerSub, { color: t.ink3 }]} numberOfLines={1}>{sub}</Text> : null}
        </View>
        <View style={s.headerRight}>{right}</View>
      </View>
    </View>
  );
}

export function Empty({ icon, title, body }: { icon?: ReactNode; title: string; body?: string }) {
  const t = useTheme();
  return (
    <View style={s.empty}>
      {icon}
      <Text style={[s.emptyTitle, { color: t.ink2 }]}>{title}</Text>
      {body ? <Text style={[s.emptyBody, { color: t.ink3 }]}>{body}</Text> : null}
    </View>
  );
}

/** find: 검색어. 있으면 본문의 찾은 곳으로 간다 */
export function openNote(guid: string, find?: string) {
  router.push({ pathname: '/note/[guid]', params: find ? { guid, find } : { guid } });
}

/** 문서 스캔 → 만든 노트 열기 */
export async function startScan(notebookGuid?: string) {
  try {
    const n = await scanDocument(notebookGuid);
    if (n) openNote(n.guid);
  } catch (e) {
    toast(e instanceof Error ? e.message : String(e));
  }
}

export function newNote(notebookGuid?: string, tagGuid?: string) {
  const n = createNote(notebookGuid, tagGuid ? { tagGuids: [tagGuid] } : {});
  router.push({ pathname: '/note/[guid]', params: { guid: n.guid, fresh: '1' } });
}

/**
 * 오른쪽 아래 떠 있는 둥근 버튼 (실물: 지름 62pt, 오른쪽 여백 16, AI 버튼 바로 위).
 * 노트 = 코랄(실물 초록), 작업 = 보라, 태그 = 강조색, 캘린더 = 주황.
 */
export function Fab({ onPress, label = '새 노트', color, icon }: { onPress(): void; bottom?: number; label?: string; color?: string; icon?: ReactNode }) {
  const t = useTheme();
  const bottom = useBarBottom() + BAR_HEIGHT + 11;
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      style={({ pressed }) => [s.fab, { bottom, backgroundColor: color ?? t.primary, opacity: pressed ? 0.85 : 1 }]}
    >
      {icon ?? <FilePlus2 size={25} color="#fff" strokeWidth={2.2} />}
    </Pressable>
  );
}

/** 태그 색 칩 배경 (반투명) */
export const tagChipColor = (c: string | null | undefined) => { const h = tagColorHex(c); return h ? `${h}40` : undefined; };

export type ListView = 'title' | 'small' | 'large' | 'card';
export interface ListShow { images: boolean; body: boolean; tags: boolean }
export const LIST_VIEW_LABEL: Record<ListView, string> = { title: '제목', small: '작게', large: '크게', card: '카드' };
export const getListView = () => getSetting<ListView>('listView') ?? 'large';
export const getListShow = (): ListShow => ({ images: true, body: true, tags: true, ...(getSetting<Partial<ListShow>>('listShow') ?? {}) });

/** 목록에 보일 제목: 제목 없는 일기는 날짜·장소 */
export const shownTitle: (n: Note) => string = noteTitle;

export function thumbOf(note: Note): string | null {
  const img = (note.resources ?? []).find((r) => r.mime.startsWith('image/'));
  if (!img) return null;
  try {
    if (!blobs.has(img.hash)) return null;
    const uri = blobs.uri(img.hash);
    return uri.startsWith('data:application/octet-stream') ? uri.replace('application/octet-stream', img.mime) : uri;
  } catch {
    return null;
  }
}

/** 작업 진행 배지: 연보라 알약 ✓ 0/1 (모두 끝나면 회색) */
export function TaskBadge({ done, total }: { done: number; total: number }) {
  const t = useTheme();
  const all = done >= total;
  return (
    <View style={[s.badge, { backgroundColor: all ? t.chip : t.taskSoft }]}>
      <CheckCircle2 size={12} color={all ? t.ink3 : t.task} />
      <Text style={[s.badgeText, { color: all ? t.ink3 : t.ink2 }]}>{done}/{total}</Text>
    </View>
  );
}

function TagChip({ name, color }: { name: string; color?: string | null }) {
  const t = useTheme();
  const hex = tagColorHex(color);
  return (
    <View style={[s.tagChip, { backgroundColor: hex ?? t.chip }]}>
      <Text style={[s.badgeText, { color: hex ? '#fff' : t.ink2 }]} numberOfLines={1}>{name}</Text>
    </View>
  );
}

/**
 * 노트 한 줄 — 실물 Evernote 보기 4종 (드라이브 기록 206~212):
 * 제목 = 한 줄(굵은 제목 …… 날짜) / 작게 = 제목 + 미리보기 1줄 / 크게 = 제목 + 미리보기 2줄 + 아래 날짜·작업·태그 / 카드 = 2열 격자
 */
function NoteRow({ note, view, show, showNotebook, trash, onPress, onLongPress, checked }: { note: Note; view: ListView; show: ListShow; showNotebook?: boolean; trash?: boolean; onPress(): void; onLongPress?(): void; checked?: boolean }) {
  const t = useTheme();
  const nb = showNotebook ? get('notebook', note.notebookGuid) : undefined;
  const tags = show.tags ? note.tagGuids.map((g) => get('tag', g)).filter((x) => !!x) : [];
  const snippet = show.body ? note.contentText.replace(/\s+/g, ' ').trim() : '';
  const thumb = show.images && view !== 'title' ? thumbOf(note) : null;
  const date = relDate(trash && note.deleted ? note.deleted : note.updated);
  const reminder = note.attributes.reminderOrder != null && !note.attributes.reminderDoneTime;
  const pinned = note.attributes.pinned != null;
  const icons = (
    <>
      {pinned ? <Pin size={13} color={t.accent} fill={t.accent} /> : null}
      {isShortcut('note', note.guid) ? <Star size={13} color="#e8b923" fill="#fcda18" /> : null}
    </>
  );
  const bg = checked ? t.accentSoft : t.panel;
  const check = checked !== undefined ? (checked ? <CheckCircle2 size={22} color="#fff" fill={t.accent} /> : <Circle size={22} color={t.ink3} />) : null;
  const meta = (
    <View style={s.rowMeta}>
      <Text style={[s.rowDate, { color: t.ink3 }]}>{date}</Text>
      {nb ? <Text style={[s.rowDate, { color: t.ink3 }]} numberOfLines={1}>· {nb.name}</Text> : null}
      {reminder ? (
        <View style={[s.badge, { backgroundColor: t.accentSoft }]}>
          <Bell size={11} color={t.accent} />
          {note.attributes.reminderTime != null ? <Text style={[s.badgeText, { color: t.accent }]} numberOfLines={1}>{dateLabel(note.attributes.reminderTime)}</Text> : null}
        </View>
      ) : null}
      {note.todoTotal ? <TaskBadge done={note.todoDone ?? 0} total={note.todoTotal} /> : null}
      {tags.slice(0, 2).map((tag) => <TagChip key={tag.guid} name={tag.name} color={tag.color} />)}
      {tags.length > 2 ? <Text style={[s.badgeText, { color: t.ink3 }]}>+{tags.length - 2}</Text> : null}
    </View>
  );
  const a11y = { accessibilityRole: (checked === undefined ? 'button' : 'checkbox') as 'button' | 'checkbox', accessibilityState: checked === undefined ? undefined : { checked } };

  if (view === 'card') {
    return (
      <Pressable onPress={onPress} onLongPress={onLongPress} {...a11y}
        style={({ pressed }) => [s.card, { backgroundColor: pressed ? t.surface : checked ? t.accentSoft : t.editor, borderColor: checked ? t.accent : t.line }]}>
        <View style={{ flexDirection: 'row', gap: 6 }}>
          {check}
          <Text style={[s.cardTitle, { color: t.ink }]} numberOfLines={2}>{shownTitle(note)}</Text>
        </View>
        {snippet ? <Text style={[s.cardSnippet, { color: t.ink2 }]} numberOfLines={thumb ? 2 : 5}>{snippet}</Text> : null}
        {thumb ? <Image source={{ uri: thumb }} style={s.cardThumb} /> : null}
        <View style={{ flex: 1 }} />
        <View style={[s.rowMeta, { flexWrap: 'wrap' }]}>
          {note.todoTotal ? <TaskBadge done={note.todoDone ?? 0} total={note.todoTotal} /> : null}
          <Text style={[s.rowDate, { color: t.ink3 }]}>{date}</Text>
          {icons}
        </View>
      </Pressable>
    );
  }
  if (view === 'title') {
    return (
      <Pressable onPress={onPress} onLongPress={onLongPress} {...a11y}
        style={({ pressed }) => [s.titleRow, { backgroundColor: pressed ? t.surface : bg, borderBottomColor: t.line }]}>
        {check}
        <Text style={[s.rowTitle, { color: t.ink, flexShrink: 1 }]} numberOfLines={1}>{shownTitle(note)}</Text>
        {note.todoTotal ? <CheckCircle2 size={14} color="#fff" fill={(note.todoDone ?? 0) >= note.todoTotal ? t.ink3 : t.task} /> : null}
        {icons}
        <View style={{ flex: 1 }} />
        <Text style={[s.rowDate, { color: t.ink3 }]}>{date}</Text>
      </Pressable>
    );
  }
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} {...a11y}
      style={({ pressed }) => [s.row, view === 'large' && { minHeight: 100 }, { backgroundColor: pressed ? t.surface : bg, borderBottomColor: t.line }, checked && { borderColor: t.accent }]}>
      {check ? <View style={{ paddingTop: 2 }}>{check}</View> : null}
      <View style={{ flex: 1, gap: 3 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={[s.rowTitle, { color: t.ink }]} numberOfLines={1}>{shownTitle(note)}</Text>
          {icons}
        </View>
        {snippet ? <Text style={[s.rowSnippet, { color: t.ink2 }]} numberOfLines={view === 'large' ? 2 : 1}>{snippet}</Text> : null}
        {view === 'large' ? <View style={{ flex: 1, minHeight: 8 }} /> : null}
        {meta}
      </View>
      {thumb ? <Image source={{ uri: thumb }} style={view === 'large' ? s.thumbLg : s.thumbSm} /> : null}
    </Pressable>
  );
}

/** 빈 목록: 그림 + 굵은 제목 + 회색 설명 + 코랄 '노트 만들기' (실물: 초록 버튼) */
export function EmptyState({ title, body, action, onAction, color, icon }: { title: string; body?: string; action?: string; onAction?(): void; color?: string; icon?: ReactNode }) {
  const t = useTheme();
  return (
    <View style={s.emptyState}>
      <View style={[s.blob, { backgroundColor: t.app }]}>
        {icon ?? (
          <>
            <View style={[s.paper, { backgroundColor: '#d9c9f5', transform: [{ rotate: '-12deg' }], left: 18, top: 26 }]} />
            <View style={[s.paper, { backgroundColor: '#c9eba8', transform: [{ rotate: '10deg' }], left: 60, top: 54 }]} />
            <View style={[s.paper, { backgroundColor: t.editor, borderColor: t.ink, borderWidth: 2, left: 36, top: 34, width: 64, height: 56 }]}>
              <View style={[s.line, { backgroundColor: t.ink, width: 34 }]} />
              <View style={[s.line, { backgroundColor: t.ink, width: 40 }]} />
              <View style={[s.line, { backgroundColor: t.ink, width: 26 }]} />
            </View>
          </>
        )}
      </View>
      <Text style={[s.emptyTitle2, { color: t.ink }]}>{title}</Text>
      {body ? <Text style={[s.emptyBody2, { color: t.ink2 }]}>{body}</Text> : null}
      {action && onAction ? (
        <Pressable onPress={onAction} accessibilityRole="button" style={({ pressed }) => [s.emptyBtn, { backgroundColor: color ?? t.primary, opacity: pressed ? 0.85 : 1 }]}>
          <Text style={{ color: '#fff', fontSize: 14, fontWeight: '600' }}>{action}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

export function NoteList({ notes, showNotebook, trash, header, empty, onPress, find, bottomPad = 160, selecting, onSelectEnd, onScroll, scrollEventThrottle }: {
  notes: Note[];
  showNotebook?: boolean;
  trash?: boolean;
  header?: ReactNode;
  empty?: ReactNode;
  onPress?(n: Note): void;
  /** 검색 결과 목록: 노트를 열 때 넘길 검색어 */
  find?: string;
  bottomPad?: number;
  /** ··· → 노트 선택으로 고르기 모드를 켠다 */
  selecting?: boolean;
  onSelectEnd?(): void;
  onScroll?(e: NativeSyntheticEvent<NativeScrollEvent>): void;
  scrollEventThrottle?: number;
}) {
  const t = useTheme();
  const v = useVersion();
  const view = getListView();
  const show = getListShow();
  // 길게 누르거나 '노트 선택'으로 여러 노트 고르기 (휴지통·고르기 동작을 따로 받는 목록은 빼고)
  const [picked, setPicked] = useState<string[] | null>(null);
  const canPick = !trash && !onPress;
  const live = new Set(notes.map((n) => n.guid));
  // 고르는 중이 아닐 때도 부르면 목록이 바뀔 때마다 화면을 한 번 더 그린다
  useEffect(() => { if (picked) setPicked((p) => (p ? p.filter((g) => live.has(g)) : p)); }, [notes]);
  useEffect(() => { if (selecting && canPick) setPicked((p) => p ?? []); }, [selecting]);
  useEffect(() => { setBarHidden(picked != null); }, [picked != null]);
  const end = () => { setPicked(null); onSelectEnd?.(); };
  const toggle = (g: string) => setPicked((p) => { const c = p ?? []; return c.includes(g) ? c.filter((x) => x !== g) : [...c, g]; });
  const cols = view === 'card' ? 2 : 1;
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        key={cols}
        numColumns={cols}
        data={notes}
        keyExtractor={(n) => n.guid}
        extraData={[picked, v, view]}
        columnWrapperStyle={cols > 1 ? { gap: 10, paddingHorizontal: 12 } : undefined}
        renderItem={({ item }) => {
          const row = (
            <NoteRow note={item} view={view} show={show} showNotebook={showNotebook && view !== 'card'} trash={trash}
              checked={picked ? picked.includes(item.guid) : undefined}
              onLongPress={canPick ? () => toggle(item.guid) : undefined}
              onPress={() => { if (swipeJustEnded()) return; if (picked) toggle(item.guid); else if (onPress) onPress(item); else openNote(item.guid, find); }} />
          );
          // 실물처럼 줄을 왼쪽으로 밀면 더보기 · 바로가기 · 삭제 (카드 보기·고르기·휴지통 목록은 빼고)
          if (!canPick || cols > 1) return row;
          const starred = isShortcut('note', item.guid);
          return (
            <SwipeRow disabled={!!picked} actions={[
              { label: '더보기', color: t.ink3, icon: <MoreHorizontal size={20} color="#fff" />, onPress: () => void noteRowMenu(item) },
              { label: starred ? '바로가기 제거' : '바로가기', color: t.accent, icon: <Star size={19} color="#fff" fill={starred ? '#fff' : 'none'} />, onPress: () => safe(() => toggleShortcut({ kind: 'note', id: item.guid })) },
              { label: '삭제', color: t.danger, icon: <Trash2 size={19} color="#fff" />, onPress: () => { safe(() => trashNote(item.guid)); toast('휴지통으로 옮겼습니다'); } },
            ]}>{row}</SwipeRow>
          );
        }}
        ListHeaderComponent={header ? <View style={cols > 1 ? { marginBottom: 10 } : undefined}>{header}</View> : undefined}
        ListEmptyComponent={empty ? <>{empty}</> : undefined}
        contentContainerStyle={{ paddingBottom: picked ? 140 : bottomPad }}
        style={{ backgroundColor: t.panel }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        onScroll={onScroll}
        scrollEventThrottle={scrollEventThrottle}
      />
      {picked && <MultiBar picked={picked} onDone={end} />}
    </View>
  );
}

export function CountLabel({ children }: { children: string }) {
  const t = useTheme();
  return <Text style={[s.count, { color: t.ink3, backgroundColor: t.panel }]}>{children}</Text>;
}

/** 목록 한 줄 (노트북·태그·설정 등) */
export function ListRow({ icon, label, detail, right, onPress, onLongPress, danger, indent = 0 }: {
  icon?: ReactNode;
  label: string;
  detail?: string;
  right?: ReactNode;
  onPress?(): void;
  onLongPress?(): void;
  danger?: boolean;
  indent?: number;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      onLongPress={onLongPress}
      disabled={!onPress && !onLongPress}
      style={({ pressed }) => [s.listRow, { paddingLeft: 16 + indent * 18, backgroundColor: pressed ? t.surface : t.panel, borderBottomColor: t.line }]}
      accessibilityRole={onPress ? 'button' : undefined}
    >
      {icon ? <View style={s.listIcon}>{icon}</View> : null}
      <Text style={[s.listLabel, { color: danger ? t.danger : t.ink }]} numberOfLines={1}>{label}</Text>
      {detail ? <Text style={[s.listDetail, { color: t.ink3 }]} numberOfLines={1}>{detail}</Text> : null}
      {right}
    </Pressable>
  );
}

export function Section({ title }: { title: string }) {
  const t = useTheme();
  return <Text style={[s.section, { color: t.ink3, backgroundColor: t.app }]}>{title}</Text>;
}

const s = StyleSheet.create({
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  header: { paddingHorizontal: 6, paddingBottom: 6, borderBottomWidth: StyleSheet.hairlineWidth },
  headerRow: { flexDirection: 'row', alignItems: 'center', minHeight: 44 },
  headerTitle: { fontSize: 22, fontWeight: '700' },
  headerSub: { fontSize: 12, marginTop: 1 },
  headerRight: { flexDirection: 'row', alignItems: 'center' },
  empty: { alignItems: 'center', paddingHorizontal: 32, paddingTop: 80, gap: 10 },
  emptyTitle: { fontSize: 16, fontWeight: '600', textAlign: 'center' },
  emptyBody: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  fab: { position: 'absolute', right: 16, width: 62, height: 62, borderRadius: 31, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  row: { flexDirection: 'row', gap: 10, paddingHorizontal: 17, paddingVertical: 14, borderBottomWidth: StyleSheet.hairlineWidth },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 17, minHeight: 50, borderBottomWidth: StyleSheet.hairlineWidth },
  rowTitle: { fontSize: 16, fontWeight: '700', flexShrink: 1 },
  rowSnippet: { fontSize: 15, lineHeight: 21 },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2, flexWrap: 'nowrap', overflow: 'hidden' },
  rowDate: { fontSize: 12, flexShrink: 1 },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 5, paddingHorizontal: 6, height: 20, maxWidth: 120 },
  tagChip: { borderRadius: 4, paddingHorizontal: 6, height: 20, justifyContent: 'center', maxWidth: 110 },
  badgeText: { fontSize: 12 },
  thumbLg: { width: 72, height: 72, borderRadius: 6 },
  thumbSm: { width: 44, height: 44, borderRadius: 4 },
  card: { flex: 1, height: 245, borderRadius: 8, borderWidth: 1, padding: 12, marginBottom: 10, gap: 6, maxWidth: '50%' },
  cardTitle: { fontSize: 16, fontWeight: '700', flex: 1, lineHeight: 21 },
  cardSnippet: { fontSize: 14, lineHeight: 20 },
  cardThumb: { width: '100%', height: 86, borderRadius: 4 },
  emptyState: { alignItems: 'center', paddingHorizontal: 36, paddingTop: 72, gap: 8 },
  blob: { width: 150, height: 140, borderRadius: 70, marginBottom: 14 },
  paper: { position: 'absolute', width: 52, height: 46, borderRadius: 8, paddingTop: 12, paddingLeft: 10, gap: 7 },
  line: { height: 2, borderRadius: 1 },
  emptyTitle2: { fontSize: 15, fontWeight: '700', textAlign: 'center' },
  emptyBody2: { fontSize: 14, lineHeight: 20, textAlign: 'center' },
  emptyBtn: { marginTop: 14, borderRadius: 4, paddingHorizontal: 20, height: 39, justifyContent: 'center' },
  count: { fontSize: 12, fontWeight: '600', letterSpacing: 0.5, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 6 },
  listRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingRight: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  listIcon: { width: 34 },
  listLabel: { fontSize: 16, flex: 1 },
  listDetail: { fontSize: 14, marginLeft: 8, maxWidth: '45%' },
  section: { fontSize: 12, fontWeight: '600', paddingHorizontal: 18, paddingTop: 18, paddingBottom: 6, letterSpacing: 0.4 },
});
