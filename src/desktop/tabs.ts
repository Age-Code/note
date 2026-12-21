/**
 * 데스크톱 탭 (명세 ⑤ §2-2). 탭마다 보고 있던 화면(view)과 연 노트(selected)를 따로 가진다.
 * 화면과 무관한 순수 함수라 테스트하기 쉽다. 상태는 localStorage에 저장해 앱을 다시 열면 복원한다.
 */
import type { View } from '../ui/view';

export interface Tab {
  id: string;
  view: View;
  selected: string | null;
  pinned: boolean;
  /** 뒤로·앞으로 이동 기록 (Evernote 탭 줄 ← →, Alt+←/→). 저장하지 않는다 */
  back?: Nav[];
  fwd?: Nav[];
}

/** 탭 안에서 본 자리 하나 */
export interface Nav {
  view: View;
  selected: string | null;
}

const HISTORY_MAX = 50;

export interface TabsState {
  tabs: Tab[];
  active: string;
}

let seq = 0;
export const tabId = () => `t${Date.now().toString(36)}${(seq++).toString(36)}`;

export const blankTab = (init?: Partial<Omit<Tab, 'id'>>): Tab => ({ id: tabId(), view: { type: 'all' }, selected: null, pinned: false, ...init });

/** 앱을 처음 열 때(웹은 매번)는 홈 대시보드부터 (명세 ③ §4) */
/** 앱을 열 때 처음 화면 (설정 › 앱 '앱을 열 때') */
export type StartView = 'home' | 'notes' | 'last';
const LAST_OK = new Set(['home', 'all', 'tasks', 'calendar', 'diary', 'files', 'templates', 'notebooks', 'tags', 'shared']);

export function initialTabs(start: StartView = 'home', last?: unknown): TabsState {
  const lastView = last && typeof last === 'object' && LAST_OK.has((last as { type?: string }).type ?? '') ? (last as Tab['view']) : null;
  const t = blankTab({ view: start === 'notes' ? { type: 'all' } : start === 'last' && lastView ? lastView : { type: 'home' } });
  return { tabs: [t], active: t.id };
}

export const activeTab = (s: TabsState): Tab => s.tabs.find((t) => t.id === s.active) ?? s.tabs[0];

/** 고정 탭은 항상 앞쪽에 모은다 (순서는 유지) */
const pinnedFirst = (tabs: Tab[]) => [...tabs.filter((t) => t.pinned), ...tabs.filter((t) => !t.pinned)];

/** 지금 탭 뒤에 새 탭을 열고 그 탭으로 */
export function openTab(s: TabsState, init?: Partial<Omit<Tab, 'id' | 'pinned'>>): TabsState {
  const t = blankTab(init);
  const i = s.tabs.findIndex((x) => x.id === s.active);
  const tabs = [...s.tabs];
  tabs.splice(i < 0 ? tabs.length : i + 1, 0, t);
  return { tabs: pinnedFirst(tabs), active: t.id };
}

/** 탭 닫기. 지금 탭을 닫으면 오른쪽(없으면 왼쪽) 탭으로, 마지막 탭을 닫으면 기본 탭을 새로 연다 */
export function closeTab(s: TabsState, id: string): TabsState {
  const i = s.tabs.findIndex((t) => t.id === id);
  if (i < 0) return s;
  const tabs = s.tabs.filter((t) => t.id !== id);
  if (!tabs.length) return initialTabs();
  const active = s.active === id ? tabs[Math.min(i, tabs.length - 1)].id : s.active;
  return { tabs, active };
}

export function closeOthers(s: TabsState, id: string): TabsState {
  const keep = s.tabs.filter((t) => t.id === id || t.pinned);
  return keep.some((t) => t.id === id) ? { tabs: keep, active: id } : s;
}

export function activate(s: TabsState, id: string): TabsState {
  return s.tabs.some((t) => t.id === id) ? { ...s, active: id } : s;
}

/** 다음(+1)·이전(-1) 탭, 끝에서 처음으로 돈다 */
export function cycle(s: TabsState, dir: 1 | -1): TabsState {
  const i = s.tabs.findIndex((t) => t.id === s.active);
  const n = s.tabs.length;
  return { ...s, active: s.tabs[(i + dir + n) % n].id };
}

/** n번째 탭 (1부터). 9는 언제나 마지막 탭 (브라우저와 같은 규칙) */
export function nth(s: TabsState, n: number): TabsState {
  const t = n >= 9 ? s.tabs[s.tabs.length - 1] : s.tabs[n - 1];
  return t ? { ...s, active: t.id } : s;
}

export function duplicate(s: TabsState, id: string): TabsState {
  const i = s.tabs.findIndex((t) => t.id === id);
  if (i < 0) return s;
  const copy: Tab = { ...s.tabs[i], id: tabId(), pinned: false };
  const tabs = [...s.tabs];
  tabs.splice(i + 1, 0, copy);
  return { tabs: pinnedFirst(tabs), active: copy.id };
}

