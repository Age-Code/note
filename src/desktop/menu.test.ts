import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { APP_SHORTCUTS, EDITOR_SHORTCUTS } from '../core/shortcuts';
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

  it('메뉴 단축키가 편집기·앱 단축키와 겹치지 않는다', () => {
    // Tiptap 확장에 들어 있는 키(node_modules/@tiptap/*의 addKeyboardShortcuts). 아래 첨자(Mod+,)는 formatKit에서 뺐다
    const tiptap = ['Mod+B', 'Mod+I', 'Mod+U', 'Mod+E', 'Mod+Shift+S', 'Mod+Shift+B', 'Mod+Shift+H', 'Mod+Alt+C', 'Mod+Alt+0',
      ...[1, 2, 3, 4, 5, 6].map((n) => `Mod+Alt+${n}`), 'Mod+Shift+7', 'Mod+Shift+8', 'Mod+Shift+9', 'Mod+.',
      'Mod+Shift+E', 'Mod+Shift+J', 'Mod+Shift+L', 'Mod+Shift+R', 'Mod+Z', 'Mod+Shift+Z', 'Mod+Y', 'Mod+A', 'Mod+Enter', 'Mod+F'];
    const listed = EDITOR_SHORTCUTS.flatMap(([, c]) => {
      const parts = c.split(' / ');
      const base = parts[0].split('+').slice(0, -1).join('+');
      return parts.map((p) => (/^[A-Z0-9]$/.test(p) && base ? `${base}+${p}` : p));
    }).filter((c) => c.includes('+'));
    const editor = new Set([...tiptap, ...listed]);
    // 같은 일을 하는 앱 단축키는 겹쳐도 된다
    const same: Record<string, string> = { sidebar: 'sidebar', search: 'search', shortcuts: 'shortcuts' };
    for (const k of MENU_KEYS) {
      for (const os of ['win', 'mac'] as const) {
        const c = k[os];
        if (!c) continue;
        expect(editor.has(c), `${k.id} ${os} ${c} ↔ 편집기`).toBe(false);
        const app = APP_SHORTCUTS.find((a) => a.combo === c);
        if (app) expect(same[app.id], `${k.id} ${os} ${c} ↔ 앱 ${app.id}`).toBe(k.id);
      }
    }
  });

  it('키 이벤트를 명령으로 바꾼다', () => {
    const ev = (o: Partial<KeyboardEvent>) => ({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, key: 'x', ...o }) as KeyboardEvent;
    expect(menuCommandFor(ev({ ctrlKey: true, code: 'KeyN' }), false)).toBe('new-note');
    expect(menuCommandFor(ev({ altKey: true, code: 'ArrowLeft' }), false)).toBe('back');
    expect(menuCommandFor(ev({ ctrlKey: true, code: 'Digit3' }), false)).toBe('tab-3');
    // Ctrl+Shift+7/8/9는 편집기 목록 단축키라 탭 선택이 아니다
    expect(menuCommandFor(ev({ ctrlKey: true, shiftKey: true, code: 'Digit8' }), false)).toBeNull();
    // Ctrl+E는 편집기 인라인 코드
    expect(menuCommandFor(ev({ ctrlKey: true, code: 'KeyE' }), false)).toBeNull();
    expect(menuCommandFor(ev({ metaKey: true, ctrlKey: true, code: 'Digit3' }), true)).toBe('tab-3');
    expect(menuCommandFor(ev({ code: 'F10', key: 'F10' }), false)).toBe('sidebar');
    expect(menuCommandFor(ev({ ctrlKey: true, shiftKey: true, code: 'Equal' }), false)).toBe('zoom-in');
    expect(menuCommandFor(ev({ ctrlKey: true, code: 'KeyQ' }), false)).toBe('switch');
    expect(menuCommandFor(ev({ ctrlKey: true, altKey: true, code: 'ArrowRight' }), false)).toBe('note-next');
    // 서식 없이 붙여넣기는 편집기가 직접 처리 (메뉴를 누를 때만 명령)
    expect(menuCommandFor(ev({ ctrlKey: true, shiftKey: true, code: 'KeyV' }), false)).toBeNull();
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
