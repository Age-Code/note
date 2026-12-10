//! note 데스크톱 셸.
//!
//! 화면은 웹 앱(React)을 그대로 쓰고, 여기서는 데스크톱에만 있는 것만 맡는다.
//! - 트레이(메뉴 막대) 아이콘과 메뉴: 열기, 빠른 메모, 새 노트, 종료
//! - 전역 단축키(앱이 뒤에 있어도 동작): 빠른 메모, 새 노트 창, 검색
//! - 별도 노트 창, 빠른 메모 창
//! - 창을 닫으면 끝내지 않고 숨김(트레이에서 다시 열기), 앱을 한 번만 실행, 창 크기·위치 기억
//!
//! 화면 쪽과는 이벤트 이름 `desktop://…`로 주고받는다 (src/desktop/bridge.ts).

mod folders;
mod menu;

use std::sync::atomic::{AtomicBool, Ordering};

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

#[cfg(desktop)]
use tauri_plugin_global_shortcut::{Code, GlobalShortcutExt, Modifiers, Shortcut, ShortcutState};

/// 진짜로 끝내는 중인지 (아니면 메인 창 닫기 = 숨기기)
static QUITTING: AtomicBool = AtomicBool::new(false);

pub(crate) const MAIN: &str = "main";
const QUICK: &str = "quick";

fn show_main(app: &AppHandle) -> Option<WebviewWindow> {
    let w = app.get_webview_window(MAIN)?;
    let _ = w.unminimize();
    let _ = w.show();
    let _ = w.set_focus();
    Some(w)
}

/// 메인 창을 앞으로 가져오고 화면 쪽에 동작을 알린다
fn main_action(app: &AppHandle, event: &str) {
    if let Some(w) = show_main(app) {
        let _ = w.emit(event, ());
    }
}

/// 빠른 메모 창 (작고 항상 위). 이미 있으면 다시 보여 준다.
fn show_quick(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(QUICK) {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
        let _ = w.emit("desktop://quick-shown", ());
        return;
    }
    let _ = WebviewWindowBuilder::new(app, QUICK, WebviewUrl::default())
        .title("빠른 메모 - note")
        .inner_size(440.0, 340.0)
        .min_inner_size(320.0, 240.0)
        .always_on_top(true)
        .disable_drag_drop_handler()
        .skip_taskbar(true)
        .center()
        .build();
}

/// 노트를 별도 창으로 연다. 창 이름(label)이 `note-<guid>`라서 화면 쪽이 어떤 노트인지 안다.
#[tauri::command]
fn open_note_window(app: AppHandle, guid: String, title: Option<String>) -> Result<(), String> {
    if guid.is_empty() || !guid.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("잘못된 노트 id".into());
    }
    let label = format!("note-{guid}");
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.unminimize();
        let _ = w.show();
        return w.set_focus().map_err(|e| e.to_string());
    }
    let title = title.filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "제목 없음".into());
    WebviewWindowBuilder::new(&app, label, WebviewUrl::default())
        .title(format!("{title} - note"))
        .inner_size(820.0, 760.0)
        .min_inner_size(420.0, 320.0)
        .zoom_hotkeys_enabled(true)
        // 파일 끌어 놓기는 에디터(HTML)가 직접 받는다
        .disable_drag_drop_handler()
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(desktop)]
struct Shortcuts {
    quick: Shortcut,
    note_window: Shortcut,
    search: Shortcut,
}

/// 명세 ⑤ §2-4의 전역 단축키 (Mac ⌃⌘N · ⌃⌥⌘N · ⌃⌘E, Windows·Linux Ctrl+Alt+H · Ctrl+Alt+N · Shift+Ctrl+K)
#[cfg(desktop)]
fn shortcuts() -> Shortcuts {
    if cfg!(target_os = "macos") {
        Shortcuts {
            quick: Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SUPER), Code::KeyN),
            note_window: Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT | Modifiers::SUPER), Code::KeyN),
            search: Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SUPER), Code::KeyE),
        }
    } else {
        Shortcuts {
            quick: Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyH),
            note_window: Shortcut::new(Some(Modifiers::CONTROL | Modifiers::ALT), Code::KeyN),
            search: Shortcut::new(Some(Modifiers::CONTROL | Modifiers::SHIFT), Code::KeyK),
        }
    }
}

