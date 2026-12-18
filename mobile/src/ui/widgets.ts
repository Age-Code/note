/**
 * 내 위젯 구성 (실물 Evernote 휴대폰, 드라이브 보충 기록 316~331).
 * 이 기기 설정 'widgets'에 순서대로 둔다 (실물도 휴대폰 위젯 순서는 데스크톱 홈과 따로 저장).
 * 고정된 노트·필터된 노트는 여러 개 둘 수 있고, 나머지는 하나씩.
 */
import type { NoteFilter } from '@core/noteFilter';
import { getSetting, setSetting } from '../lib/store';

export type WidgetType = 'notes' | 'scratch' | 'captures' | 'pinned' | 'tasks' | 'notebooks' | 'shortcuts' | 'calendar' | 'tags' | 'filtered';

export interface Widget {
  id: string;
  type: WidgetType;
  /** 고정된 노트 */
  note?: string;
  /** 필터된 노트: 이름과 조건 */
  name?: string;
  filter?: NoteFilter;
}

export const WIDGET_LABEL: Record<WidgetType, string> = {
  notes: '노트',
  scratch: '스크래치 패드',
  captures: '최근 캡처한 항목',
  pinned: '고정된 노트',
  tasks: '내 작업',
  notebooks: '노트북',
  shortcuts: '바로가기',
  calendar: '캘린더',
  tags: '태그',
  filtered: '필터된 노트',
};

/** '사용 가능한 위젯' 순서 (실물 그대로) */
export const WIDGET_ORDER: WidgetType[] = ['notes', 'pinned', 'tasks', 'notebooks', 'shortcuts', 'scratch', 'calendar', 'tags', 'filtered', 'captures'];
/** 여러 번 넣을 수 있는 위젯 */
export const MULTI: WidgetType[] = ['pinned', 'filtered'];
/** 연필(설정) 단추가 있는 위젯 */
export const EDITABLE: WidgetType[] = ['pinned', 'filtered'];

export const DEFAULT_WIDGETS: Widget[] = [
  { id: 'notes', type: 'notes' },
  { id: 'scratch', type: 'scratch' },
  { id: 'captures', type: 'captures' },
];

export function getWidgets(): Widget[] {
  const v = getSetting<Widget[]>('widgets');
  return Array.isArray(v) ? v.filter((w) => w && WIDGET_LABEL[w.type]) : DEFAULT_WIDGETS;
}

export function setWidgets(list: Widget[] | null) {
  setSetting('widgets', list);
}

export function updateWidget(id: string, p: Partial<Widget>) {
  setWidgets(getWidgets().map((w) => (w.id === id ? { ...w, ...p } : w)));
}

export function removeWidget(id: string) {
  setWidgets(getWidgets().filter((w) => w.id !== id));
}

/** 지금 목록에 더 넣을 수 있는 위젯 */
export function availableWidgets(list: Widget[]): WidgetType[] {
  return WIDGET_ORDER.filter((ty) => MULTI.includes(ty) || !list.some((w) => w.type === ty));
}

export const newWidget = (type: WidgetType): Widget => ({ id: MULTI.includes(type) ? `${type}-${Date.now().toString(36)}` : type, type });
