import { Platform } from 'react-native';
import { Redirect } from 'expo-router';
import { Tabs } from 'expo-router/tabs';
import { BookOpen, CheckCircle2, FileText, MoreHorizontal, Search } from 'lucide-react-native';
import { getMode } from '../../lib/server';
import { useVersion } from '../../lib/store';
import { useTheme } from '../../lib/theme';

/** 아래 내비바: 노트 · 작업 · 노트북 · 검색 · 더보기 (명세 ⑤ 휴대폰 기본 구성 + 2단계 작업 탭) */
export default function TabsLayout() {
  useVersion();
  const t = useTheme();
  if (!getMode()) return <Redirect href="/welcome" />;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: t.primary,
        tabBarInactiveTintColor: t.ink2,
        tabBarStyle: { backgroundColor: t.tabBar, borderTopColor: t.line, ...(Platform.OS === 'web' ? { height: 58, paddingBottom: 6 } : null) },
        tabBarLabelStyle: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
        sceneStyle: { backgroundColor: t.panel },
      }}
    >
      <Tabs.Screen name="index" options={{ title: '노트', tabBarIcon: ({ color, size }) => <FileText color={color} size={size} /> }} />
      <Tabs.Screen name="tasks" options={{ title: '작업', tabBarIcon: ({ color, size }) => <CheckCircle2 color={color} size={size} /> }} />
      <Tabs.Screen name="notebooks" options={{ title: '노트북', tabBarIcon: ({ color, size }) => <BookOpen color={color} size={size} /> }} />
      <Tabs.Screen name="search" options={{ title: '검색', tabBarIcon: ({ color, size }) => <Search color={color} size={size} /> }} />
      <Tabs.Screen name="more" options={{ title: '더보기', tabBarIcon: ({ color, size }) => <MoreHorizontal color={color} size={size} /> }} />
    </Tabs>
  );
}
