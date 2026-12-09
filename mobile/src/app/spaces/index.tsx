/** 스페이스 목록 (휴대폰): 내가 만들었거나 초대받은 같이 쓰는 공간. 서버에서 바로 읽는다(온라인 전용). */
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Boxes, Plus } from 'lucide-react-native';
import { SPACE_ROLE_LABEL, type SpaceSummary } from '@core/spaces';
import { authMessage } from '../../lib/server';
import { online, spacesApi } from '../../lib/share';
import { useTheme } from '../../lib/theme';
import { prompt, toast } from '../../ui/dialogs';
import { Empty, Header, IconBtn, ListRow } from '../../ui/kit';

export default function Spaces() {
  const t = useTheme();
  const [list, setList] = useState<SpaceSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    if (!online()) return setError('서버에 로그인하면 스페이스를 쓸 수 있습니다.');
    try {
      setList(await spacesApi.list());
      setError(null);
    } catch (e) {
      setError(authMessage(e));
    }
  }, []);
  useFocusEffect(useCallback(() => void load(), [load]));

  const create = async () => {
    const name = await prompt({ title: '새 스페이스', placeholder: '이름 (예: 우리 팀, 가족 여행)', ok: '만들기' });
    if (!name) return;
    try {
      const s = await spacesApi.create(name);
      router.push({ pathname: '/spaces/[id]', params: { id: s.id } });
    } catch (e) {
      toast(authMessage(e));
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.app }}>
      <Header back title="스페이스" right={online() ? <IconBtn label="새 스페이스" onPress={create}><Plus size={22} color={t.ink2} /></IconBtn> : undefined} />
      {error ? (
        <Empty icon={<Boxes size={40} color={t.ink3} />} title="스페이스를 불러오지 못했습니다" body={error} />
      ) : !list ? (
        <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />
      ) : (
        <FlatList
          data={list}
          keyExtractor={(s) => s.id}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
          ListEmptyComponent={<Empty icon={<Boxes size={40} color={t.ink3} />} title="스페이스가 없습니다" body="스페이스는 여러 사람이 같이 쓰는 공간입니다. + 로 만들고 노트북을 넣은 뒤 사람을 초대하세요." />}
          renderItem={({ item: s }) => (
            <ListRow
              icon={<Boxes size={18} color={t.accent} />}
              label={s.name}
              detail={`${SPACE_ROLE_LABEL[s.role]} · 멤버 ${s.members} · 노트북 ${s.notebooks}`}
              onPress={() => router.push({ pathname: '/spaces/[id]', params: { id: s.id } })}
            />
          )}
        />
      )}
    </View>
  );
}
