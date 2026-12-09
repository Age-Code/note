import { Platform } from 'react-native';
import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/tabs';
import { BookOpen, CheckCircle2, FileText, House, MoreHorizontal } from 'lucide-react-native';
import { getMode } from '../../lib/server';
import { useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';

/**
 * 아래 내비바: 홈 · 노트 · 작업 · 노트북 · 더보기 — 웹 사이드바(홈 → 노트 → 작업 → 노트북)와
 * 실제 Evernote 휴대폰 앱 구성(홈 탭 + 위쪽 검색 막대)에 맞춤. 검색은 탭에서 빼고 홈·노트 위쪽에서 연다.
 */
export default function TabsLayout() {
  useVersion();
  const t = useTheme();
  if (!getMode()) return <Redirect href="/welcome" />;
  return (
    <Tabs
      backBehavior="history"
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.primary,
        tabBarInactiveTintColor: t.ink2,
        tabBarStyle: { backgroundColor: t.tabBar, borderTopColor: t.line, ...(Platform.OS === 'web' ? { height: 58, paddingBottom: 6 } : null) },
        tabBarLabelStyle: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
        sceneStyle: { backgroundColor: t.panel },
      }}
    >
      <Tabs.Screen name="index" options={{ title: '홈', tabBarIcon: ({ color, size }) => <House color={color} size={size} /> }} />
      <Tabs.Screen name="notes" options={{ title: '노트', tabBarIcon: ({ color, size }) => <FileText color={color} size={size} /> }} />
      <Tabs.Screen name="tasks" options={{ title: '작업', tabBarIcon: ({ color, size }) => <CheckCircle2 color={color} size={size} /> }} />
      <Tabs.Screen name="notebooks" options={{ title: '노트북', tabBarIcon: ({ color, size }) => <BookOpen color={color} size={size} /> }} />
      <Tabs.Screen name="more" options={{ title: '더보기', tabBarIcon: ({ color, size }) => <MoreHorizontal color={color} size={size} /> }} />
    </Tabs>
  );
}
