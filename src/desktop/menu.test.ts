import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { MENU_KEYS, menuCommandFor, runOnce } from './menu';

/** Rust 단축키(Ctrl+Alt+T, Cmd+[) → 화면 쪽 꼴(Mod+Alt+T). 수식 키 순서는 Mod·Ctrl·Alt·Shift */
function fromRust(acc: string, mac: boolean): string {
  const parts = acc.split('+');
  const key = parts.pop()!;
  const mods = parts.map((p) => (p === 'Cmd' ? 'Mod' : p === 'Ctrl' ? (mac ? 'Ctrl' : 'Mod') : p));
  const order = ['Mod', 'Ctrl', 'Alt', 'Shift'];
  mods.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return [...mods, key === 'Left' ? '←' : key === 'Right' ? '→' : key].join('+');
}

describe('메뉴 단축키 표', () => {
  const rust = readFileSync(new URL('../../src-tauri/src/menu.rs', import.meta.url), 'utf8');
  const rows = [...rust.matchAll(/\("([a-z0-9-]+)", "[^"]+", (None|Some\("([^"]+)"\)), (None|Some\("([^"]+)"\))\)/g)]
    .map((m) => ({ id: m[1], win: m[3], mac: m[5] }));

  it('Rust 메뉴(menu.rs)와 화면 쪽 표(MENU_KEYS)의 단축키가 같다', () => {
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) {
      if (!r.win && !r.mac) continue;
      const k = MENU_KEYS.find((x) => x.id === r.id);
      expect(k, r.id).toBeTruthy();
      expect(k!.win, `${r.id} Windows`).toBe(r.win ? fromRust(r.win, false) : undefined);
      expect(k!.mac, `${r.id} Mac`).toBe(r.mac ? fromRust(r.mac, true) : undefined);
    }
  });

  it('같은 운영체제에서 두 명령이 같은 단축키를 쓰지 않는다', () => {
    for (const os of ['win', 'mac'] as const) {
      const seen = MENU_KEYS.map((k) => k[os]).filter(Boolean);
      expect(new Set(seen).size, os).toBe(seen.length);
    }
  });

  it('키 이벤트를 명령으로 바꾼다', () => {
    const ev = (o: Partial<KeyboardEvent>) => ({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, key: 'x', ...o }) as KeyboardEvent;
    expect(menuCommandFor(ev({ ctrlKey: true, code: 'KeyN' }), false)).toBe('new-note');
    expect(menuCommandFor(ev({ altKey: true, code: 'ArrowLeft' }), false)).toBe('back');
    expect(menuCommandFor(ev({ ctrlKey: true, shiftKey: true, code: 'Digit3' }), false)).toBe('tab-3');
    expect(menuCommandFor(ev({ metaKey: true, ctrlKey: true, code: 'Digit3' }), true)).toBe('tab-3');
    expect(menuCommandFor(ev({ code: 'F10', key: 'F10' }), false)).toBe('sidebar');
    expect(menuCommandFor(ev({ ctrlKey: true, shiftKey: true, code: 'Equal' }), false)).toBe('zoom-in');
    // 검색(⌘K)은 앱 단축키가 처리한다
    expect(menuCommandFor(ev({ ctrlKey: true, code: 'KeyK' }), false)).toBeNull();
    // Mac에서 ⌥T는 글자 입력(†)이라 명령이 아니다
    expect(menuCommandFor(ev({ altKey: true, code: 'KeyT' }), true)).toBeNull();
  });

  it('키와 메뉴가 거의 동시에 같은 명령을 보내면 한 번만', () => {
    expect(runOnce('x', 1000)).toBe(true);
    expect(runOnce('x', 1100)).toBe(false);
    expect(runOnce('x', 2000)).toBe(true);
  });
});
