/**
 * 홈 대시보드 위젯 배치 (명세 ③ §4 홈 대시보드, 00 '홈 대시보드(위젯)').
 * 배치는 공용 설정(pref 'home')으로 동기화한다. 화면과 무관한 순수 함수.
 */
import { newGuid } from './id';

export type WidgetType = 'notes' | 'scratch' | 'daily' | 'pinned' | 'tasks' | 'calendar' | 'shortcuts' | 'tags' | 'notebooks' | 'captured' | 'filtered';

export type WidgetSize = 's' | 'm' | 'l';
export type CapturedKind = 'web' | 'image' | 'doc' | 'audio' | 'mail';
/** 위젯 크기 (옛 wide는 두 칸) */
export const widgetSize = (w: Widget): WidgetSize => w.size ?? (w.wide ? 'm' : 's');
export const SIZE_SPAN: Record<WidgetSize, number> = { s: 1, m: 2, l: 3 };

export interface Widget {
  id: string;
  type: WidgetType;
  /** 두 칸 너비 (옛 값, size가 없을 때만 본다) */
  wide?: boolean;
  /** 크기: s 한 칸 · m 두 칸 · l 세 칸 (Evernote 'Widget Size') */
  size?: WidgetSize;
  /** captured: 보여 줄 종류 */
  kind?: CapturedKind;
  /** pinned: 고정한 노트 */
  noteGuid?: string | null;
  /** filtered: 검색 조건과 제목 */
  query?: string;
  name?: string;
}

export interface HomeLayout {
  widgets: Widget[];
  /** 홈 위쪽 배경 (HOME_BACKGROUNDS의 id, 없으면 배경 없음) */
  background?: string;
}

/** 홈 배경: 가벼운 CSS 그라데이션만 (그림 파일 없음) */
export const HOME_BACKGROUNDS: { id: string; label: string; css: string }[] = [
  { id: 'coral', label: '노을', css: 'linear-gradient(120deg,#f2673f 0%,#f7a76c 55%,#fbd38d 100%)' },
  { id: 'teal', label: '바다', css: 'linear-gradient(120deg,#1f7a8c 0%,#2fa4b8 50%,#8fd3dc 100%)' },
  { id: 'forest', label: '숲', css: 'linear-gradient(120deg,#2f5d3a 0%,#4f8a5b 55%,#a7c98f 100%)' },
  { id: 'night', label: '밤하늘', css: 'radial-gradient(circle at 80% 20%,#5b5fc7 0%,transparent 45%),linear-gradient(120deg,#141a33 0%,#2a2f5a 100%)' },
  { id: 'dawn', label: '새벽', css: 'linear-gradient(120deg,#a18cd1 0%,#fbc2eb 100%)' },
  { id: 'paper', label: '종이', css: 'repeating-linear-gradient(0deg,transparent 0 23px,rgba(120,120,120,.12) 23px 24px),#f6f1e7' },
];
/** 배경 바꾸기 (id가 없거나 모르면 배경 없음) */
export const setBackground = (layout: HomeLayout, id: string | null): HomeLayout => {
  const { background: _old, ...rest } = layout;
  return homeBackground(id ?? undefined) ? { ...rest, background: id! } : rest;
};
export const homeBackground = (id?: string) => HOME_BACKGROUNDS.find((b) => b.id === id);

export const WIDGET_INFO: Record<WidgetType, { label: string; description: string; multiple?: boolean }> = {
  notes: { label: '노트', description: '최근 고친 노트·최근 만든 노트' },
  scratch: { label: '스크래치 패드', description: '바로 적는 메모, 노트로 바꾸기' },
  daily: { label: '오늘 노트', description: '날마다 하나씩 만드는 데일리 노트' },
  pinned: { label: '고정 노트', description: '노트 하나를 늘 보이게', multiple: true },
  tasks: { label: '내 작업', description: '마감이 가까운 작업' },
  calendar: { label: '캘린더', description: '오늘부터 7일 일정과 마감' },
  shortcuts: { label: '바로가기', description: '즐겨찾기한 노트·노트북·태그·검색' },
  tags: { label: '태그', description: '태그 목록, 누르면 그 노트' },
  notebooks: { label: '노트북', description: '최근에 쓴 노트북' },
  captured: { label: '최근 캡처', description: '웹 클립·이미지·문서·오디오·메일로 넣은 노트' },
  filtered: { label: '필터한 노트', description: '검색 조건에 맞는 노트', multiple: true },
};

