import { beforeEach, expect, it } from 'vitest';
import { closedStacks, toggleStack } from './stackFold';

const mem = new Map<string, string>();
beforeEach(() => {
  mem.clear();
  (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
});

it('처음에는 모두 펼쳐져 있고, 접은 스택만 기억한다', () => {
  expect(closedStacks().size).toBe(0);
  toggleStack('업무');
  toggleStack('집');
  toggleStack('업무');
  expect([...closedStacks()]).toEqual(['집']);
  expect(JSON.parse(mem.get('sn.stacks.closed')!)).toEqual(['집']);
});

it('바뀌지 않으면 같은 값을 돌려주고, 저장된 글이 깨졌으면 모두 펼친다', () => {
  toggleStack('업무');
  expect(closedStacks()).toBe(closedStacks());
  mem.set('sn.stacks.closed', '{깨짐');
  expect(closedStacks().size).toBe(0);
});
