/**
 * 데스크톱 기능 호출. Tauri 모듈은 데스크톱에서만 불러온다(웹 번들 첫 화면에 넣지 않으려고 동적 import).
 * Rust 쪽은 src-tauri/src/lib.rs.
 */
import { isDesktop } from './platform';

const core = () => import('@tauri-apps/api/core');
const win = () => import('@tauri-apps/api/window');

let httpMod: Promise<typeof import('@tauri-apps/plugin-http')> | null = null;
/**
 * 데스크톱 앱에서 서버 부르기. 웹뷰의 fetch 대신 Rust 쪽 HTTP를 써서,
 * Mac 웹뷰가 앱 화면(tauri://)에서 http:// 서버로 가는 요청을 막거나 CORS에 걸리는 일이 없다.
 */
export const desktopFetch: typeof fetch = async (input, init) => {
  httpMod ??= import('@tauri-apps/plugin-http');
  return (await httpMod).fetch(input, init);
};

/** 노트를 별도 창으로 */
export async function openNoteWindow(guid: string, title?: string) {
  if (!isDesktop) return;
  await (await core()).invoke('open_note_window', { guid, title: title ?? null });
}

/** 전역 단축키 켜기·끄기. 다른 앱이 이미 쓰고 있어 등록하지 못한 단축키 목록을 돌려준다. */
export async function setGlobalShortcuts(enabled: boolean): Promise<string[]> {
  if (!isDesktop) return [];
  return (await core()).invoke<string[]>('set_global_shortcuts', { enabled });
}

export async function autostartEnabled(): Promise<boolean> {
  if (!isDesktop) return false;
  return (await import('@tauri-apps/plugin-autostart')).isEnabled();
}
export async function setAutostart(on: boolean) {
  const m = await import('@tauri-apps/plugin-autostart');
  await (on ? m.enable() : m.disable());
}

/** Rust가 보내는 이벤트(트레이 메뉴·전역 단축키) 듣기 */
export function onDesktopEvent(name: 'new-note' | 'new-tab' | 'search' | 'new-note-window' | 'quick-shown' | 'settings', fn: () => void): () => void {
  if (!isDesktop) return () => {};
  let off: (() => void) | null = null;
  let dead = false;
  void import('@tauri-apps/api/webviewWindow').then(({ getCurrentWebviewWindow }) =>
    getCurrentWebviewWindow()
      .listen(`desktop://${name}`, () => fn())
      .then((u) => (dead ? u() : (off = u))),
  );
  return () => {
    dead = true;
    off?.();
  };
}

/** 창 메뉴 막대 항목(src-tauri/src/menu.rs)을 눌렀을 때 그 id */
export function onMenuCommand(fn: (id: string) => void): () => void {
  if (!isDesktop) return () => {};
  let off: (() => void) | null = null;
  let dead = false;
  void import('@tauri-apps/api/webviewWindow').then(({ getCurrentWebviewWindow }) =>
    getCurrentWebviewWindow()
      .listen<string>('desktop://menu', (e) => fn(e.payload))
      .then((u) => (dead ? u() : (off = u))),
  );
  return () => {
    dead = true;
    off?.();
  };
}

/** 메뉴 막대 상태 맞추기: 노트 메뉴 켜기·끄기, 테마·노트 폭 체크 */
export interface MenuState {
  noteOpen: boolean;
  /** 'system' | 'dark' | 'light' (보기 › 테마 모드 체크) */
  theme: string;
  fullWidth: boolean;
  /** 파일 › '{이름} 로그아웃' */
  user: string | null;
  sidebarHidden: boolean;
  slashHint: boolean;
  /** 보기 › 사이드바에 최근 노트 표시 */
  recentShown: boolean;
  /** 보기 › 사이드바에 노트 개수 표시 · 작업 및 이벤트 생성 버튼 표시 */
  countsShown: boolean;
  quickShown: boolean;
  /** 노트 › 바로가기에 추가 ↔ 바로가기에서 삭제 */
  shortcut: boolean;
  /** 보기 › 뒤로·앞으로 이동 (기록이 없으면 흐림) */
  canBack: boolean;
  canForward: boolean;
}
export async function setMenuState(s: MenuState) {
  if (!isDesktop) return;
  await (await core()).invoke('set_menu_state', { ...s });
}

/** 창 제목 줄·메뉴 막대 색을 앱 테마에 맞춘다 (Evernote: 라이트 모드면 제목 줄도 밝게) */
export async function setWindowTheme(theme: 'dark' | 'light') {
  if (!isDesktop) return;
  await (await win()).getCurrentWindow().setTheme(theme);
}

/** Windows·리눅스 메뉴 막대 숨기기 (데스크톱 설정) */
export async function setMenuBarVisible(visible: boolean) {
  if (!isDesktop) return;
  await (await core()).invoke('set_menu_bar_visible', { visible });
}

export async function minimizeWindow() {
  if (!isDesktop) return;
  await (await win()).getCurrentWindow().minimize();
}

