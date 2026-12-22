/**
 * 노트북 탭 (실물 Evernote 휴대폰, 드라이브 기록 72~75·216~217):
 * 머리(프로필 / 검색 · ···) / 'N개의 노트북' / 줄 = 아이콘 + 이름 + 회색 노트 수(기본 노트북은 ★),
 * 스택 줄은 ⌄로 펼치면 안의 노트북이 들여쓰기로. ··· = 새 노트북 · 정렬 기준(제목 · 수정한 날짜 · 만든 날짜).
 */
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { ArrowDown, ArrowUp, Book, BookPlus, ChevronDown, ChevronUp, Layers, MoreHorizontal, Search, Star } from 'lucide-react-native';
import type { Notebook } from '@core/types';
import { activeNotes, all, getSetting, isShortcut, setSetting, useVersion } from '../../lib/store';
import { newNotebookFlow, notebookMenu } from '../../ui/menus';
import { useTheme } from '../../lib/theme';
import { EmptyState, Fab, IconBtn, newNote } from '../../ui/kit';
import { CountLine, TabHeader } from '../../ui/TopBar';
import { sheetView, SheetRow } from '../../ui/dialogs';
import { useHideOnScroll } from '../../ui/nav';

type NbSort = 'title' | 'updated' | 'created';
const NB_SORT: Record<NbSort, string> = { title: '제목', updated: '수정한 날짜', created: '만든 날짜' };

export default function NotebooksTab() {
  const v = useVersion();
  const t = useTheme();
  const hide = useHideOnScroll();
  const sort = getSetting<NbSort>('nbSort') ?? 'title';
  const dir = getSetting<'asc' | 'desc'>('nbSortDir') ?? (sort === 'title' ? 'asc' : 'desc');
  const [open, setOpen] = useState<string[]>(() => getSetting<string[]>('stackOpen') ?? []);
  const toggle = (s: string) => { const next = open.includes(s) ? open.filter((x) => x !== s) : [...open, s]; setOpen(next); setSetting('stackOpen', next); };

  const { rows, counts, total } = useMemo(() => {
    const counts = new Map<string, number>();
    for (const n of activeNotes()) counts.set(n.notebookGuid, (counts.get(n.notebookGuid) ?? 0) + 1);
    const sign = dir === 'asc' ? 1 : -1;
    const cmp = (a: Notebook, b: Notebook) => sign * (sort === 'title' ? a.name.localeCompare(b.name, 'ko') : a[sort] - b[sort]);
    const nbs = all('notebook').sort(cmp);
    const stacks = new Map<string, Notebook[]>();
    type Row = { kind: 'nb'; nb: Notebook } | { kind: 'stack'; name: string; items: Notebook[] };
    const rows: Row[] = [];
    for (const nb of nbs) {
      if (!nb.stack) rows.push({ kind: 'nb', nb });
      else if (stacks.has(nb.stack)) stacks.get(nb.stack)!.push(nb);
      else { const items = [nb]; stacks.set(nb.stack, items); rows.push({ kind: 'stack', name: nb.stack, items }); }
    }
    return { rows, counts, total: nbs.length };
  }, [v, sort, dir]);

  const menu = () => sheetView((close) => <NbMenu close={close} />);
  const row = (nb: Notebook, indent: boolean) => (
    <Pressable key={nb.guid} onPress={() => router.push({ pathname: '/notebook/[guid]', params: { guid: nb.guid } })} onLongPress={() => notebookMenu(nb)}
      accessibilityRole="button" accessibilityLabel={`${nb.name} 노트북, 노트 ${counts.get(nb.guid) ?? 0}개`}
      style={({ pressed }) => [st.row, { paddingLeft: indent ? 34 : 17, borderBottomColor: t.line, backgroundColor: pressed ? t.surface : t.panel }]}>
      <View>
        <Book size={19} color={t.ink} />
        {nb.isDefault ? <Star size={9} color={t.ink} fill={t.ink} style={st.star} /> : null}
      </View>
      <Text style={[st.name, { color: t.ink }]} numberOfLines={1}>{nb.name}</Text>
      <Text style={[st.count, { color: t.ink3 }]}>{counts.get(nb.guid) ?? 0}</Text>
      {isShortcut('notebook', nb.guid) ? <Star size={13} color="#e8b923" fill="#fcda18" /> : null}
    </Pressable>
  );
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <TabHeader
        right={
          <>
            <IconBtn label="검색" onPress={() => router.push('/search')}><Search size={21} color={t.ink} /></IconBtn>
            <IconBtn label="노트북 목록 메뉴" onPress={menu}><MoreHorizontal size={21} color={t.ink} /></IconBtn>
          </>
        }
      />
      <ScrollView contentContainerStyle={{ paddingBottom: 160 }} {...hide}>
        <CountLine>{`${total}개의 노트북`}</CountLine>
        {rows.map((r) =>
          r.kind === 'nb' ? row(r.nb, false) : (
            <View key={`s:${r.name}`}>
              <Pressable onPress={() => toggle(r.name)} accessibilityRole="button" accessibilityState={{ expanded: open.includes(r.name) }} accessibilityLabel={`${r.name} 스택`}
                style={({ pressed }) => [st.row, { paddingLeft: 17, borderBottomColor: t.line, backgroundColor: pressed ? t.surface : t.panel }]}>
                <Layers size={19} color={t.ink} />
                <Text style={[st.name, { color: t.ink }]} numberOfLines={1}>{r.name}</Text>
                <Text style={[st.count, { color: t.ink3 }]}>{r.items.length}</Text>
                <View style={{ flex: 1 }} />
                {open.includes(r.name) ? <ChevronUp size={19} color={t.ink2} /> : <ChevronDown size={19} color={t.ink2} />}
              </Pressable>
              {open.includes(r.name) ? r.items.map((nb) => row(nb, true)) : null}
            </View>
          ),
        )}
        {!total ? <EmptyState title="노트북이 없습니다" action="노트북 만들기" onAction={newNotebookFlow} /> : null}
      </ScrollView>
      <Fab onPress={() => newNote()} />
    </View>
  );
}