/// 전역 단축키 켜기·끄기 (설정에서 부름). 다른 앱이 이미 쓰는 단축키는 건너뛰고 그 목록을 돌려준다.
#[tauri::command]
fn set_global_shortcuts(app: AppHandle, enabled: bool) -> Vec<String> {
    #[cfg(desktop)]
    {
        let gs = app.global_shortcut();
        let _ = gs.unregister_all();
        if !enabled {
            return vec![];
        }
        let s = shortcuts();
        let mut failed = vec![];
        for sc in [s.quick, s.note_window, s.search] {
            if gs.register(sc).is_err() {
                failed.push(sc.into_string());
            }
        }
        failed
    }
    #[cfg(not(desktop))]
    {
        let _ = (app, enabled);
        vec![]
    }
}

fn build_tray(app: &AppHandle) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "note 열기", true, None::<&str>)?;
    let quick = MenuItem::with_id(app, "quick", "빠른 메모", true, None::<&str>)?;
    let new_note = MenuItem::with_id(app, "new-note", "새 노트", true, None::<&str>)?;
    let search = MenuItem::with_id(app, "search", "노트 검색", true, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "note 끝내기", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &quick, &new_note, &search, &sep, &quit])?;
    let icon = tauri::image::Image::from_bytes(include_bytes!("../icons/tray.png"))?;
    TrayIconBuilder::with_id("note-tray")
        .icon(icon)
        .tooltip("note")
        .menu(&menu)
        .show_menu_on_left_click(cfg!(target_os = "macos"))
        .on_menu_event(|app, e| on_menu(app, e.id().as_ref()))
        .on_tray_icon_event(|tray, e| {
            // Windows·Linux: 왼쪽 클릭하면 창 열기 (Mac은 메뉴가 뜬다)
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = e {
                if !cfg!(target_os = "macos") {
                    show_main(tray.app_handle());
                }
            }
        })
        .build(app)?;
    Ok(())
}

/// 메뉴(트레이·창 메뉴 막대) 항목을 눌렀을 때. 트레이 항목은 여기서, 메뉴 막대 항목은 화면 쪽(desktop://menu)이 처리한다.
fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => {
            show_main(app);
        }
        "quick" => show_quick(app),
        "new-note-window" => main_action(app, "desktop://new-note-window"),
        "quit" => {
            QUITTING.store(true, Ordering::SeqCst);
            app.exit(0);
        }
        // 테마·노트 폭 체크 항목은 눌린 순간 체크가 뒤집히므로, 화면 쪽이 실제 상태로 다시 맞춘다(set_menu_state)
        other => {
            if let Some(w) = show_main(app) {
                let _ = w.emit("desktop://menu", other.to_string());
            }
        }
    }
}

/// 내부 링크 `note-app://note/<guid>` (Evernote '내부 링크 복사'): 다른 앱에서 누르면 이 앱이 그 노트를 연다
const NOTE_SCHEME: &str = "note-app";

/// 앱이 링크로 켜졌을 때 화면이 아직 듣기 전이면 여기 두었다가 화면이 가져간다
#[derive(Default)]
struct PendingNote(std::sync::Mutex<Option<String>>);

