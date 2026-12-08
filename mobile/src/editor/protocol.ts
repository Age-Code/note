/** 앱(React Native) ↔ 편집기 페이지(WebView 안 Tiptap) 사이 메시지. 편집기 쪽(mobile/editor)도 이 파일을 쓴다. */

export type Command =
  | 'bold' | 'italic' | 'underline' | 'strike' | 'code'
  | 'h1' | 'h2' | 'h3' | 'paragraph'
  | 'bulletList' | 'orderedList' | 'taskList' | 'blockquote' | 'codeBlock' | 'hr'
  | 'table' | 'undo' | 'redo' | 'indent' | 'outdent' | 'blur' | 'focusEnd';

export interface InsertNode {
  type: 'image' | 'attachment';
  attrs: { hash: string; mime: string; size: number; fileName: string; width?: number | null; height?: number | null };
}

/** 앱 → 편집기 */
export type ToEditor =
  | { type: 'load'; content: unknown; editable: boolean; theme: 'light' | 'dark'; placeholder: string; autofocus?: boolean }
  | { type: 'command'; name: Command }
  | { type: 'link'; href: string | null }
  | { type: 'insert'; nodes: InsertNode[] }
  | { type: 'file'; id: number; dataUrl: string | null }
  | { type: 'theme'; theme: 'light' | 'dark' };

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
  | { type: 'error'; message: string };