/** 화면 확대·축소 (보기 › 실제 크기·확대·축소). 배율은 다음 실행에도 남는다 */
const ZOOM_KEY = 'sn.zoom';
const ZOOMS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
export const currentZoom = () => Number(localStorage.getItem(ZOOM_KEY)) || 1;
export async function zoom(step: -1 | 0 | 1) {
  if (!isDesktop) return;
  const cur = currentZoom();
  const i = ZOOMS.findIndex((z) => z >= cur - 0.001);
  const next = step === 0 ? 1 : ZOOMS[Math.max(0, Math.min(ZOOMS.length - 1, (i < 0 ? 5 : i) + step))];
  localStorage.setItem(ZOOM_KEY, String(next));
  await applyZoom(next);
}
export async function applyZoom(z = currentZoom()) {
  if (!isDesktop) return;
  const { getCurrentWebview } = await import('@tauri-apps/api/webview');
  await getCurrentWebview().setZoom(z);
}

export async function setWindowTitle(title: string) {
  if (!isDesktop) return;
  await (await win()).getCurrentWindow().setTitle(title);
}
export async function hideWindow() {
  if (!isDesktop) return;
  await (await win()).getCurrentWindow().hide();
}
export async function closeWindow() {
  if (!isDesktop) return;
  await (await win()).getCurrentWindow().close();
}
export async function toggleFullscreen() {
  if (!isDesktop) return;
  const w = (await win()).getCurrentWindow();
  await w.setFullscreen(!(await w.isFullscreen()));
}

/** 바깥 링크는 앱 창이 아니라 기본 브라우저로 */
export async function openExternal(url: string) {
  await (await import('@tauri-apps/plugin-opener')).openUrl(url);
}

const toBytes = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** 저장 위치를 물어보고 파일로 저장. 취소하면 false */
export async function saveFileAs(name: string, blob: Blob): Promise<boolean> {
  const { save } = await import('@tauri-apps/plugin-dialog');
  const ext = name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '';
  const path = await save({ defaultPath: name, filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : undefined });
  if (!path) return false;
  const { writeFile } = await import('@tauri-apps/plugin-fs');
  await writeFile(path, await toBytes(blob));
  return true;
}

/**
 * 기본 앱으로 바로 열어도 되는 문서·그림·소리·영상 형식 (허용 목록).
 * 공유받은 노트의 첨부는 남이 넣은 것일 수 있다. 실행 파일·스크립트는 형식이 끝없이 많아(.py·.chm·.appref-ms·
 * 매크로 든 .docm 등) 막을 목록으로는 다 못 막으므로, 아는 안전한 형식만 열고 나머지는 저장 위치만 묻는다.
 * 앱이 쓴 파일에는 '인터넷에서 받음' 표시(MOTW)가 없어 Office 매크로 보호도 기대할 수 없다.
 * 그래서 매크로를 담을 수 있는 옛 Office 형식(.doc·.xls·.ppt)도 열지 않고 저장만 한다 (새 형식 .docx 등은 매크로를 못 담음).
 */
const OPENABLE = new Set([
  'pdf', 'txt', 'md', 'csv', 'tsv', 'rtf', 'json', 'log',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'heic', 'heif', 'tif', 'tiff', 'avif',
  'mp3', 'm4a', 'aac', 'wav', 'flac', 'ogg', 'oga', 'opus', 'webm', 'mp4', 'm4v', 'mov', 'avi', 'mkv',
  'docx', 'xlsx', 'pptx', 'odt', 'ods', 'odp', 'pages', 'numbers', 'key', 'hwp', 'hwpx',
  'zip', 'epub',
]);
const extOf = (name: string) => {
  const n = name.trim().replace(/[.\s]+$/, '');
  const i = n.lastIndexOf('.');
  return i > 0 ? n.slice(i + 1).toLowerCase() : '';
};
/** 바로 열지 않고 저장만 할 파일 (허용 목록 밖: 실행 파일·스크립트·바로 가기·매크로 문서·확장자 없음 등) */
export const isRunnableFile = (name: string) => !OPENABLE.has(extOf(name));

/** 첨부를 기본 앱으로 열기: 앱 캐시 폴더에 임시로 쓰고 연다. 실행 파일은 열지 않고 저장 위치만 묻는다. */
export async function openWithDefaultApp(name: string, blob: Blob) {
  if (isRunnableFile(name)) {
    await saveFileAs(name, blob);
    return;
  }
  const { appCacheDir, join } = await import('@tauri-apps/api/path');
  const { mkdir, writeFile, BaseDirectory } = await import('@tauri-apps/plugin-fs');
  const dir = `open/${Date.now().toString(36)}`;
  await mkdir(dir, { baseDir: BaseDirectory.AppCache, recursive: true });
  const safe = name.replace(/[\\/:*?"<>|]/g, '_') || 'file';
  await writeFile(`${dir}/${safe}`, await toBytes(blob), { baseDir: BaseDirectory.AppCache });
  const full = await join(await appCacheDir(), dir, safe);
  await (await import('@tauri-apps/plugin-opener')).openPath(full);
}

/** 내부 링크(note-app://note/<guid>)로 열 노트: 앱이 링크로 켜졌거나 다른 앱에서 링크를 눌렀을 때 */
export function onOpenNoteLink(fn: (guid: string) => void): () => void {
  if (!isDesktop) return () => {};
  let off: (() => void) | null = null;
  let dead = false;
  const take = async () => {
    const g = await (await core()).invoke<string | null>('take_pending_note').catch(() => null);
    if (g && !dead) fn(g);
  };
  void take();
  void import('@tauri-apps/api/webviewWindow').then(({ getCurrentWebviewWindow }) =>
    getCurrentWebviewWindow()
      .listen<string>('desktop://open-note', () => void take())
      .then((u) => (dead ? u() : (off = u))),
  );
  return () => {
    dead = true;
    off?.();
  };
}
