/** '몇 년 전 오늘': 지난해들의 같은 날 쓴 일기 (홈과 일기 화면 위) */
import { useMemo } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { Bell, BellOff, NotebookPen } from 'lucide-react';
import { db } from '../../db/db';
import { imageHashes, isDiary, noteTitle, throwbacks, type DiaryNote } from '../../core/diary';
import { useThumb } from './thumbs';
import { saveSettings, useAppSettings } from '../settingsStore';
import { askNotificationPermission } from '../planner/alerts';
import { useDialogs } from '../dialogs';

export function Cover({ note, className, size = 160 }: { note: DiaryNote; className?: string; size?: number }) {
  const hash = useMemo(() => imageHashes(note.content)[0] ?? null, [note.content]);
  const url = useThumb(hash, size);
  return (
    <span className={`block shrink-0 overflow-hidden bg-surface ${className ?? ''}`}>
      {url ? <img src={url} alt="" className="h-full w-full object-cover" /> : hash ? null : <span className="flex h-full w-full items-center justify-center text-ink-3"><NotebookPen size={16} /></span>}
    </span>
  );
}

/** 추억 알림을 켜고 끄기 (내 모든 기기에 같이 적용. 알림 허용은 기기마다 묻는다) */
export function useMemoryAlerts(): { on: boolean; toggle(): Promise<void> } {
  const { toast } = useDialogs();
  const on = !!useAppSettings().diary?.memories;
  const toggle = async () => {
    try {
      if (!on) await askNotificationPermission().catch(() => undefined);
      await saveSettings((c) => ({ ...c, diary: { ...c.diary, memories: !on } }));
      toast(on ? '몇 년 전 오늘 알림을 껐습니다' : '지난해 같은 날 일기가 있으면 아침 9시에 알려 드립니다');
    } catch (e) { toast(String((e as Error)?.message ?? e)); }
  };
  return { on, toggle };
}

export function MemoriesCard({ list, onOpen, className = '' }: { list: DiaryNote[]; onOpen(guid: string): void; className?: string }) {
  const tb = useMemo(() => throwbacks(list), [list]);
  const alerts = useMemoryAlerts();
  if (!tb.length) return null;
  return (
    <section aria-label="오늘의 추억" className={`rounded-lg border border-accent/30 bg-accent/5 px-3 py-2 ${className}`}>
      <div className="flex items-center gap-2">
        <h2 className="flex-1 text-[12px] font-semibold text-accent">오늘의 추억</h2>
        <button onClick={() => void alerts.toggle()} aria-pressed={alerts.on} title={alerts.on ? '몇 년 전 오늘 알림 끄기' : '이런 날 아침 9시에 알림 받기'}
          className="flex h-6 items-center gap-1 rounded-full px-2 text-[12px] text-ink-2 hover:bg-surface hover:text-ink">
          {alerts.on ? <Bell size={12} /> : <BellOff size={12} />}{alerts.on ? '알림 켜짐' : '알림 받기'}
        </button>
      </div>
      <div className="mt-1 flex gap-2 overflow-x-auto">
        {tb.map(({ years, note }) => (
          <button key={note.guid} onClick={() => onOpen(note.guid)} className="flex shrink-0 items-center gap-2 rounded-md px-1.5 py-1 text-left hover:bg-surface">
            <Cover note={note} className="h-9 w-9 rounded-md" />
            <span><span className="block text-[12.5px] font-medium text-ink">{years}년 전 오늘</span><span className="block max-w-[180px] truncate text-[12px] text-ink-2">{noteTitle(note)}</span></span>
          </button>
        ))}
      </div>
    </section>
  );
}

/** 홈: 오늘의 추억이 있는 날만 위젯 위에 보인다 */
export function HomeMemories({ onOpen }: { onOpen(guid: string): void }) {
  const list = useLiveQuery(async () => (await db.notes.filter((n) => n.active && isDiary(n)).toArray()) as DiaryNote[], []);
  return list ? <MemoriesCard list={list} onOpen={onOpen} className="mb-6 max-w-[1197px]" /> : null;
}
