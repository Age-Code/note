/**
 * 알림 울리기: 작업 알림, 일정 알림, 노트 리마인더, 몇 년 전 오늘(일기, 켰을 때).
 * 앱이 열려 있는 동안 30초마다 확인한다. 데스크톱은 운영체제 알림(tauri-plugin-notification),
 * 웹은 브라우저 알림(허용했을 때)과 앱 안 토스트. 휴대폰은 mobile/에서 미리 예약한다.
 * 앱을 닫아 둔 사이에 지난 알림은 10분 안의 것만 늦게라도 알린다(한꺼번에 쏟아지지 않게).
 */
import { useEffect, useRef } from 'react';
import { db } from '../../db/db';
import { alertsBetween, memoryAlerts, startOfDay, type Alert } from '../../core/tasks';
import { appSettings } from '../../core/settings';
import { PREF_GUIDS } from '../../core/templates';
import { isDesktop } from '../../desktop/platform';

const CHECK_MS = 30_000;
const LATE_MS = 10 * 60_000;
const KEY_LAST = 'sn.alerts.last';
const KEY_FIRED = 'sn.alerts.fired';

function loadFired(): string[] {
  try {
    return JSON.parse(localStorage.getItem(KEY_FIRED) ?? '[]') as string[];
  } catch {
    return [];
  }
}

/** 브라우저 알림 권한 묻기 (사용자가 알림을 단 순간에 부른다) */
export async function askNotificationPermission(): Promise<void> {
  if (isDesktop) {
    const n = await import('@tauri-apps/plugin-notification').catch(() => null);
    if (n && !(await n.isPermissionGranted())) await n.requestPermission();
    return;
  }
  if (typeof Notification !== 'undefined' && Notification.permission === 'default') await Notification.requestPermission().catch(() => undefined);
}

async function systemNotify(a: Alert, onClick: () => void): Promise<boolean> {
  if (isDesktop) {
    const n = await import('@tauri-apps/plugin-notification').catch(() => null);
    if (!n || !(await n.isPermissionGranted())) return false;
    n.sendNotification({ title: a.title, body: a.body });
    return true;
  }
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  const n = new Notification(a.title, { body: a.body, tag: a.key, icon: '/logo.svg' });
  n.onclick = () => {
    window.focus();
    onClick();
    n.close();
  };
  return true;
}

/** 지금까지 울릴 알림을 찾는다 (테스트하기 쉽게 따로 뺐다) */
export async function dueAlerts(now: number, last: number, fired: Set<string>): Promise<Alert[]> {
  const from = Math.max(last, now - LATE_MS);
  if (from > now) return [];
  const [tasks, events, notes] = await Promise.all([db.tasks.toArray(), db.events.toArray(), db.notes.toArray()]);
  const list = alertsBetween({ tasks, events, notes }, from, now);
  // 몇 년 전 오늘은 급하지 않아, 아침 9시에 앱이 닫혀 있었어도 그날 처음 열 때 알린다
  if (appSettings((await db.prefs.get(PREF_GUIDS.settings))?.value).diary?.memories) list.push(...memoryAlerts(notes, Math.max(last, startOfDay(now)), now));
  return list.filter((a) => !fired.has(a.key));
}

/**
 * 메인 창에서 한 번만 쓴다. show: 앱 안 토스트(열기 버튼으로 대상 열기)
 */
export function useAlerts(show: (a: Alert) => void, open: (a: Alert) => void) {
  const latest = useRef({ show, open });
  latest.current = { show, open };
  useEffect(() => {
    let stopped = false;
    const check = async () => {
      const now = Date.now();
      const last = Number(localStorage.getItem(KEY_LAST)) || now - CHECK_MS;
      const firedList = loadFired();
      const fired = new Set(firedList);
      const list = await dueAlerts(now, last, fired).catch(() => []);
      if (stopped) return;
      localStorage.setItem(KEY_LAST, String(now));
      if (!list.length) return;
      for (const a of list) {
        firedList.push(a.key);
        const sys = await systemNotify(a, () => latest.current.open(a)).catch(() => false);
        // 운영체제 알림을 못 띄웠거나 창을 보고 있으면 앱 안에도 보여 준다
        if (!sys || document.visibilityState === 'visible') latest.current.show(a);
      }
      localStorage.setItem(KEY_FIRED, JSON.stringify(firedList.slice(-500)));
    };
    void check();
    const t = setInterval(check, CHECK_MS);
    return () => {
      stopped = true;
      clearInterval(t);
    };
  }, []);
}