function NbMenu({ close }: { close(): void }) {
  const t = useTheme();
  const [openSort, setOpenSort] = useState(false);
  const [sort, setSortS] = useState<NbSort>(getSetting<NbSort>('nbSort') ?? 'title');
  const [dir, setDirS] = useState<'asc' | 'desc'>(getSetting<'asc' | 'desc'>('nbSortDir') ?? (sort === 'title' ? 'asc' : 'desc'));
  const pick = (k: NbSort) => {
    if (k === sort) { const d = dir === 'asc' ? 'desc' : 'asc'; setDirS(d); setSetting('nbSortDir', d); }
    else { const d = k === 'title' ? 'asc' : 'desc'; setSortS(k); setDirS(d); setSetting('nbSort', k === 'title' ? null : k); setSetting('nbSortDir', null); }
  };
  return (
    <View>
      <SheetRow item={{ label: '새 노트북', icon: <BookPlus size={19} color={t.ink} />, onPress: () => {} }} onPress={() => { close(); setTimeout(newNotebookFlow, 250); }} />
      <SheetRow item={{ label: '정렬 기준', icon: <ArrowDown size={19} color={t.accent} />, detail: openSort ? undefined : NB_SORT[sort], onPress: () => {} }} onPress={() => setOpenSort(!openSort)} />
      {openSort ? (Object.keys(NB_SORT) as NbSort[]).map((k) => (
        <Pressable key={k} onPress={() => pick(k)} style={st.sortRow} accessibilityRole="radio" accessibilityState={{ selected: k === sort }}>
          <Text style={{ flex: 1, fontSize: 16, color: k === sort ? t.accent : t.ink }}>{NB_SORT[k]}</Text>
          {k === sort ? (dir === 'asc' ? <ArrowUp size={19} color={t.accent} /> : <ArrowDown size={19} color={t.accent} />) : null}
        </Pressable>
      )) : null}
    </View>
  );
}

const st = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingRight: 17, minHeight: 52, borderBottomWidth: StyleSheet.hairlineWidth },
  name: { fontSize: 16, flexShrink: 1 },
  count: { fontSize: 14 },
  star: { position: 'absolute', right: -4, bottom: -3 },
  sortRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, height: 50 },
});
