/** 일기 사진 모아 보기 (웹 일기 화면의 '사진'): 찾기로 거른 일기의 사진을 세 줄로. 누르면 그 일기가 열린다 */
import { useEffect, useMemo, useState, type ReactElement } from 'react';
import { FlatList, Image, Pressable, StyleSheet, Text, View, type FlatListProps } from 'react-native';
import { ImageOff } from 'lucide-react-native';
import { formatDiaryDate, imageHashes, noteTitle, type DiaryNote } from '@core/diary';
import { blobs } from '../lib/blobs';
import { ensureFile } from '../lib/server';
import { useTheme } from '../lib/theme';
import { openNote } from './kit';

interface Item { hash: string; mime: string; note: DiaryNote }

export function DiaryPhotos({ list, header, pad, scroll }: { list: DiaryNote[]; header: ReactElement; pad: number; scroll: Pick<FlatListProps<Item>, 'onScroll' | 'scrollEventThrottle'> }) {
  const t = useTheme();
  const items = useMemo(() => list.flatMap((note) => {
    const mimes = new Map((note.resources ?? []).map((r) => [r.hash, r.mime]));
    return imageHashes(note.content).map((hash): Item => ({ hash, mime: mimes.get(hash) ?? 'image/jpeg', note }));
  }), [list]);
  return (
    <FlatList
      data={items} numColumns={3} keyExtractor={(i) => `${i.note.guid}|${i.hash}`} keyboardShouldPersistTaps="handled"
      ListHeaderComponent={<>{header}<Text style={[st.count, { color: t.ink3 }]}>{items.length ? `사진 ${items.length}장` : '사진이 든 일기가 없습니다'}</Text></>}
      contentContainerStyle={{ paddingBottom: pad }} columnWrapperStyle={st.line} {...scroll}
      initialNumToRender={18} maxToRenderPerBatch={18} windowSize={7}
      renderItem={({ item }) => <Cell item={item} />}
    />
  );
}

function Cell({ item: { hash, mime, note } }: { item: Item }) {
  const t = useTheme();
  const [state, setState] = useState<'ok' | 'wait' | 'none'>(() => (blobs.has(hash) ? 'ok' : 'wait'));
  // 다른 기기에서 넣은 사진은 보일 때 받아 온다
  useEffect(() => {
    if (blobs.has(hash)) return setState('ok');
    let live = true;
    setState('wait');
    ensureFile(hash, mime).then((ok) => live && setState(ok ? 'ok' : 'none'), () => live && setState('none'));
    return () => { live = false; };
  }, [hash, mime]);
  return (
    <Pressable onPress={() => openNote(note.guid)} accessibilityRole="imagebutton" accessibilityLabel={`사진, ${noteTitle(note)}, ${formatDiaryDate(note.diary.occurredAt, false)}`}
      style={[st.cell, { backgroundColor: t.surface }]}>
      {state === 'ok' ? <Image source={{ uri: blobs.uri(hash).replace('application/octet-stream', mime) }} style={StyleSheet.absoluteFill} resizeMethod="resize" />
        : state === 'none' ? <View style={st.none}><ImageOff size={20} color={t.ink3} /></View> : null}
    </Pressable>
  );
}

const st = StyleSheet.create({
  count: { fontSize: 13, paddingHorizontal: 17, paddingTop: 14, paddingBottom: 8 },
  line: { gap: 2, marginBottom: 2 },
  // 마지막 줄이 한두 장이어도 칸 너비가 같게
  cell: { flex: 1, maxWidth: '33.1%', aspectRatio: 1, overflow: 'hidden' },
  none: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
