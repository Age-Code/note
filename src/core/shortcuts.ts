/**
 * 앱 단축키 (바꿀 수 있는 것) — 명세 00 '단축키 커스터마이즈: ⌘/ 로 목록을 열어 수정·비활성화'.
 * 조합은 'Mod+Alt+K' 꼴. Mod = Mac ⌘ / 그 밖 Ctrl. 설정(AppSettings.keys)에 바꾼 것만 두고, ''는 끔.
 */
export type ShortcutId =
  | 'search' | 'sidebar' | 'newNote' | 'shortcuts'
  | 'goHome' | 'goNotes' | 'goTasks' | 'goFiles' | 'goCalendar' | 'goNotebooks' | 'goTags' | 'goShared' | 'goTemplates' | 'lockNow' | 'assistant';

export interface ShortcutDef {
  id: ShortcutId;
  label: string;
  combo: string;
}

export const APP_SHORTCUTS: ShortcutDef[] = [
  { id: 'search', label: '검색', combo: 'Mod+K' },
  { id: 'newNote', label: '새 노트', combo: 'Alt+N' },
  { id: 'sidebar', label: '사이드바 접기·펴기', combo: 'Mod+Alt+S' },
  { id: 'shortcuts', label: '단축키 목록', combo: 'Mod+/' },
  { id: 'goHome', label: '홈으로', combo: 'Mod+Alt+1' },
  { id: 'goNotes', label: '노트로', combo: 'Mod+Alt+2' },
  { id: 'goTasks', label: '작업으로', combo: 'Mod+Alt+3' },
  { id: 'goFiles', label: '첨부로', combo: 'Mod+Alt+4' },
  { id: 'goCalendar', label: '캘린더로', combo: 'Mod+Alt+5' },
  { id: 'goNotebooks', label: '노트북으로', combo: 'Mod+Alt+6' },
  { id: 'goTags', label: '태그로', combo: 'Mod+Alt+7' },
  { id: 'goShared', label: '나와 공유됨으로', combo: 'Mod+Alt+8' },
  { id: 'goTemplates', label: '템플릿으로', combo: 'Mod+Alt+9' },
  { id: 'lockNow', label: '지금 잠그기 (앱 잠금)', combo: 'Mod+Alt+Shift+L' },
  { id: 'assistant', label: 'AI 비서 열기·닫기', combo: 'Mod+Alt+A' },
];

/** 편집기 단축키 (목록으로만 보여 줌) */
export const EDITOR_SHORTCUTS: [string, string][] = [
  ['굵게', 'Mod+B'], ['기울임', 'Mod+I'], ['밑줄', 'Mod+U'], ['취소선', 'Mod+Shift+S'],
  ['큰·중간·작은 제목', 'Mod+Alt+1 / 2 / 3'], ['글머리 목록', 'Mod+Shift+8'], ['번호 목록', 'Mod+Shift+7'], ['체크리스트', 'Mod+Shift+9'],
  ['코드 블록', 'Mod+Alt+C'], ['AI로 다듬기', 'Alt+A'], ['글 암호화', 'Mod+Shift+X'], ['실행 취소 / 다시', 'Mod+Z / Mod+Shift+Z'],
  ['요소 넣기', '/'], ['노트 링크', '[['], ['사람 언급', '@'], ['태그 붙이기', '#'], ['계산', '='], ['이모지', ':'],
];

const MOD_KEYS = new Set(['Meta', 'Control', 'Alt', 'Shift']);

/** 키 이벤트 → 'Mod+Alt+K' (Mod가 없는 글자 하나뿐이면 null: 단축키로 쓰지 않음) */
export function comboFromEvent(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'key' | 'code'>, isMac: boolean): string | null {
  if (MOD_KEYS.has(e.key)) return null;
  const parts: string[] = [];
  const mod = isMac ? e.metaKey : e.ctrlKey;
  if (mod) parts.push('Mod');
  if (isMac && e.ctrlKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  const k = keyName(e.code);
  if (!k) return null;
  if (!mod && !e.altKey && !(isMac && e.ctrlKey) && !/^F\d+$/.test(k)) return null;
  return [...parts, k].join('+');
}

function keyName(code: string): string | null {
  let m = /^Key([A-Z])$/.exec(code);
  if (m) return m[1];
  m = /^Digit(\d)$/.exec(code);
  if (m) return m[1];
  if (/^F\d{1,2}$/.test(code)) return code;
  const map: Record<string, string> = { Slash: '/', Period: '.', Comma: ',', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Minus: '-', Equal: '=', Backslash: '\\', Backquote: '`', Enter: 'Enter', Space: 'Space', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→', Tab: 'Tab' };
  return map[code] ?? null;
}

export function effectiveShortcuts(custom: Partial<Record<ShortcutId, string>> | undefined): Record<ShortcutId, string> {
  const out = {} as Record<ShortcutId, string>;
  for (const s of APP_SHORTCUTS) out[s.id] = custom?.[s.id] ?? s.combo;
  return out;
}

/** 같은 조합을 둘 이상이 쓰면 그 id들 */
export function conflicts(map: Record<ShortcutId, string>): ShortcutId[] {
  const seen = new Map<string, ShortcutId[]>();
  for (const [id, c] of Object.entries(map) as [ShortcutId, string][]) if (c) seen.set(c, [...(seen.get(c) ?? []), id]);
  return [...seen.values()].filter((v) => v.length > 1).flat();
}

export function showCombo(combo: string, isMac: boolean): string {
  if (!combo) return '끔';
  return combo
    .split('+')
    .map((p) => (p === 'Mod' ? (isMac ? '⌘' : 'Ctrl') : p === 'Alt' ? (isMac ? '⌥' : 'Alt') : p === 'Shift' ? (isMac ? '⇧' : 'Shift') : p === 'Ctrl' ? '⌃' : p))
    .join(isMac ? '' : '+');
}
