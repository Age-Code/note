/**
 * 작업·일정·노트 리마인더·몇 년 전 오늘(일기) 알림을 휴대폰에 미리 예약한다 (expo-notifications 로컬 알림, Expo Go에서도 됨).
 * 데이터가 바뀌면 예약을 모두 지우고 앞으로 7일 안의 알림을 다시 건다(iOS는 앱당 64개까지라 50개로 자름).
 * 알림을 누르면 그 작업·일정·노트를 연다.
 */
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { router } from 'expo-router';
import { alertsBetween, memoryAlerts } from '@core/tasks';
import { appSettings } from '@core/settings';
import { all, getPref, onWrite, subscribe } from './store';

const HORIZON = 7 * 86_400_000;
const MAX = 50;
// 몇 년 전 오늘(일기)은 앱을 한동안 안 열어도 오도록 더 멀리, 대신 몇 개만
const MEMORY_HORIZON = 60 * 86_400_000;
const MAX_MEMORIES = 10;
const CHANNEL = 'reminders';
let started = false;
let timer: ReturnType<typeof setTimeout> | null = null;
let lastSig = '';

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false }),
});

export async function askPermission(): Promise<boolean> {
  const cur = await Notifications.getPermissionsAsync();
  if (cur.granted || cur.ios?.status === Notifications.IosAuthorizationStatus.PROVISIONAL) return true;
  if (!cur.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

async function reschedule() {
  const now = Date.now();
  const list = alertsBetween({ tasks: all('task'), events: all('event'), notes: all('note') }, now + 5_000, now + HORIZON).slice(0, MAX);
  if (appSettings(getPref('settings')).diary?.memories) list.push(...memoryAlerts(all('note'), now + 5_000, now + MEMORY_HORIZON).slice(0, MAX_MEMORIES));
  const sig = list.map((a) => `${a.key}|${a.title}|${a.body}`).join('\n');
  if (sig === lastSig) return;
  if (list.length && !(await Notifications.getPermissionsAsync()).granted) return;
  lastSig = sig;
  await Notifications.cancelAllScheduledNotificationsAsync();
  for (const a of list) {
    await Notifications.scheduleNotificationAsync({
      identifier: a.key.replace(/[^a-zA-Z0-9-]/g, '_'),
      content: { title: a.title, body: a.body, data: { kind: a.target.kind, guid: a.target.guid } },
      trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: a.at, ...(Platform.OS === 'android' ? { channelId: CHANNEL } : {}) },
    });
  }
}

const schedule = () => {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => void reschedule().catch(() => undefined), 1500);
};

/** 앱을 켤 때 한 번 부른다 */
export function startNotifications() {
  if (started) return;
  started = true;
  if (Platform.OS === 'android')
    void Notifications.setNotificationChannelAsync(CHANNEL, { name: '작업·일정 알림', importance: Notifications.AndroidImportance.HIGH }).catch(() => undefined);
  Notifications.addNotificationResponseReceivedListener((r) => {
    const d = r.notification.request.content.data as { kind?: string; guid?: string } | undefined;
    if (!d?.guid) return;
    if (d.kind === 'note') router.push({ pathname: '/note/[guid]', params: { guid: d.guid } });
    else if (d.kind === 'task') router.push({ pathname: '/task/[guid]', params: { guid: d.guid } });
    else if (d.kind === 'event') router.push({ pathname: '/event/[guid]', params: { guid: d.guid } });
  });
  onWrite(schedule);
  subscribe(schedule); // 동기화로 받은 변경도
  schedule();
}

/** 알림을 단 순간에: 권한을 묻고 바로 다시 예약 */
export async function remindersChanged() {
  if (await askPermission().catch(() => false)) {
    lastSig = '';
    schedule();
  }
}
