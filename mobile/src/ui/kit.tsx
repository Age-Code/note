/** 화면들이 같이 쓰는 조각: 머리줄, 아이콘 버튼, 노트 목록, 떠 있는 새 노트 버튼, 빈 화면, 로고 */
import { tagColorHex } from '@core/tagColors';
import { useEffect, useState, type ReactNode } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import Svg, { Path, Rect } from 'react-native-svg';
import { Bell, CheckCircle2, CheckSquare, ChevronLeft, Circle, Image as ImageIcon, Paperclip, Plus, Star } from 'lucide-react-native';
import { MultiBar } from './MultiBar';
import type { Note } from '@core/types';
import { dateLabel } from '@core/tasks';
import { useTheme } from '../lib/theme';
import { relDate } from '../lib/format';
import { createNote, get, isShortcut } from '../lib/store';
import { scanDocument } from '../lib/scan';
import { toast } from './dialogs';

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

export function openNote(guid: string) {
  router.push({ pathname: '/note/[guid]', params: { guid } });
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

/** 오른쪽 아래 코랄 둥근 버튼(새 노트) */
export function Fab({ onPress, bottom = 20 }: { onPress(): void; bottom?: number }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="새 노트"
      style={({ pressed }) => [s.fab, { bottom, backgroundColor: t.primary, opacity: pressed ? 0.85 : 1 }]}
    >
      <Plus size={28} color="#fff" strokeWidth={2.5} />
    </Pressable>
  );
}

/** 태그 색 칩 배경 (반투명) */
export const tagChipColor = (c: string | null | undefined) => { const h = tagColorHex(c); return h ? `${h}40` : undefined; };

function NoteRow({ note, showNotebook, trash, onPress, onLongPress, checked }: { note: Note; showNotebook?: boolean; trash?: boolean; onPress(): void; onLongPress?(): void; checked?: boolean }) {
  const t = useTheme();
  const nb = showNotebook ? get('notebook', note.notebookGuid) : undefined;
  const tags = note.tagGuids.map((g) => get('tag', g)).filter((x) => !!x);
  const images = (note.resources ?? []).filter((r) => r.mime.startsWith('image/')).length;
  const others = (note.resources ?? []).length - images;
  const snippet = note.contentText.replace(/\s+/g, ' ').trim();
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [s.row, { backgroundColor: pressed || checked ? t.surface : t.panel, borderBottomColor: t.line }]}
      accessibilityRole={checked === undefined ? 'button' : 'checkbox'} accessibilityState={checked === undefined ? undefined : { checked }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {checked !== undefined ? (checked ? <CheckCircle2 size={20} color={t.primary} /> : <Circle size={20} color={t.ink3} />) : null}
        <Text style={[s.rowTitle, { color: t.ink }]} numberOfLines={1}>{note.title || '제목 없음'}</Text>
        {isShortcut('note', note.guid) ? <Star size={14} color={t.primary} fill={t.primary} /> : null}
      </View>
      {snippet ? <Text style={[s.rowSnippet, { color: t.ink2 }]} numberOfLines={2}>{snippet}</Text> : null}
      <View style={s.rowMeta}>
        <Text style={[s.rowDate, { color: t.ink3 }]}>{relDate(trash && note.deleted ? note.deleted : note.updated)}</Text>
        {nb ? <Text style={[s.rowDate, { color: t.ink3 }]} numberOfLines={1}>· {nb.name}</Text> : null}
        {note.todoTotal ? (
          <View style={[s.chip, { backgroundColor: t.chip }]}>
            <CheckSquare size={12} color={t.accent} />
            <Text style={[s.chipText, { color: t.ink2 }]}>{note.todoDone ?? 0}/{note.todoTotal}</Text>
          </View>
        ) : null}
        {note.attributes.reminderOrder != null && !note.attributes.reminderDoneTime ? (
          <View style={[s.chip, { backgroundColor: t.chip }]}>
            <Bell size={12} color={t.accent} />
            {note.attributes.reminderTime != null ? <Text style={[s.chipText, { color: t.ink2 }]} numberOfLines={1}>{dateLabel(note.attributes.reminderTime)}</Text> : null}
          </View>
        ) : null}
        {images ? (
          <View style={[s.chip, { backgroundColor: t.chip }]}>
            <ImageIcon size={12} color={t.ink2} />
            <Text style={[s.chipText, { color: t.ink2 }]}>{images}</Text>
          </View>
        ) : null}
        {others ? (
          <View style={[s.chip, { backgroundColor: t.chip }]}>
            <Paperclip size={12} color={t.ink2} />
            <Text style={[s.chipText, { color: t.ink2 }]}>{others}</Text>
          </View>
        ) : null}
        {tags.slice(0, 2).map((tag) => (
          <View key={tag.guid} style={[s.chip, { backgroundColor: tagChipColor(tag.color) ?? t.chip }]}>
            <Text style={[s.chipText, { color: t.ink2 }]} numberOfLines={1}>{tag.name}</Text>
          </View>
        ))}
        {tags.length > 2 ? <Text style={[s.chipText, { color: t.ink3 }]}>+{tags.length - 2}</Text> : null}
      </View>
    </Pressable>
  );
}

