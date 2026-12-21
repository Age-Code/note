/**
 * 일기 칸 읽기 전용 줄: 날짜·장소·날씨·함께한 사람·기분.
 * 나와 공유된 일기(남의 노트라 이 기기 저장소의 일기 칸 편집기를 쓸 수 없다)와 일기 링크 화면에서 쓴다.
 */
import type { ReactNode } from 'react';
import { CalendarClock, MapPin, Users } from 'lucide-react';
import { formatDiaryDate, weatherLine, type DiaryInfo } from '../../core/diary';

const MOODS = ['😞', '🙁', '😐', '🙂', '😄'];

export function DiaryLine({ d, className = '', children }: { d: DiaryInfo; className?: string; children?: ReactNode }) {
  return (
    <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-ink-2 ${className}`} aria-label="일기 정보">
      <span className="flex items-center gap-1"><CalendarClock size={13} />{formatDiaryDate(d.occurredAt)}</span>
      {d.placeName && <span className="flex items-center gap-1"><MapPin size={13} />{d.placeName}</span>}
      {d.weather && <span>{weatherLine(d.weather)}</span>}
      {Array.isArray(d.people) && d.people.length > 0 && <span className="flex items-center gap-1"><Users size={13} />{d.people.join(', ')}</span>}
      {d.mood != null && d.mood >= 1 && d.mood <= 5 && <span aria-label={`기분 ${d.mood}`}>{MOODS[d.mood - 1]}</span>}
      {children}
    </div>
  );
}