export function togglePin(s: TabsState, id: string): TabsState {
  return { ...s, tabs: pinnedFirst(s.tabs.map((t) => (t.id === id ? { ...t, pinned: !t.pinned } : t))) };
}

/** 끌어서 순서 바꾸기. 고정 탭과 일반 탭은 서로의 구역으로 넘어가지 않는다 */
export function move(s: TabsState, id: string, toIndex: number): TabsState {
  const from = s.tabs.findIndex((t) => t.id === id);
  if (from < 0) return s;
  const tab = s.tabs[from];
  const tabs = s.tabs.filter((t) => t.id !== id);
  const pinnedCount = tabs.filter((t) => t.pinned).length;
  const lo = tab.pinned ? 0 : pinnedCount;
  const hi = tab.pinned ? pinnedCount : tabs.length;
  tabs.splice(Math.max(lo, Math.min(hi, toIndex)), 0, tab);
  return { ...s, tabs };
}

/**
 * 지금 탭의 화면·노트 바꾸기. 다른 화면으로 가거나 다른 노트로 바꾸면 뒤로 이동 기록에 남긴다.
 * (화면을 바꾼 직후 첫 노트를 자동으로 여는 것처럼 '노트 없음 → 노트'는 같은 자리로 본다)
 */
export function updateActive(s: TabsState, patch: Partial<Pick<Tab, 'view' | 'selected'>>): TabsState {
  return {
    ...s,
    tabs: s.tabs.map((t) => {
      if (t.id !== s.active) return t;
      const next = { ...t, ...patch };
      const viewChanged = patch.view !== undefined && JSON.stringify(patch.view) !== JSON.stringify(t.view);
      const noteChanged = patch.selected !== undefined && patch.selected !== t.selected && t.selected != null && patch.selected != null;
      if (!viewChanged && !noteChanged) return next;
      return { ...next, back: [...(t.back ?? []), { view: t.view, selected: t.selected }].slice(-HISTORY_MAX), fwd: [] };
    }),
  };
}

export const canGoBack = (s: TabsState) => !!activeTab(s).back?.length;
export const canGoForward = (s: TabsState) => !!activeTab(s).fwd?.length;

/** 뒤로(-1)·앞으로(+1) 이동 */
export function goHistory(s: TabsState, dir: -1 | 1): TabsState {
  const t = activeTab(s);
  const from = (dir < 0 ? t.back : t.fwd) ?? [];
  if (!from.length) return s;
  const to = from[from.length - 1];
  const here: Nav = { view: t.view, selected: t.selected };
  const rest = from.slice(0, -1);
  const moved: Tab = dir < 0
    ? { ...t, ...to, back: rest, fwd: [...(t.fwd ?? []), here] }
    : { ...t, ...to, fwd: rest, back: [...(t.back ?? []), here] };
  return { ...s, tabs: s.tabs.map((x) => (x.id === t.id ? moved : x)) };
}

/** 이 탭 오른쪽 탭 모두 닫기 (고정 탭은 남김) */
export function closeRight(s: TabsState, id: string): TabsState {
  const i = s.tabs.findIndex((t) => t.id === id);
  if (i < 0) return s;
  const tabs = s.tabs.filter((t, j) => j <= i || t.pinned);
  const active = tabs.some((t) => t.id === s.active) ? s.active : id;
  return { tabs, active };
}

/** 영구 삭제 등으로 사라진 노트를 가리키는 탭은 노트 없이 남긴다 */
export function forgetNote(s: TabsState, guid: string): TabsState {
  return s.tabs.some((t) => t.selected === guid) ? { ...s, tabs: s.tabs.map((t) => (t.selected === guid ? { ...t, selected: null } : t)) } : s;
}

const VIEW_TYPES = new Set(['all', 'notebook', 'stack', 'tag', 'trash', 'shared', 'search', 'tasks', 'calendar', 'diary', 'home', 'templates', 'files', 'notebooks', 'tags']);

/** 저장해 둔 값 읽기. 모양이 이상하면 기본 탭 하나 */
export function parseTabs(raw: unknown): TabsState {
  if (!raw || typeof raw !== 'object') return initialTabs();
  const r = raw as { tabs?: unknown; active?: unknown };
  if (!Array.isArray(r.tabs)) return initialTabs();
  const tabs: Tab[] = [];
  for (const t of r.tabs.slice(0, 100)) {
    if (!t || typeof t !== 'object') continue;
    const x = t as Partial<Tab>;
    if (typeof x.id !== 'string' || !x.view || typeof x.view !== 'object' || !VIEW_TYPES.has((x.view as View).type)) continue;
    tabs.push({ id: x.id, view: x.view as View, selected: typeof x.selected === 'string' ? x.selected : null, pinned: x.pinned === true });
  }
  if (!tabs.length) return initialTabs();
  const ordered = pinnedFirst(tabs);
  const active = typeof r.active === 'string' && ordered.some((t) => t.id === r.active) ? r.active : ordered[0].id;
  return { tabs: ordered, active };
}