export function NoteList({ notes, showNotebook, trash, header, empty, onPress, bottomPad = 100 }: {
  notes: Note[];
  showNotebook?: boolean;
  trash?: boolean;
  header?: ReactNode;
  empty?: ReactNode;
  onPress?(n: Note): void;
  bottomPad?: number;
}) {
  const t = useTheme();
  // 길게 누르면 여러 노트 고르기 (휴지통·고르기 동작을 따로 받는 목록은 빼고)
  const [picked, setPicked] = useState<string[] | null>(null);
  const canPick = !trash && !onPress;
  const live = new Set(notes.map((n) => n.guid));
  useEffect(() => { setPicked((p) => (p ? p.filter((g) => live.has(g)) : p)); }, [notes]);
  const toggle = (g: string) => setPicked((p) => { const c = p ?? []; const next = c.includes(g) ? c.filter((x) => x !== g) : [...c, g]; return next.length ? next : null; });
  return (
    <View style={{ flex: 1 }}>
      <FlatList
        data={notes}
        keyExtractor={(n) => n.guid}
        extraData={picked}
        renderItem={({ item }) => (
          <NoteRow note={item} showNotebook={showNotebook} trash={trash}
            checked={picked ? picked.includes(item.guid) : undefined}
            onLongPress={canPick ? () => toggle(item.guid) : undefined}
            onPress={() => (picked ? toggle(item.guid) : onPress ? onPress(item) : openNote(item.guid))} />
        )}
        ListHeaderComponent={header ? <>{header}</> : undefined}
        ListEmptyComponent={empty ? <>{empty}</> : undefined}
        contentContainerStyle={{ paddingBottom: picked ? 140 : bottomPad }}
        style={{ backgroundColor: t.panel }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      />
      {picked && <MultiBar picked={picked} onDone={() => setPicked(null)} />}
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
  fab: { position: 'absolute', right: 20, width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center', elevation: 4, shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 8, shadowOffset: { width: 0, height: 3 } },
  row: { paddingHorizontal: 18, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  rowTitle: { fontSize: 16, fontWeight: '600', flexShrink: 1 },
  rowSnippet: { fontSize: 14, lineHeight: 20 },
  rowMeta: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2, flexWrap: 'nowrap', overflow: 'hidden' },
  rowDate: { fontSize: 12, flexShrink: 1 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 3, borderRadius: 10, paddingHorizontal: 7, paddingVertical: 2, maxWidth: 110 },
  chipText: { fontSize: 11 },
  count: { fontSize: 12, fontWeight: '600', letterSpacing: 0.5, paddingHorizontal: 18, paddingTop: 12, paddingBottom: 6 },
  listRow: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingRight: 12, borderBottomWidth: StyleSheet.hairlineWidth },
  listIcon: { width: 34 },
  listLabel: { fontSize: 16, flex: 1 },
  listDetail: { fontSize: 14, marginLeft: 8, maxWidth: '45%' },
  section: { fontSize: 12, fontWeight: '600', paddingHorizontal: 18, paddingTop: 18, paddingBottom: 6, letterSpacing: 0.4 },
});
