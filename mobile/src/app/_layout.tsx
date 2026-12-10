import '../lib/polyfills';
import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SystemUI from 'expo-system-ui';
import { bootstrap } from '../lib/server';
import { useTheme } from '../lib/theme';
import { DialogHost } from '../ui/dialogs';
import { startNotifications } from '../lib/notify';
import { startAppLock } from '../lib/appLock';
import { AppLockOverlay } from '../ui/LockScreen';

// 화면을 그리기 전에 이 기기의 노트를 읽는다 (동기, 수천 개도 금방)
bootstrap();
startAppLock();

export default function RootLayout() {
  const t = useTheme();
  useEffect(() => startNotifications(), []);
  useEffect(() => {
    void SystemUI.setBackgroundColorAsync(t.panel).catch(() => undefined);
  }, [t.panel]);
  return (
    <SafeAreaProvider>
      <StatusBar style={t.scheme === 'dark' ? 'light' : 'dark'} />
      <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.panel } }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="welcome" options={{ gestureEnabled: false }} />
        <Stack.Screen name="login" />
        <Stack.Screen name="ai-key" />
        <Stack.Screen name="note/[guid]" />
        <Stack.Screen name="task/[guid]" />
        <Stack.Screen name="event/[guid]" />
        <Stack.Screen name="templates" />
        <Stack.Screen name="expo-sharing" options={{ gestureEnabled: false, animation: 'fade' }} />
      </Stack>
      <AppLockOverlay />
      <DialogHost />
    </SafeAreaProvider>
  );
}
