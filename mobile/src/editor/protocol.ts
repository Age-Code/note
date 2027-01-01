/** 앱(React Native) ↔ 편집기 페이지(WebView 안 Tiptap) 사이 메시지. 편집기 쪽(mobile/editor)도 이 파일을 쓴다. */

export type Command =
  | 'bold' | 'italic' | 'underline' | 'strike' | 'code'
  | 'h1' | 'h2' | 'h3' | 'paragraph'
  | 'bulletList' | 'orderedList' | 'taskList' | 'blockquote' | 'codeBlock' | 'hr'
  | 'table' | 'undo' | 'redo' | 'indent' | 'outdent' | 'blur' | 'focusEnd'
  /** 노트 링크([[)·멘션(@)을 쓰기 시작 · 토글 · 콜아웃 · 목차 · 수식 · 수식 블록 */
  | 'noteLink' | 'mention' | 'toggle' | 'callout' | 'toc' | 'math' | 'mathBlock' | 'encrypt'
  /** 도표(Mermaid) · 표 정렬(커서 열 기준) · 표 필터 */
  | 'diagram' | 'tableSortAsc' | 'tableSortDesc' | 'tableFilter' | 'tableFreeze'
  /** 표 안에서: 행·열 더하기와 지우기 · 칸 크기 · 머리글 행 · 표 지우기 */
  | 'tableRowBefore' | 'tableRowAfter' | 'tableColBefore' | 'tableColAfter' | 'tableRowDelete' | 'tableColDelete'
  | 'tableColWider' | 'tableColNarrower' | 'tableRowTaller' | 'tableRowShorter' | 'tableSizeReset' | 'tableHeaderRow' | 'tableDelete';

export type InsertNode =
  | { type: 'image' | 'attachment'; attrs: { hash: string; mime: string; size: number; fileName: string; width?: number | null; height?: number | null } }
  /** 본문 안 작업 줄 */
  | { type: 'noteTask'; attrs: { guid: string; title: string } };

/** 본문 작업 줄에 보일 작업 상태 */
export interface TaskLineState { guid: string; title: string; done: boolean; due?: string; flagged?: boolean }

/** 앱 → 편집기 */
export type ToEditor =
  /** serverUrl: 연결한 서버 (도표 그리기 도구를 받아 옴). EditorView가 채운다 */
  | { type: 'load'; content: unknown; editable: boolean; theme: 'light' | 'dark'; placeholder: string; autofocus?: boolean; serverUrl?: string | null }
  | { type: 'command'; name: Command }
  | { type: 'link'; href: string | null }
  | { type: 'insert'; nodes: InsertNode[] }
  | { type: 'file'; id: number; dataUrl: string | null }
  | { type: 'theme'; theme: 'light' | 'dark' }
  /** AI 편집: 고른 글·노트 전체를 HTML로 달라 */
  | { type: 'snapshot'; id: number }
  /** AI 편집 결과 넣기 (from·to는 snapshot 때의 고른 범위) */
  | { type: 'apply'; how: AiApply; html: string; from: number; to: number }
  /** find에 대한 답 */
  | { type: 'found'; id: number; items: FoundItem[] }
  /** addFile에 대한 답 (못 넣었으면 hash null) */
  | { type: 'added'; id: number; hash: string | null; error?: string }
  /** 인쇄용 HTML을 달라 */
  | { type: 'printHtml'; id: number }
  /** 이 노트 작업들의 지금 상태 (본문 작업 줄) */
  | { type: 'tasks'; list: TaskLineState[] }
  /** 노트 안 찾기 (빈 글이면 끝) · 다음/이전 · 바꾸기 */
  | { type: 'findQuery'; query: string; caseSensitive: boolean; /** 막 연 노트: 그림이 늦게 떠도 찾은 곳에 머문다 */ hold?: boolean }
  | { type: 'findStep'; dir: 1 | -1 }
  | { type: 'findReplace'; text: string; all: boolean };

/** [[ 노트 찾기 · @ 사람 찾기 결과 (노트: guid·title, 사람: email·label) */
export interface FoundItem {
  guid?: string;
  title?: string;
  email?: string;
  label?: string;
  hint?: string;
}

/** replace: 고른 글 바꾸기 · below: 고른 글 아래(없으면 커서)에 · end: 노트 끝에 · all: 노트 전체 바꾸기 */
export type AiApply = 'replace' | 'below' | 'end' | 'all';

export interface Snapshot {
  /** 고른 글 HTML (없으면 '') */
  selection: string;
  whole: string;
  from: number;
  to: number;
}

export interface ActiveState {
  bold: boolean; italic: boolean; underline: boolean; strike: boolean; code: boolean;
  h1: boolean; h2: boolean; h3: boolean;
  bulletList: boolean; orderedList: boolean; taskList: boolean; blockquote: boolean; codeBlock: boolean;
  link: boolean; table: boolean; canUndo: boolean; canRedo: boolean;
}

/** 편집기 → 앱 */
export type FromEditor =
  | { type: 'ready' }
  | { type: 'change'; content: unknown }
  | { type: 'state'; active: ActiveState }
  | { type: 'focus'; focused: boolean }
  | { type: 'needFile'; id: number; hash: string; mime: string }
  | { type: 'openFile'; hash: string; mime: string; fileName: string }
  | { type: 'error'; message: string }
  | ({ type: 'snapshot'; id: number } & Snapshot)
  /** [[ · @ 뒤에 쓴 글로 찾아 달라 */
  | { type: 'find'; id: number; kind: 'notes' | 'people'; query: string }
  /** 노트 링크를 눌렀다 */
  | { type: 'openNote'; guid: string }
  /** 본문 작업 줄을 눌렀을 때 · 동그라미를 눌렀을 때 */
  | { type: 'openTask'; guid: string }
  | { type: 'toggleTask'; guid: string }
  /** 링크 카드를 눌렀다 (http·https만) */
  | { type: 'openUrl'; url: string }
  /** 사람을 언급했다 (알림 보내기) */
  | { type: 'mentioned'; email: string; label: string }
  /** 새 파일 저장 (그림 위에 그린 결과) */
  | { type: 'addFile'; id: number; base64: string; mime: string }
  /** 인쇄용 HTML (그림은 data: 주소, 스타일 포함) */
  | { type: 'printHtml'; id: number; html: string }
  /** 찾기 결과: 지금 몇 번째(0부터) / 모두 몇 개 */
  | { type: 'findState'; index: number; total: number };
