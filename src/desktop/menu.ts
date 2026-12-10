/**
 * 데스크톱 메뉴 막대 명령과 단축키 (Evernote 데스크톱 앱 '파일·편집·보기·노트·창·도구·도움말' 구성).
 * 메뉴 막대 자체는 Rust(src-tauri/src/menu.rs)가 그리고, 누른 항목 id가 이리로 온다.
 * 같은 단축키를 화면 쪽 키 처리도 알고 있어야 한다: Mac·Windows는 웹뷰가 키를 먼저 받고,
 * 리눅스는 메뉴가 먼저 받는다. 둘 다 오면 runOnce가 한 번만 실행한다.
 *
 * 여기 단축키 표는 menu.rs의 표와 같아야 한다 (menu.test.ts가 Rust 파일과 대조한다).
 */
import { comboFromEvent } from '../core/shortcuts';

/** 노트 하나에 대한 명령은 편집기(NoteEditor)가 이 이름의 window 이벤트로 받는다 */
export const NOTE_CMD = 'sn:note-cmd';

export function sendNoteCommand(id: string) {
  window.dispatchEvent(new CustomEvent(NOTE_CMD, { detail: id }));
}

/** 노트를 열었을 때만 켜지는 명령 (menu.rs NOTE_* 표) */
export const isNoteCommand = (id: string) => id.startsWith('note-');

export interface MenuKey {
  id: string;
  label: string;
  /** comboFromEvent 꼴. Mod = Windows·리눅스 Ctrl / Mac ⌘ */
  win?: string;
  mac?: string;
  /** 앱 단축키(core/shortcuts.ts)가 이미 처리하는 것: 키 처리에서는 건너뛰고 목록에만 보여 준다 */
  app?: boolean;
  /** 웹뷰가 스스로 처리하는 키(서식 없이 붙여넣기): 키 처리에서는 건너뛰고, 메뉴를 눌렀을 때만 명령으로 */
  native?: boolean;
}

export const MENU_KEYS: MenuKey[] = [
  // 파일
  { id: 'new-note', label: '새 노트', win: 'Mod+N', mac: 'Mod+N' },
  { id: 'new-notebook', label: '새 노트북', win: 'Alt+Shift+N', mac: 'Mod+Shift+N' },
  { id: 'new-space', label: '새 스페이스', win: 'Alt+Shift+S' },
  { id: 'new-event', label: '새 일정', win: 'Alt+E' },
  { id: 'new-task', label: '새 작업', win: 'Alt+T' },
  { id: 'new-tag', label: '새 태그', win: 'Mod+Shift+T' },
  { id: 'note-print', label: '노트 인쇄', win: 'Mod+P', mac: 'Mod+P' },
  // 편집
  { id: 'paste-plain', label: '현재 서식에 맞게 붙여넣기', win: 'Mod+Shift+V', mac: 'Mod+Alt+Shift+V', native: true },
  { id: 'search', label: '노트 검색', win: 'Mod+K', mac: 'Mod+K', app: true },
  { id: 'switch', label: '빠른 전환', win: 'Mod+Q' },
  { id: 'scratch', label: '스크래치 패드 전환', win: 'Mod+Shift+N' },
  // 보기
  { id: 'reload', label: '새로 고침', win: 'Mod+R', mac: 'Mod+R' },
  { id: 'back', label: '뒤로 이동', win: 'Alt+←', mac: 'Mod+[' },
  { id: 'forward', label: '앞으로 이동', win: 'Alt+→', mac: 'Mod+]' },
  { id: 'zoom-reset', label: '실제 크기', win: 'Mod+0', mac: 'Mod+0' },
  { id: 'zoom-in', label: '확대', win: 'Mod+=', mac: 'Mod+=' },
  { id: 'zoom-out', label: '축소', win: 'Mod+-', mac: 'Mod+-' },
  { id: 'fullscreen', label: '전체 화면 켜기/끄기', win: 'F11', mac: 'Mod+Ctrl+F' },
  { id: 'sidebar', label: '사이드바 숨기기·보이기', win: 'F10', mac: 'Mod+Alt+S' },
  // 노트
  { id: 'note-window', label: '새 창에서 노트 열기', win: 'Alt+O' },
  { id: 'note-tab', label: '새 탭에서 노트 열기', win: 'Alt+Shift+O' },
  { id: 'note-light', label: '라이트 편집기에서 노트 열기', win: 'Mod+Alt+O', mac: 'Mod+Alt+O' },
  { id: 'note-prev', label: '목록의 이전 노트', win: 'Mod+Alt+←', mac: 'Mod+Alt+←' },
  { id: 'note-next', label: '목록의 다음 노트', win: 'Mod+Alt+→', mac: 'Mod+Alt+→' },
  { id: 'note-share', label: '노트 공유', win: 'Alt+S' },
  { id: 'note-move', label: '노트 이동', win: 'Alt+Shift+M' },
  { id: 'note-tags', label: '태그 편집', win: 'Mod+Alt+T', mac: 'Mod+Alt+T' },
  { id: 'note-link', label: '노트 링크 복사', win: 'Mod+Alt+L', mac: 'Mod+Alt+L' },
  { id: 'note-internal-link', label: '내부 링크 복사', win: 'Mod+Alt+Shift+C', mac: 'Mod+Alt+Shift+C' },
  { id: 'note-find', label: '찾기 및 바꾸기', win: 'Mod+H', mac: 'Mod+Alt+F' },
  { id: 'note-info', label: '노트 정보', win: 'Mod+Shift+I', mac: 'Mod+Shift+I' },
  // 창
  { id: 'new-tab', label: '새 탭', win: 'Alt+Shift+T', mac: 'Mod+Shift+T' },
  { id: 'next-tab', label: '다음 탭', win: 'Mod+Tab', mac: 'Ctrl+Tab' },
  { id: 'prev-tab', label: '이전 탭', win: 'Mod+Shift+Tab', mac: 'Ctrl+Shift+Tab' },
  ...Array.from({ length: 9 }, (_, i) => ({ id: `tab-${i + 1}`, label: `탭 ${i + 1} 선택`, win: `Mod+${i + 1}`, mac: `Mod+Ctrl+${i + 1}` })),
  { id: 'close-tab', label: '탭 닫기', win: 'Mod+W', mac: 'Mod+W' },
  { id: 'minimize', label: '창 최소화', win: 'Mod+M', mac: 'Mod+M' },
  // 도구·도움말
  { id: 'settings', label: '설정', win: 'Mod+,', mac: 'Mod+,' },
  { id: 'shortcuts', label: '단축키', win: 'Mod+/', mac: 'Mod+/', app: true },
];

/** 키 이벤트 → 메뉴 명령 id (앱 단축키가 처리하는 것은 빼고) */
export function menuCommandFor(e: Pick<KeyboardEvent, 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'key' | 'code'>, isMac: boolean): string | null {
  const combo = comboFromEvent(e, isMac);
  if (!combo) return null;
  if (combo === 'Mod+Shift+=') return 'zoom-in'; // Ctrl++ (Shift+=)도 확대
  const hit = MENU_KEYS.find((k) => !k.app && !k.native && (isMac ? k.mac : k.win) === combo);
  return hit?.id ?? null;
}

/** 같은 명령이 키 처리와 메뉴에서 거의 동시에 두 번 오면 한 번만 */
const last = new Map<string, number>();
export function runOnce(id: string, now = Date.now()): boolean {
  const t = last.get(id);
  last.set(id, now);
  return !(t != null && now - t < 400);
}
