/** 공유받은 노트북: 안의 노트 목록, 편집 권한이 있으면 새 노트 (노트북 주인의 계정에 생긴다) */
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { FileText } from 'lucide-react-native';
import { canEdit, PERSON_LABEL, type PersonPermission, type SharedNotebookView } from '@core/sharing';
import { newGuid } from '@core/id';
import { authMessage } from '../../lib/server';
import { shareApi } from '../../lib/share';
import { relDate } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { CountLabel, Empty, Fab, Header } from '../../ui/kit';
import { toast } from '../../ui/dialogs';

export default function SharedNotebookScreen() {
  const { owner, guid } = useLocalSearchParams<{ owner: string; guid: string }>();
  const t = useTheme();
  const [view, setView] = useState<SharedNotebookView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await shareApi.notebook(owner, guid));
      setError(null);
    } catch (e) {
      setError(authMessage(e));
    }
  }, [owner, guid]);
  useFocusEffect(useCallback(() => void load(), [load]));

  const open = (noteGuid: string, fresh = false) =>
    router.push({ pathname: '/shared/note', params: { owner, guid: noteGuid, ...(fresh ? { fresh: '1' } : {}) } });

  const create = async () => {
    try {
      const r = await shareApi.createInNotebook(owner, guid, newGuid());
      open(r.guid, true);
    } catch (e) {
      toast(authMessage(e));
    }
  };

  const perm = view?.permission;
  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title={view?.name ?? '공유받은 노트북'} sub={view ? `${view.ownerEmail} · ${perm === 'owner' ? '소유자' : PERSON_LABEL[perm as PersonPermission]}` : undefined} />
      {error ? (
        <Empty title="노트북을 열 수 없습니다" body={error} />
      ) : !view ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />
      ) : (
        <FlatList
          data={[...view.notes].sort((a, b) => b.updated - a.updated)}
          keyExtractor={(n) => n.guid}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          ListHeaderComponent={view.notes.length ? <CountLabel>{`노트 ${view.notes.length}개`}</CountLabel> : undefined}
          ListEmptyComponent={<Empty icon={<FileText size={40} color={t.ink3} />} title="이 노트북에 노트가 없습니다" />}
          contentContainerStyle={{ paddingBottom: 100 }}
          renderItem={({ item: n }) => (
            <Pressable onPress={() => open(n.guid)} style={({ pressed }) => [s.row, { backgroundColor: pressed ? t.surface : t.panel, borderBottomColor: t.line }]} accessibilityRole="button">
              <Text style={[s.title, { color: t.ink }]} numberOfLines={1}>{n.title || '제목 없음'}</Text>
              {n.snippet ? <Text style={{ color: t.ink2, fontSize: 14, lineHeight: 20 }} numberOfLines={2}>{n.snippet}</Text> : null}
              <Text style={{ color: t.ink3, fontSize: 12 }}>{relDate(n.updated)}</Text>
            </Pressable>
          )}
        />
      )}
      {view && perm && canEdit(perm) ? <Fab onPress={() => void create()} bottom={34} /> : null}
    </View>
  );
}

const s = StyleSheet.create({
  row: { paddingHorizontal: 18, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, gap: 4 },
  title: { fontSize: 16, fontWeight: '600' },
});
