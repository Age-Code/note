/**
 * 앱 설정 읽기·저장 (설정 창 src/ui/Settings.tsx 와 따로 둔다: 설정 창은 열 때만 받아 오도록 첫 화면 묶음에서 뺐다).
 */
import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { appSettings, type AppSettings } from '../core/settings';
import { PREF_GUIDS } from '../core/templates';
import { comboFromEvent, type ShortcutId } from '../core/shortcuts';
import { isMac } from '../desktop/platform';
import { db } from '../db/db';
import { repo } from '../db/repo';

export function useAppSettings(): AppSettings {
  const pref = useLiveQuery(() => db.prefs.get(PREF_GUIDS.settings), []);
  return appSettings(pref?.value);
}

export async function saveSettings(patch: (cur: AppSettings) => AppSettings) {
  const cur = appSettings((await db.prefs.get(PREF_GUIDS.settings))?.value);
  await repo.setPref('settings', patch(cur));
}

export type SettingsTab = 'folders' | 'app' | 'templates' | 'calendar' | 'sidebar' | 'editor' | 'notebooks' | 'tasks' | 'security' | 'import' | 'ai' | 'personal' | 'keys' | 'connect' | 'news';

/** 단축키 바꾸기: recording 중이면 다음에 누른 조합을 저장한다 (Esc 취소, Backspace·Delete 끔). 설정 창·단축키 패널이 같이 쓴다 */
export function useShortcutRecorder(recording: ShortcutId | null, setRecording: (v: ShortcutId | null) => void) {
  useEffect(() => {
    if (!recording) return;
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') return setRecording(null);
      if (e.key === 'Backspace' || e.key === 'Delete') {
        void saveSettings((c) => ({ ...c, keys: { ...c.keys, [recording]: '' } }));
        return setRecording(null);
      }
      const combo = comboFromEvent(e, isMac);
      if (!combo) return;
      void saveSettings((c) => ({ ...c, keys: { ...c.keys, [recording]: combo } }));
      setRecording(null);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [recording, setRecording]);
}
