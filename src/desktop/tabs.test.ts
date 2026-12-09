import { describe, expect, it } from 'vitest';
import { activate, activeTab, closeOthers, closeTab, cycle, duplicate, forgetNote, initialTabs, move, nth, openTab, parseTabs, togglePin, updateActive, type TabsState } from './tabs';

const ids = (s: TabsState) => s.tabs.map((t) => t.id);
const three = () => {
  let s = initialTabs();
  s = openTab(s, { selected: 'b' });
  s = openTab(s, { selected: 'c' });
  return s;
};

describe('데스크톱 탭', () => {
  it('새 탭은 지금 탭 바로 뒤에 열리고 활성이 된다', () => {
    let s = three();
    const [a, b, c] = ids(s);
    s = activate(s, a);
    s = openTab(s, { selected: 'x' });
    expect(ids(s)[0]).toBe(a);
    expect(ids(s)[2]).toBe(b);
    expect(ids(s)[3]).toBe(c);
    expect(activeTab(s).selected).toBe('x');
  });

  it('지금 탭을 닫으면 오른쪽, 끝이면 왼쪽 탭으로 간다', () => {
    let s = three();
    const [a, b, c] = ids(s);
    s = activate(s, b);
    s = closeTab(s, b);
    expect(s.active).toBe(c);
    s = closeTab(s, c);
    expect(s.active).toBe(a);
  });

  it('마지막 탭을 닫으면 기본 탭이 새로 열린다', () => {
    const s = closeTab(initialTabs(), initialTabs().active);
    const one = initialTabs();
    const after = closeTab(one, one.active);
    expect(after.tabs).toHaveLength(1);
    expect(after.tabs[0].view).toEqual({ type: 'home' });
    expect(s.tabs).toHaveLength(1);
  });

  it('다음·이전 탭은 끝에서 처음으로 돈다, 9번은 마지막 탭', () => {
    let s = three();
    const [a, , c] = ids(s);
    expect(cycle(s, 1).active).toBe(a);
    s = activate(s, a);
    expect(cycle(s, -1).active).toBe(c);
    expect(nth(s, 9).active).toBe(c);
    expect(nth(s, 7).active).toBe(a); // 없는 번호는 그대로
  });

  it('고정 탭은 앞으로 모이고, 끌어도 일반 탭 구역으로 넘어가지 않는다', () => {
    let s = three();
    const [a, b, c] = ids(s);
    s = togglePin(s, c);
    expect(ids(s)).toEqual([c, a, b]);
    expect(move(s, c, 2).tabs.map((t) => t.id)).toEqual([c, a, b]);
    expect(move(s, b, 0).tabs.map((t) => t.id)).toEqual([c, b, a]);
  });

  it('다른 탭 닫기는 고정 탭을 남긴다, 복제는 바로 뒤에 같은 내용으로', () => {
    let s = three();
    const [a, b, c] = ids(s);
    s = togglePin(s, a);
    expect(ids(closeOthers(s, c))).toEqual([a, c]);
    const d = duplicate(s, b);
    expect(d.tabs).toHaveLength(4);
    expect(activeTab(d).selected).toBe('b');
    expect(ids(d).indexOf(d.active)).toBe(ids(d).indexOf(b) + 1);
  });

  it('지금 탭만 바뀌고, 지워진 노트는 탭에서 비운다', () => {
    let s = three();
    s = updateActive(s, { view: { type: 'trash' }, selected: 'z' });
    expect(activeTab(s).view).toEqual({ type: 'trash' });
    expect(s.tabs.filter((t) => t.selected === 'z')).toHaveLength(1);
    s = forgetNote(s, 'b');
    expect(s.tabs.some((t) => t.selected === 'b')).toBe(false);
  });

  it('저장값 복원: 이상한 값은 버리고 기본 탭', () => {
    expect(parseTabs(null).tabs).toHaveLength(1);
    expect(parseTabs({ tabs: [{ id: 1 }] }).tabs[0].view).toEqual({ type: 'home' });
    const s = three();
    const back = parseTabs(JSON.parse(JSON.stringify({ ...s, active: 'nope' })));
    expect(ids(back)).toEqual(ids(s));
    expect(back.active).toBe(ids(s)[0]);
    expect(parseTabs({ tabs: [{ id: 'x', view: { type: 'evil' } }] }).tabs[0].id).not.toBe('x');
  });
});

describe('뒤로·앞으로 이동 (Evernote 탭 줄 ← →)', () => {
  it('화면을 바꾸면 기록에 남고, 뒤로·앞으로 오간다', async () => {
    const { initialTabs, updateActive, goHistory, canGoBack, canGoForward, activeTab } = await import('./tabs');
    let s = initialTabs(); // 홈
    expect(canGoBack(s)).toBe(false);
    s = updateActive(s, { view: { type: 'all' } });
    s = updateActive(s, { selected: null });
    s = updateActive(s, { selected: 'a' }); // 첫 노트 자동 열기: 같은 자리
    s = updateActive(s, { selected: 'b' }); // 다른 노트로
    expect(activeTab(s).back?.length).toBe(2);
    s = goHistory(s, -1);
    expect(activeTab(s)).toMatchObject({ view: { type: 'all' }, selected: 'a' });
    s = goHistory(s, -1);
    expect(activeTab(s).view).toEqual({ type: 'home' });
    expect(canGoBack(s)).toBe(false);
    expect(canGoForward(s)).toBe(true);
    s = goHistory(s, 1);
    s = goHistory(s, 1);
    expect(activeTab(s).selected).toBe('b');
    // 새로 이동하면 앞으로 기록은 지운다
    s = goHistory(s, -1);
    s = updateActive(s, { view: { type: 'tasks' } });
    expect(canGoForward(s)).toBe(false);
  });

  it('오른쪽 탭 닫기는 고정 탭을 남긴다', async () => {
    const { initialTabs, openTab, closeRight, togglePin } = await import('./tabs');
    let s = initialTabs();
    const first = s.active;
    s = openTab(s);
    s = openTab(s);
    const last = s.active;
    s = togglePin(s, last);
    s = closeRight(s, first);
    expect(s.tabs.map((t) => t.id)).toEqual([last, first]);
  });
});

describe('initialTabs start view', () => {
  it('opens home, notes or the last simple view', () => {
    const v = (s: TabsState) => activeTab(s).view;
    expect(v(initialTabs())).toEqual({ type: 'home' });
    expect(v(initialTabs('notes'))).toEqual({ type: 'all' });
    expect(v(initialTabs('last', { type: 'calendar' }))).toEqual({ type: 'calendar' });
    expect(v(initialTabs('last', { type: 'notebook', guid: 'x' }))).toEqual({ type: 'home' });
    expect(v(initialTabs('last', null))).toEqual({ type: 'home' });
  });
});
