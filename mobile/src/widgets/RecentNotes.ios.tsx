/**
 * 홈 화면 위젯 '최근 노트' (iOS, expo-widgets + SwiftUI). 누르면 앱이 열린다.
 * 'widget' 지시어가 붙은 함수는 앱과 따로(위젯 런타임에서) 돌아서 바깥 변수·훅을 쓸 수 없다 — 값은 모두 props로.
 */
import { Spacer, Text, VStack } from '@expo/ui/swift-ui';
import { containerBackground, font, foregroundStyle, lineLimit, widgetURL } from '@expo/ui/swift-ui/modifiers';
import { createWidget, type WidgetEnvironment } from 'expo-widgets';
import { EMPTY_WIDGET, type RecentNotesProps } from './types';

const RecentNotes = (props: RecentNotesProps, env: WidgetEnvironment) => {
  'widget';
  const dark = env.colorScheme === 'dark';
  const ink = dark ? '#f9f8f8' : '#262626';
  const sub = dark ? '#b3b2b1' : '#737373';
  const max = env.widgetFamily === 'systemSmall' ? 2 : 4;
  return (
    <VStack alignment="leading" spacing={6} modifiers={[containerBackground(dark ? '#262626' : '#ffffff', 'widget'), widgetURL('note://')]}>
      <Text modifiers={[font({ size: 13, weight: 'bold' }), foregroundStyle('#F2673F')]}>{`note · ${props.total}`}</Text>
      {props.notes.length === 0 ? (
        <Text modifiers={[font({ size: 13 }), foregroundStyle(sub)]}>노트가 없습니다</Text>
      ) : (
        props.notes.slice(0, max).map((n, i) => (
          <VStack key={i} alignment="leading" spacing={0}>
            <Text modifiers={[font({ size: 14, weight: 'semibold' }), foregroundStyle(ink), lineLimit(1)]}>{n.title}</Text>
            <Text modifiers={[font({ size: 11 }), foregroundStyle(sub)]}>{n.when}</Text>
          </VStack>
        ))
      )}
      <Spacer />
    </VStack>
  );
};

export default createWidget('RecentNotes', RecentNotes, EMPTY_WIDGET);
