import { describe, expect, it } from 'vitest';
import { comboFromEvent, conflicts, effectiveShortcuts, showCombo } from './shortcuts';

const ev = (o: Partial<KeyboardEvent>) => ({ metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, key: 'x', code: 'KeyX', ...o });

describe('shortcuts', () => {
  it('combo from event', () => {
    expect(comboFromEvent(ev({ metaKey: true, code: 'KeyK', key: 'k' }), true)).toBe('Mod+K');
    expect(comboFromEvent(ev({ ctrlKey: true, altKey: true, code: 'Digit1', key: '1' }), false)).toBe('Mod+Alt+1');
    expect(comboFromEvent(ev({ ctrlKey: true, code: 'Slash', key: '/' }), false)).toBe('Mod+/');
    expect(comboFromEvent(ev({ code: 'KeyK', key: 'k' }), false)).toBeNull();
    expect(comboFromEvent(ev({ shiftKey: true, code: 'KeyK', key: 'K' }), false)).toBeNull();
    expect(comboFromEvent(ev({ key: 'Control', code: 'ControlLeft', ctrlKey: true }), false)).toBeNull();
    expect(comboFromEvent(ev({ code: 'F11', key: 'F11' }), false)).toBe('F11');
  });
  it('effective + conflicts + show', () => {
    const m = effectiveShortcuts({ search: 'Alt+N', sidebar: '' });
    expect(m.search).toBe('Alt+N');
    expect(m.sidebar).toBe('');
    expect(conflicts(m).sort()).toEqual(['newNote', 'search']);
    expect(showCombo('Mod+Alt+K', true)).toBe('⌘⌥K');
    expect(showCombo('Mod+Alt+K', false)).toBe('Ctrl+Alt+K');
    expect(showCombo('', false)).toBe('끔');
  });
});