export const WIDGET_ORDER: WidgetType[] = ['notebooks', 'tasks', 'calendar', 'scratch', 'tags', 'shortcuts', 'pinned', 'filtered', 'daily', 'captured', 'notes'];

const w = (type: WidgetType, extra: Partial<Widget> = {}): Widget => ({ id: `w-${type}`, type, ...extra });
/** 처음 배치 (Evernote 무료 기본: 노트 두 칸 · 스크래치 패드 한 칸 · 최근 캡처 세 칸) */
export const DEFAULT_LAYOUT: HomeLayout = { widgets: [w('notes', { size: 'm' }), w('scratch', { size: 's' }), w('captured', { size: 'l' })] };

/** 저장된 값이 깨졌거나 모르는 위젯이 있어도 화면이 멈추지 않게 */
export function normalizeLayout(v: unknown): HomeLayout {
  const list = (v && typeof v === 'object' && Array.isArray((v as HomeLayout).widgets) ? (v as HomeLayout).widgets : null) ?? DEFAULT_LAYOUT.widgets;
  const seen = new Set<string>();
  const widgets: Widget[] = [];
  for (const x of list) {
    if (!x || typeof x !== 'object' || !(x.type in WIDGET_INFO) || !x.id || seen.has(x.id)) continue;
    if (!WIDGET_INFO[x.type].multiple && widgets.some((y) => y.type === x.type)) continue;
    seen.add(x.id);
    widgets.push({ ...x });
  }
  const bg = (v as HomeLayout | null)?.background;
  return homeBackground(bg) ? { widgets, background: bg } : { widgets };
}

export function canAdd(layout: HomeLayout, type: WidgetType): boolean {
  return !!WIDGET_INFO[type].multiple || !layout.widgets.some((x) => x.type === type);
}

export function addWidget(layout: HomeLayout, type: WidgetType): HomeLayout {
  if (!canAdd(layout, type)) return layout;
  const id = WIDGET_INFO[type].multiple ? `w-${type}-${newGuid().slice(0, 8)}` : `w-${type}`;
  const extra: Partial<Widget> = type === 'filtered' ? { query: 'todo:false', name: '할 일이 남은 노트' } : {};
  return { ...layout, widgets: [...layout.widgets, { id, type, ...extra }] };
}

export const removeWidget = (layout: HomeLayout, id: string): HomeLayout => ({ ...layout, widgets: layout.widgets.filter((x) => x.id !== id) });

/** 끌어 놓기: 위젯을 index 자리로 옮긴다 */
export function moveWidgetTo(layout: HomeLayout, id: string, index: number): HomeLayout {
  const i = layout.widgets.findIndex((x) => x.id === id);
  if (i < 0) return layout;
  const widgets = layout.widgets.filter((x) => x.id !== id);
  widgets.splice(Math.max(0, Math.min(index, widgets.length)), 0, layout.widgets[i]);
  return { ...layout, widgets };
}

export function moveWidget(layout: HomeLayout, id: string, delta: number): HomeLayout {
  const i = layout.widgets.findIndex((x) => x.id === id);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= layout.widgets.length) return layout;
  const widgets = [...layout.widgets];
  [widgets[i], widgets[j]] = [widgets[j], widgets[i]];
  return { ...layout, widgets };
}

export const patchWidget = (layout: HomeLayout, id: string, patch: Partial<Widget>): HomeLayout => ({
  ...layout,
  widgets: layout.widgets.map((x) => (x.id === id ? { ...x, ...patch, id: x.id, type: x.type } : x)),
});

/** 시각에 맞는 인사 */
export function greeting(now = new Date()): string {
  const h = now.getHours();
  if (h < 5) return '늦은 밤이에요';
  if (h < 12) return '좋은 아침이에요';
  if (h < 18) return '좋은 오후예요';
  return '좋은 저녁이에요';
}

/** 스크래치 패드 글 → 노트 본문 (줄마다 문단) */
export function scratchToDoc(text: string): unknown {
  const lines = text.replace(/\r/g, '').split('\n');
  return { type: 'doc', content: lines.map((l) => (l ? { type: 'paragraph', content: [{ type: 'text', text: l }] } : { type: 'paragraph' })) };
}
