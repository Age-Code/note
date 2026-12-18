/**
 * 노트 목록 화면 공용 조각 (실물 Evernote 휴대폰, 드라이브 기록 60~67·206~213·254~257):
 * - ··· 시트: 노트 선택 / 보기 옵션(시트 안에서 2×2 타일 + 이미지·본문·태그 표시 토글로 펼침) / 정렬 기준(펼침, 고른 항목 강조 + 방향 화살표) / 노트 설정
 * - 깔때기 필터: 전체 화면 '노트 필터링'(취소 · 완료) — 리마인더 / 태그 / 위치 / 만든 날짜 / 수정한 날짜
 */
import { useMemo, useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { router } from 'expo-router';
import { AlignJustify, ArrowDown, ArrowDownUp, ArrowUp, Bell, Calendar, CalendarClock, Check, CircleCheck, FileText, LayoutGrid, List, MapPin, Search, Settings2, Tag as TagIcon, Type } from 'lucide-react-native';
import { applyFilter, DATE_PRESETS, EMPTY_FILTER, filterCount, type DatePreset, type NoteFilter } from '@core/noteFilter';
import type { Note } from '@core/types';
import { all, get, getSetting, setSetting } from '../lib/store';
import { getSort, getSortDir, setSort, SORT_LABEL, type SortKey } from '../lib/sort';
import { useTheme } from '../lib/theme';
import { getListShow, getListView, LIST_VIEW_LABEL, type ListShow, type ListView } from './kit';
import { sheetView, SheetRow, type SheetItem } from './dialogs';
import { ModalHeader } from './TopBar';

// ── ··· 시트 ──
export function openListMenu(o: { onSelect?(): void; extra?: SheetItem[]; extraAfter?: SheetItem[]; sortKeys?: SortKey[] }) {
  return sheetView((close) => <ListMenu close={close} {...o} />);
}

function ListMenu({ close, onSelect, extra = [], extraAfter = [], sortKeys = ['updated', 'created', 'title', 'reminder'] }: { close(): void; onSelect?(): void; extra?: SheetItem[]; extraAfter?: SheetItem[]; sortKeys?: SortKey[] }) {
  const t = useTheme();
  const [open, setOpen] = useState<'view' | 'sort' | null>(null);
  const [view, setView] = useState<ListView>(getListView());
  const [show, setShow] = useState<ListShow>(getListShow());
  const [sort, setSortState] = useState({ key: getSort(), dir: getSortDir() });
  const run = (fn: () => void) => () => { close(); setTimeout(fn, 250); };
  const ic = (el: ReactNode) => el;
  const VIEWS: { id: ListView; icon: ReactNode }[] = [
    { id: 'title', icon: <Type size={20} color={view === 'title' ? t.accent : t.ink} /> },
    { id: 'small', icon: <AlignJustify size={20} color={view === 'small' ? t.accent : t.ink} /> },
    { id: 'large', icon: <List size={20} color={view === 'large' ? t.accent : t.ink} /> },
    { id: 'card', icon: <LayoutGrid size={20} color={view === 'card' ? t.accent : t.ink} /> },
  ];
  const setShowKey = (k: keyof ListShow) => { const next = { ...show, [k]: !show[k] }; setShow(next); setSetting('listShow', next); };
  return (
    <View>
      {onSelect ? <SheetRow item={{ label: '노트 선택', icon: ic(<CircleCheck size={19} color={t.ink} />), onPress: () => {} }} onPress={run(onSelect)} /> : null}
      {extra.map((it, i) => <SheetRow key={`e${i}`} item={it} onPress={it.toggle !== undefined ? it.onPress : run(it.onPress)} />)}
      <SheetRow item={{ label: '보기 옵션', icon: <LayoutGrid size={19} color={t.ink} />, divider: extra.length > 0, onPress: () => {} }} onPress={() => setOpen(open === 'view' ? null : 'view')} />
      {open === 'view' ? (
        <View style={{ paddingHorizontal: 18, paddingBottom: 8 }}>
          <View style={st.grid}>
            {VIEWS.map((x) => (
              <Pressable key={x.id} onPress={() => { setView(x.id); setSetting('listView', x.id === 'large' ? null : x.id); }} accessibilityRole="radio" accessibilityState={{ selected: view === x.id }}
                style={[st.cell, view === x.id && { backgroundColor: t.surface }]}>
                {x.icon}
                <Text style={{ color: view === x.id ? t.accent : t.ink, fontSize: 14 }}>{LIST_VIEW_LABEL[x.id]}</Text>
              </Pressable>
            ))}
          </View>
          {([['images', '이미지 표시'], ['body', '본문 텍스트 표시'], ['tags', '태그 표시']] as const).map(([k, label]) => (
            <View key={k} style={st.toggleRow}>
              <Text style={{ color: t.accent, fontSize: 15, flex: 1 }}>{label}</Text>
              <Switch value={show[k]} onValueChange={() => setShowKey(k)} trackColor={{ true: t.accent, false: t.line }} thumbColor="#fff" accessibilityLabel={label} />
            </View>
          ))}
        </View>
      ) : null}
      <SheetRow item={{ label: '정렬 기준', icon: <ArrowDownUp size={19} color={t.accent} />, detail: open === 'sort' ? undefined : SORT_LABEL[sort.key], onPress: () => {} }} onPress={() => setOpen(open === 'sort' ? null : 'sort')} />
      {open === 'sort'
        ? sortKeys.map((k) => {
            const on = sort.key === k;
            return (
              <Pressable key={k} onPress={() => { setSort(k); setSortState({ key: getSort(), dir: getSortDir() }); }} accessibilityRole="radio" accessibilityState={{ selected: on }} style={st.sortRow}>
                <Text style={{ flex: 1, fontSize: 16, color: on ? t.accent : t.ink }}>{SORT_LABEL[k]}</Text>
                {on ? (sort.dir === 'desc' ? <ArrowDown size={19} color={t.accent} /> : <ArrowUp size={19} color={t.accent} />) : null}
              </Pressable>
            );
          })
        : null}
      {extraAfter.map((it, i) => <SheetRow key={`a${i}`} item={it} onPress={it.toggle !== undefined ? it.onPress : run(it.onPress)} />)}
      <SheetRow item={{ label: '노트 설정', icon: <FileText size={19} color={t.ink} />, divider: true, onPress: () => {} }} onPress={run(() => router.push('/settings/notes'))} />
    </View>
  );
}

// ── 필터 ──
export function useNoteFilter(key: string) {
  const [f, setF] = useState<NoteFilter>(() => ({ ...EMPTY_FILTER, ...(getSetting<NoteFilter>(key) ?? {}) }));
  const save = (next: NoteFilter) => { setF(next); setSetting(key, filterCount(next) ? next : null); };
  return [f, save] as const;
}

export function filterNotes(notes: Note[], f: NoteFilter): Note[] {
  // 작업 있는 노트: 노트마다 작업 전체를 훑지 않게 처음 물을 때 한 번만 모은다
  let withTasks: Set<string> | null = null;
  return applyFilter(notes, f, {
    notebookStack: (g) => get('notebook', g)?.stack ?? null,
    withChildren: (g) => {
      const ids = new Set([g]);
      const tags = all('tag');
      for (let grew = true; grew; ) { grew = false; for (const x of tags) if (x.parentGuid && ids.has(x.parentGuid) && !ids.has(x.guid)) { ids.add(x.guid); grew = true; } }
      return ids;
    },
    hasTasks: (g) => (withTasks ??= new Set(all('task').map((x) => x.noteGuid).filter((x): x is string => !!x))).has(g),
  });
}

type Pick = 'tags' | 'located' | 'created' | 'updated' | null;

/** 전체 화면 '노트 필터링' */
export function NoteFilterModal({ visible, value, onClose, onApply, hideLocated }: { visible: boolean; value: NoteFilter; onClose(): void; onApply(f: NoteFilter): void; hideLocated?: boolean }) {
  const t = useTheme();
  const [f, setF] = useState(value);
  const [pick, setPick] = useState<Pick>(null);
  const [q, setQ] = useState('');
  const onShow = () => { setF(value); setPick(null); setQ(''); };
  const changed = JSON.stringify(f) !== JSON.stringify(value);
  const reminders = f.contains.includes('reminders');
  const tags = useMemo(() => all('tag').sort((a, b) => a.name.localeCompare(b.name, 'ko')), [visible]);
  const nbs = useMemo(() => all('notebook').sort((a, b) => a.name.localeCompare(b.name, 'ko')), [visible]);
  const stacks = [...new Set(nbs.map((n) => n.stack).filter((x): x is string => !!x))];
  const dateLabel = (v: NoteFilter['created']) => (v && typeof v === 'string' ? DATE_PRESETS.find((p) => p.id === v)?.label : v ? '직접 고름' : undefined);

  const Row = ({ icon, label, detail, onPress, right }: { icon: ReactNode; label: string; detail?: string; onPress?(): void; right?: ReactNode }) => (
    <Pressable onPress={onPress} disabled={!onPress} style={({ pressed }) => [st.fRow, { borderBottomColor: t.line }, pressed && { backgroundColor: t.surface }]} accessibilityRole="button" accessibilityLabel={label}>
      {icon}
      <Text style={{ flex: 1, fontSize: 16, color: t.ink }}>{label}</Text>
      {detail ? <Text style={{ color: t.accent, fontSize: 14, maxWidth: 160 }} numberOfLines={1}>{detail}</Text> : null}
      {right ?? (onPress ? <Text style={{ color: t.ink3, fontSize: 20 }}>›</Text> : null)}
    </Pressable>
  );
  const choose = (label: string, on: boolean, onPress: () => void, key: string) => (
    <Pressable key={key} onPress={onPress} style={({ pressed }) => [st.fRow, { borderBottomColor: t.line }, pressed && { backgroundColor: t.surface }]} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <Text style={{ flex: 1, fontSize: 16, color: on ? t.accent : t.ink }}>{label}</Text>
      {on ? <Check size={19} color={t.accent} /> : null}
    </Pressable>
  );

  const titles: Record<Exclude<Pick, null>, string> = { tags: '태그', located: '위치', created: '만든 날짜', updated: '수정한 날짜' };
  return (
    <Modal visible={visible} animationType="slide" onShow={onShow} onRequestClose={() => (pick ? setPick(null) : onClose())}>
      <View style={{ flex: 1, backgroundColor: t.panel }}>
        {pick ? (
          <>
            <ModalHeader title={titles[pick]} left="‹ 뒤로" onLeft={() => setPick(null)} right="완료" onRight={() => setPick(null)} />
            {pick === 'tags' || pick === 'located' ? (
              <View style={[st.search, { borderColor: t.accent }]}>
                <TextInput value={q} onChangeText={setQ} placeholder={pick === 'tags' ? '태그 찾기' : '노트북 찾기'} placeholderTextColor={t.ink3} style={{ flex: 1, fontSize: 15, color: t.ink }} />
                <Search size={18} color={t.ink2} />
              </View>
            ) : null}
            <ScrollView>
              {pick === 'tags' && tags.filter((x) => x.name.toLowerCase().includes(q.toLowerCase())).map((x) =>
                choose(x.name, f.tags.includes(x.guid), () => setF({ ...f, tags: f.tags.includes(x.guid) ? f.tags.filter((g) => g !== x.guid) : [...f.tags, x.guid] }), x.guid))}
              {pick === 'tags' && !tags.length ? <Text style={[st.none, { color: t.ink3 }]}>아직 태그가 없어요</Text> : null}
              {pick === 'located' && [
                ...stacks.filter((x) => x.toLowerCase().includes(q.toLowerCase())).map((x) =>
                  choose(`스택 · ${x}`, f.located?.kind === 'stack' && f.located.id === x, () => setF({ ...f, located: f.located?.kind === 'stack' && f.located.id === x ? null : { kind: 'stack', id: x } }), `s:${x}`)),
                ...nbs.filter((x) => x.name.toLowerCase().includes(q.toLowerCase())).map((x) =>
                  choose(x.isDefault ? `${x.name} ★` : x.name, f.located?.kind === 'notebook' && f.located.id === x.guid, () => setF({ ...f, located: f.located?.kind === 'notebook' && f.located.id === x.guid ? null : { kind: 'notebook', id: x.guid } }), x.guid)),
              ]}
              {(pick === 'created' || pick === 'updated') && DATE_PRESETS.map((p) =>
                choose(p.label, f[pick] === p.id, () => setF({ ...f, [pick]: f[pick] === p.id ? null : (p.id as DatePreset) }), p.id))}
            </ScrollView>
          </>
        ) : (
          <>
            <ModalHeader title="노트 필터링" left="취소" onLeft={onClose} right="완료" rightDisabled={!changed} onRight={() => { onApply(f); onClose(); }} />
            <ScrollView>
              <Row icon={<Bell size={19} color={t.ink} />} label="리마인더"
                right={<Switch value={reminders} onValueChange={() => setF({ ...f, contains: reminders ? f.contains.filter((k) => k !== 'reminders') : [...f.contains, 'reminders'] })} trackColor={{ true: t.accent, false: t.line }} thumbColor="#fff" accessibilityLabel="리마인더 있는 노트만" />} />
              <Row icon={<TagIcon size={19} color={t.ink} />} label="태그" detail={f.tags.map((g) => get('tag', g)?.name).filter(Boolean).join(', ') || undefined} onPress={() => { setQ(''); setPick('tags'); }} />
              {hideLocated ? null : <Row icon={<MapPin size={19} color={t.ink} />} label="위치" detail={f.located ? (f.located.kind === 'stack' ? f.located.id : get('notebook', f.located.id)?.name) : undefined} onPress={() => { setQ(''); setPick('located'); }} />}
              <Row icon={<Calendar size={19} color={t.ink} />} label="만든 날짜" detail={dateLabel(f.created)} onPress={() => setPick('created')} />
              <Row icon={<CalendarClock size={19} color={t.ink} />} label="수정한 날짜" detail={dateLabel(f.updated)} onPress={() => setPick('updated')} />
              {filterCount(f) ? (
                <Pressable onPress={() => setF(EMPTY_FILTER)} style={st.clear} accessibilityRole="button">
                  <Text style={{ color: t.danger, fontSize: 15 }}>모두 지우기</Text>
                </Pressable>
              ) : null}
            </ScrollView>
          </>
        )}
      </View>
    </Modal>
  );
}

/** 필터가 걸려 있을 때 목록 위 한 줄 */
export function FilterLine({ f, onClear, onOpen }: { f: NoteFilter; onClear(): void; onOpen(): void }) {
  const t = useTheme();
  if (!filterCount(f)) return null;
  return (
    <Pressable onPress={onOpen} style={[st.fline, { backgroundColor: t.accentSoft }]} accessibilityRole="button">
      <Settings2 size={15} color={t.accent} />
      <Text style={{ color: t.accent, fontSize: 13, flex: 1 }}>필터 {filterCount(f)}개 적용 중</Text>
      <Pressable onPress={onClear} hitSlop={8} accessibilityRole="button"><Text style={{ color: t.accent, fontSize: 13, fontWeight: '600' }}>지우기</Text></Pressable>
    </Pressable>
  );
}

const st = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', marginBottom: 6 },
  cell: { width: '50%', height: 76, alignItems: 'center', justifyContent: 'center', gap: 6, borderRadius: 8 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', height: 50 },
  sortRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, height: 50 },
  fRow: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 18, minHeight: 54, borderBottomWidth: StyleSheet.hairlineWidth },
  search: { flexDirection: 'row', alignItems: 'center', marginHorizontal: 16, marginVertical: 8, borderWidth: 2, borderRadius: 8, paddingHorizontal: 12, height: 44, gap: 8 },
  none: { textAlign: 'center', marginTop: 40, fontSize: 15 },
  clear: { padding: 18, alignItems: 'center' },
  fline: { flexDirection: 'row', alignItems: 'center', gap: 8, marginHorizontal: 12, marginTop: 8, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 8 },
});
