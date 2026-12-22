/** 첨부 모아 보기: 모든 노트의 이미지·PDF·문서·소리. 종류로 거르고, 누르면 그 노트를 연다. */
import { noteTitle } from '@core/diary';
import { useMemo, useState } from 'react';
import { FlatList, Image, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { File as FileIcon, FileText, Image as ImageIcon, Music, Paperclip } from 'lucide-react-native';
import { fileKind, formatSize, type FileKind, type ResourceRef } from '@core/files';
import { activeNotes, useVersion } from '../lib/store';
import { blobs } from '../lib/blobs';
import { relDate } from '../lib/format';
import { useTheme } from '../lib/theme';
import { Empty, Header, openNote } from '../ui/kit';

type Kind = 'all' | FileKind;
const KINDS: { id: Kind; label: string }[] = [
  { id: 'all', label: '전체' },
  { id: 'image', label: '이미지' },
  { id: 'pdf', label: 'PDF' },
  { id: 'doc', label: '문서' },
  { id: 'audio', label: '소리·영상' },
  { id: 'other', label: '기타' },
];

interface Item { r: ResourceRef; guid: string; title: string; updated: number }

export default function FilesScreen() {
  const v = useVersion();
  const t = useTheme();
  const [kind, setKind] = useState<Kind>('all');
  const all = useMemo<Item[]>(() => {
    const out: Item[] = [];
    for (const n of activeNotes().sort((a, b) => b.updated - a.updated)) {
      const seen = new Set<string>();
      for (const r of n.resources ?? []) {
        if (seen.has(r.hash)) continue;
        seen.add(r.hash);
        out.push({ r, guid: n.guid, title: noteTitle(n), updated: n.updated });
      }
    }
    return out;
  }, [v]);
  const shown = kind === 'all' ? all : all.filter((i) => fileKind(i.r.mime) === kind);
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="첨부" sub={`${all.length}개`} />
      <View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.chips}>
          {KINDS.map((k) => {
            const n = k.id === 'all' ? all.length : all.filter((i) => fileKind(i.r.mime) === k.id).length;
            const on = kind === k.id;
            return (
              <Pressable key={k.id} accessibilityRole="tab" accessibilityState={{ selected: on }} onPress={() => setKind(k.id)} style={[s.chip, { borderColor: t.line, backgroundColor: on ? t.primary : 'transparent' }]}>
                <Text style={{ color: on ? '#141414' : t.ink2, fontWeight: on ? '600' : '400', fontSize: 13 }}>{k.label}{n ? ` ${n}` : ''}</Text>
              </Pressable>
            );
          })}
        </ScrollView>
      </View>
      <FlatList
        data={shown}
        keyExtractor={(i) => `${i.guid}|${i.r.hash}`}
        ListEmptyComponent={<Empty icon={<Paperclip size={40} color={t.ink3} />} title={all.length ? '맞는 첨부가 없습니다' : '첨부가 없습니다'} body="노트에 사진이나 파일을 넣으면 여기에 모입니다" />}
        renderItem={({ item: i }) => {
          const k = fileKind(i.r.mime);
          const Icon = k === 'image' ? ImageIcon : k === 'pdf' || k === 'doc' ? FileText : k === 'audio' ? Music : FileIcon;
          const thumb = k === 'image' && blobs.has(i.r.hash) ? blobs.uri(i.r.hash) : null;
          return (
            <Pressable onPress={() => openNote(i.guid)} accessibilityRole="button" accessibilityLabel={`${i.r.fileName || '파일'}, ${i.title}`} style={({ pressed }) => [s.row, { borderBottomColor: t.line, backgroundColor: pressed ? t.chip : 'transparent' }]}>
              <View style={[s.icon, { backgroundColor: t.chip }]}>
                {thumb ? <Image source={{ uri: thumb }} style={s.thumb} /> : <Icon size={20} color={t.ink2} />}
              </View>
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: t.ink, fontSize: 15 }}>{i.r.fileName || (k === 'image' ? '이미지' : '파일')}</Text>
                <Text numberOfLines={1} style={{ color: t.ink3, fontSize: 12, marginTop: 2 }}>{i.title} · {relDate(i.updated)} · {formatSize(i.r.size)}</Text>
              </View>
            </Pressable>
          );
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  chips: { paddingHorizontal: 12, paddingVertical: 10, gap: 6 },
  chip: { height: 32, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { width: 44, height: 44, borderRadius: 8, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  thumb: { width: 44, height: 44 },
});
