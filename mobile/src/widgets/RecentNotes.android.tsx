/**
 * 홈 화면 위젯 '최근 노트' (Android, expo-widgets + Jetpack Compose Glance).
 * 'widget' 지시어가 붙은 함수는 앱과 따로 돌아서 바깥 변수·훅을 쓸 수 없다 — 값은 모두 props로.
 */
import { Column, Spacer, Text } from '@expo/ui/jetpack-compose';
import { background, fillMaxSize, padding } from '@expo/ui/jetpack-compose/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import { EMPTY_WIDGET, type RecentNotesProps } from './types';

const RecentNotes = (props: RecentNotesProps, env: WidgetEnvironment) => {
  'widget';
  const dark = env.colorScheme === 'dark';
  const ink = dark ? '#f9f8f8' : '#262626';
  const sub = dark ? '#b3b2b1' : '#737373';
  return (
    <Column modifiers={[fillMaxSize(), background(dark ? '#262626' : '#ffffff'), padding(14, 12, 14, 12)]}>
      <Text color="#F2673F" style={{ fontSize: 13, fontWeight: 'bold' }}>{`note · ${props.total}`}</Text>
      {props.notes.length === 0 ? (
        <Text color={sub} style={{ fontSize: 13 }}>노트가 없습니다</Text>
      ) : (
        props.notes.map((n, i) => (
          <Column key={i} modifiers={[padding(0, 6, 0, 0)]}>
            <Text color={ink} maxLines={1} style={{ fontSize: 14, fontWeight: 'bold' }}>{n.title}</Text>
            <Text color={sub} style={{ fontSize: 11 }}>{n.when}</Text>
          </Column>
        ))
      )}
      <Spacer />
    </Column>
  );
};

export default createWidget('RecentNotes', RecentNotes, EMPTY_WIDGET);