fn note_guid_of(url: &tauri::Url) -> Option<String> {
    if url.scheme() != NOTE_SCHEME || url.host_str() != Some("note") {
        return None;
    }
    let g = url.path().trim_matches('/');
    (!g.is_empty() && g.len() <= 64 && g.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then(|| g.to_string())
}

fn open_note_links(app: &AppHandle, urls: Vec<tauri::Url>) {
    for url in urls {
        let Some(guid) = note_guid_of(&url) else { continue };
        if let Some(p) = app.try_state::<PendingNote>() {
            if let Ok(mut g) = p.0.lock() {
                *g = Some(guid.clone());
            }
        }
        if let Some(w) = show_main(app) {
            let _ = w.emit("desktop://open-note", guid);
        }
    }
}

/// 화면이 시작할 때·링크 알림을 받을 때 열 노트를 가져간다 (한 번만)
#[tauri::command]
fn take_pending_note(state: tauri::State<'_, PendingNote>) -> Option<String> {
    state.0.lock().ok().and_then(|mut g| g.take())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();

    #[cfg(desktop)]
    {
        // 두 번째로 실행하면 새로 뜨지 않고 이미 떠 있는 창을 앞으로
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main(app);
        }));
        builder = builder
            .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, Some(vec!["--hidden"])))
            .plugin(
                tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(|app, sc, e| {
                        if e.state() != ShortcutState::Pressed {
                            return;
                        }
                        let s = shortcuts();
                        if sc == &s.quick {
                            show_quick(app);
                        } else if sc == &s.note_window {
                            main_action(app, "desktop://new-note-window");
                        } else if sc == &s.search {
                            main_action(app, "desktop://search");
                        }
                    })
                    .build(),
            );
    }

    builder
        .plugin(tauri_plugin_deep_link::init())
        .manage(PendingNote::default())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        // 서버 요청은 Rust 쪽 HTTP로 (src/desktop/bridge.ts desktopFetch)
        .plugin(tauri_plugin_http::init())
        .plugin(tauri_plugin_notification::init())
        // 빠른 메모 창은 늘 가운데에서 열리게 위치를 기억하지 않는다
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_denylist(&[QUICK])
                // 보이기·숨기기는 직접 정한다 (자동 실행이면 숨긴 채로 시작)
                .with_state_flags(tauri_plugin_window_state::StateFlags::all() & !tauri_plugin_window_state::StateFlags::VISIBLE)
                .build(),
        )
        .manage(folders::SyncFolders::default())
        .invoke_handler(tauri::generate_handler![
            open_note_window,
            set_global_shortcuts,
            menu::set_menu_state,
            menu::set_menu_bar_visible,
            folders::folder_sync_pick,
            folders::folder_sync_roots,
            folders::folder_sync_forget,
            folders::folder_sync_scan,
            folders::folder_sync_read,
            take_pending_note
        ])
        .setup(|app| {
            // 내부 링크(note-app://): 켜져 있을 때 누르면 on_open_url, 링크로 켜졌으면 get_current
            #[cfg(desktop)]
            {
                use tauri_plugin_deep_link::DeepLinkExt;
                // 윈도우·리눅스는 설치본이 아니어도(개발·휴대용) 이 실행 파일을 링크 처리기로 등록
                #[cfg(any(windows, target_os = "linux"))]
                if let Err(e) = app.deep_link().register_all() {
                    eprintln!("내부 링크 처리기를 등록하지 못했습니다: {e}");
                }
                if let Ok(Some(urls)) = app.deep_link().get_current() {
                    open_note_links(app.handle(), urls);
                }
                let h = app.handle().clone();
                app.deep_link().on_open_url(move |e| open_note_links(&h, e.urls()));
            }
            // 트레이를 못 만드는 환경(일부 리눅스 데스크톱)에서도 앱은 뜨게 한다
            if let Err(e) = build_tray(app.handle()) {
                eprintln!("트레이 아이콘을 만들지 못했습니다: {e}");
            }
            // 메뉴 막대: Mac은 앱 전체(화면 맨 위), Windows·Linux는 메인 창에만 (빠른 메모·노트 창에는 없음)
            let (bar, handles) = menu::build(app.handle())?;
            app.manage(handles);
            #[cfg(target_os = "macos")]
            app.set_menu(bar)?;
            #[cfg(not(target_os = "macos"))]
            if let Some(w) = app.get_webview_window(MAIN) {
                w.set_menu(bar)?;
            }
            app.on_menu_event(|app, e| on_menu(app, e.id().as_ref()));
            // 로그인 시 자동 실행(--hidden)이면 창을 띄우지 않고 트레이에만 둔다
            if !std::env::args().any(|a| a == "--hidden") {
                show_main(app.handle());
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // 메인 창 닫기 = 숨기기 (트레이·Dock에서 다시 열기). 끝내기는 트레이 메뉴나 ⌘Q.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == MAIN && !QUITTING.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("note 데스크톱 앱을 시작하지 못했습니다")
        .run(|app, event| match event {
            RunEvent::ExitRequested { .. } => QUITTING.store(true, Ordering::SeqCst),
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => {
                show_main(app);
            }
            _ => {
                let _ = app;
            }
        });
}
