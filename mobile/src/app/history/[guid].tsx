/**
 * 노트 기록 (휴대폰): 서버에 남은 이전 버전 목록(최신 순). 하나를 누르면 미리보기·되돌리기 화면으로.
 * 서버는 노트를 덮어쓸 때 이전 내용을 10분 간격으로 남긴다(server/app/versions.py).
 */
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { History } from 'lucide-react-native';
import type { VersionItem } from '@core/history';
import { authMessage } from '../../lib/server';
import { historyApi } from '../../lib/share';
import { useTheme } from '../../lib/theme';
import { versionWhen } from '../../lib/format';
import { Empty, Header } from '../../ui/kit';

export default function HistoryScreen() {
  const params = useLocalSearchParams<{ guid: string; owner: string; shared?: string; editable?: string }>();
  const t = useTheme();
  const [items, setItems] = useState<VersionItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    historyApi.list(params.owner, params.guid).then(setItems, (e) => {
      // 아직 서버에 올라가지 않은 새 노트는 기록이 없다
      if ((e as { status?: number }).status === 403 || (e as { status?: number }).status === 404) setItems([]);
      else setError(authMessage(e));
    });
  }, [params.owner, params.guid]);

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="노트 기록" sub={items?.length ? `이전 버전 ${items.length}개` : undefined} />
      {error ? (
        <Empty title="기록을 불러오지 못했습니다" body={error} />
      ) : !items ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(v) => String(v.id)}
          ListEmptyComponent={<Empty icon={<History size={40} color={t.ink3} />} title="아직 이전 버전이 없습니다" body="노트를 고쳐 서버와 동기화하면, 고치기 전 내용이 10분 간격으로 여기에 남습니다." />}
          renderItem={({ item: v, index }) => (
            <Pressable
              onPress={() => router.push({ pathname: '/history/version', params: { ...params, id: String(v.id) } })}
              style={({ pressed }) => [s.row, { backgroundColor: pressed ? t.surface : t.panel, borderBottomColor: t.line }]}
              accessibilityRole="button"
            >
              <Text style={[s.when, { color: t.ink }]}>{versionWhen(v.updated ?? v.savedAt)}{index === 0 ? '  · 가장 최근' : ''}</Text>
              <Text style={{ color: t.ink2, fontSize: 13 }} numberOfLines={1}>{v.title || '제목 없음'} · {v.contentLength.toLocaleString('ko-KR')}자</Text>
            </Pressable>
          )}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  row: { paddingHorizontal: 18, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth, gap: 3 },
  when: { fontSize: 15, fontWeight: '600' },
});
