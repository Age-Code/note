/** 나와 공유됨 (명세 ③ §6, 휴대폰): 다른 사람이 나를 초대한 노트북·노트. 서버에서 바로 읽는다(온라인 전용). */
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Book, FileText, Users } from 'lucide-react-native';
import { PERSON_LABEL, type SharedListItem, type SharedNotebookItem } from '@core/sharing';
import { authMessage, getSession } from '../../lib/server';
import { online, shareApi } from '../../lib/share';
import { relDate } from '../../lib/format';
import { useTheme } from '../../lib/theme';
import { Empty, Header, Section } from '../../ui/kit';

type Row = { kind: 'section'; title: string } | { kind: 'notebook'; item: SharedNotebookItem } | { kind: 'note'; item: SharedListItem };

export default function SharedWithMe() {
  const t = useTheme();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    if (!online()) return setError('서버에 로그인하면 다른 사람이 공유한 노트가 여기에 보입니다.');
    try {
      const [notebooks, notes] = await Promise.all([shareApi.notebooksWithMe(), shareApi.sharedWithMe()]);
      const out: Row[] = [];
      if (notebooks.length) out.push({ kind: 'section', title: `노트북 ${notebooks.length}개` }, ...notebooks.map((item) => ({ kind: 'notebook' as const, item })));
      if (notes.length) out.push({ kind: 'section', title: `노트 ${notes.length}개` }, ...notes.sort((a, b) => b.updated - a.updated).map((item) => ({ kind: 'note' as const, item })));
      setRows(out);
      setError(null);
    } catch (e) {
      setError(authMessage(e));
    }
  }, []);

  // 돌아올 때마다 새로 (다른 사람이 고쳤을 수 있음)
  useFocusEffect(useCallback(() => void load(), [load]));

  return (
    <View style={{ flex: 1, backgroundColor: t.panel }}>
      <Header back title="나와 공유됨" />
      {error ? (
        <Empty icon={<Users size={40} color={t.ink3} />} title="공유된 노트를 불러오지 못했습니다" body={error} />
      ) : !rows ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />
      ) : (
        <FlatList
          data={rows}
          keyExtractor={(r, i) => (r.kind === 'section' ? `s${i}` : `${r.kind}:${r.item.owner}:${r.item.guid}`)}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          ListEmptyComponent={
            <Empty
              icon={<Users size={40} color={t.ink3} />}
              title="아직 공유받은 노트가 없습니다"
              body={
                // 서버는 이메일을 확인하지 않은 계정에는 빈 목록을 준다(웹 SharedNotes와 같은 안내)
                getSession()?.user.emailConfirmed === false
                  ? `${getSession()?.user.email} 이메일을 확인해야 공유받은 노트가 보입니다. 받은 편지함의 확인 메일을 열어 주세요.`
                  : `다른 사람이 ${getSession()?.user.email ?? '내 이메일'} 주소로 노트나 노트북을 공유하면 여기에 보입니다.`
              }
            />
          }
          renderItem={({ item: r }) => {
            if (r.kind === 'section') return <Section title={r.title} />;
            const nb = r.kind === 'notebook';
            const it = r.item;
            return (
              <Pressable
                onPress={() =>
                  nb
                    ? router.push({ pathname: '/shared/notebook', params: { owner: it.owner, guid: it.guid } })
                    : router.push({ pathname: '/shared/note', params: { owner: it.owner, guid: it.guid } })
                }
                style={({ pressed }) => [s.row, { backgroundColor: pressed ? t.surface : t.panel, borderBottomColor: t.line }]}
                accessibilityRole="button"
              >
                <View style={s.icon}>{nb ? <Book size={18} color={t.accent} /> : <FileText size={18} color={t.accent} />}</View>
                <View style={{ flex: 1, gap: 3 }}>
                  <Text style={[s.title, { color: t.ink }]} numberOfLines={1}>{nb ? (it as SharedNotebookItem).name : (it as SharedListItem).title || '제목 없음'}</Text>
                  {!nb && (it as SharedListItem).snippet ? <Text style={{ color: t.ink2, fontSize: 14, lineHeight: 20 }} numberOfLines={2}>{(it as SharedListItem).snippet}</Text> : null}
                  <Text style={{ color: t.ink3, fontSize: 12 }} numberOfLines={1}>
                    {it.ownerEmail} · {PERSON_LABEL[it.permission]}{!nb ? ` · ${relDate((it as SharedListItem).updated)}` : ''}
                  </Text>
                </View>
              </Pressable>
            );
          }}
        />
      )}
    </View>
  );
}

const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-start', paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { width: 34, paddingTop: 2 },
  title: { fontSize: 16, fontWeight: '600' },
});
