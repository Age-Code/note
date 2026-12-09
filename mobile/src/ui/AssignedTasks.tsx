/** 남이 나에게 맡긴 작업 (서버에서 읽고, 끝냄 표시만 한다) */
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, Text, View } from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { Check, UserRound } from 'lucide-react-native';
import { completionPatch, dueLabel } from '@core/tasks';
import type { AssignedTask } from '@core/assign';
import type { Task } from '@core/types';
import { authMessage, getSession } from '../lib/server';
import { assignApi } from '../lib/share';
import { useTheme } from '../lib/theme';
import { toast } from './dialogs';
import { Empty } from './kit';
import { s } from './planner';

export function AssignedTasks() {
  const t = useTheme();
  const [items, setItems] = useState<AssignedTask[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async () => {
    try {
      setItems(await assignApi.assignedToMe());
      setError(null);
    } catch (e) {
      setError(authMessage(e));
    }
  }, []);
  useFocusEffect(useCallback(() => void load(), [load]));

  const toggle = async (x: AssignedTask) => {
    const done = !x.completed;
    const p = completionPatch({ due: x.due, dueAllDay: x.dueAllDay, repeat: x.repeat } as Task, done);
    try {
      await assignApi.complete(x.owner, x.guid, done, done && x.repeat && p.due != null ? p.due : null);
      await load();
    } catch (e) {
      toast(authMessage(e));
    }
  };

  if (error) return <Empty icon={<UserRound size={40} color={t.ink3} />} title="불러오지 못했습니다" body={error} />;
  if (!items) return <ActivityIndicator style={{ marginTop: 40 }} color={t.accent} />;
  const now = Date.now();
  return (
    <FlatList
      data={items}
      keyExtractor={(x) => `${x.owner}/${x.guid}`}
      contentContainerStyle={{ paddingBottom: 110 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} />}
      ListEmptyComponent={<Empty icon={<UserRound size={40} color={t.ink3} />} title="맡겨진 작업이 없습니다" body={`다른 사람이 ${getSession()?.user.email ?? '내 이메일'} 주소로 작업을 맡기면 여기에 보입니다.`} />}
      renderItem={({ item: x }) => {
        const done = !!x.completed;
        return (
          <View style={[s.row, { borderBottomColor: t.line }]}>
            <Pressable onPress={() => void toggle(x)} hitSlop={8} accessibilityRole="checkbox" accessibilityState={{ checked: done }} accessibilityLabel={done ? `'${x.title}' 완료 취소` : `'${x.title}' 완료`}
              style={{ width: 22, height: 22, borderRadius: 11, borderWidth: 1.5, borderColor: done ? t.task : t.ink3, backgroundColor: done ? t.task : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
              {done ? <Check size={14} color="#fff" strokeWidth={3} /> : null}
            </Pressable>
            <Pressable style={{ flex: 1, gap: 3 }} onPress={() => (x.note ? router.push({ pathname: '/shared/note', params: { owner: x.owner, guid: x.note.guid } }) : undefined)}>
              <Text style={[s.title, { color: done ? t.ink3 : t.ink, textDecorationLine: done ? 'line-through' : 'none' }]} numberOfLines={2}>{x.title || '제목 없는 작업'}</Text>
              <Text style={[s.metaText, { color: t.ink2 }]} numberOfLines={1}>
                {x.ownerEmail} 님이 맡김
                {x.due != null ? <Text style={{ color: !done && x.due < now ? t.danger : t.ink2 }}> · {dueLabel({ due: x.due, dueAllDay: x.dueAllDay })}</Text> : null}
                {x.note ? ` · ${x.note.title}` : ''}
              </Text>
            </Pressable>
          </View>
        );
      }}
    />
  );
}
