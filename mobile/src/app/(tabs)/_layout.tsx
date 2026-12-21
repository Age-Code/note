import { useEffect } from 'react';
import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/tabs';
import { getMode } from '../../lib/server';
import { useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';
import { FloatingTabBar, getStartPage, openSection } from '../../ui/nav';

let started = false;

/**
 * 아래 내비게이션: 실물 Evernote 휴대폰 앱처럼 떠 있는 캡슐(탭 3칸 + 더보기)과 검은 원 AI 버튼 (ui/nav.tsx).
 * 탭 칸에 둘 수 있는 섹션은 모두 여기 화면으로 두고, 캡슐에 무엇을 보일지는 설정 → 내비게이션에서 고른다.
 */
export default function TabsLayout() {
  useVersion();
  const t = useTheme();
  const mode = getMode();
  // 설정 → 내비게이션 → 기본 시작 페이지 (앱을 처음 열 때 한 번)
  useEffect(() => {
    if (!mode || started) return;
    started = true;
    const start = getStartPage();
    if (start !== 'home') setTimeout(() => openSection(start), 0);
  }, [mode]);
  // 처음 실행: 기본 서버(DEFAULT_SERVER_URL)의 로그인 화면으로 바로 간다.
  if (!mode) return <Redirect href="/login" />;
  return (
    <Tabs
      backBehavior="history"
      tabBar={(props) => <FloatingTabBar {...(props as unknown as Parameters<typeof FloatingTabBar>[0])} />}
      screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: t.panel } }}
    >
      <Tabs.Screen name="index" options={{ title: '홈' }} />
      <Tabs.Screen name="notes" options={{ title: '노트' }} />
      <Tabs.Screen name="notebooks" options={{ title: '노트북' }} />
      <Tabs.Screen name="shortcuts" options={{ title: '바로가기' }} />
      <Tabs.Screen name="tasks" options={{ title: '작업' }} />
      <Tabs.Screen name="calendar" options={{ title: '캘린더' }} />
      <Tabs.Screen name="diary" options={{ title: '일기' }} />
      <Tabs.Screen name="tags" options={{ title: '태그' }} />
      <Tabs.Screen name="widgets" options={{ title: '내 위젯' }} />
    </Tabs>
  );
}
