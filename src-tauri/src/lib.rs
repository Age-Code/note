//! note 데스크톱 셸.
//!
//! 화면은 웹 앱(React)을 그대로 쓰고, 여기서는 데스크톱에만 있는 것만 맡는다.
//! - 트레이(메뉴 막대) 아이콘과 메뉴: 열기, 빠른 메모, 새 노트, 종료
//! - 전역 단축키(앱이 뒤에 있어도 동작): 빠른 메모, 새 노트 창, 검색
//! - 별도 노트 창, 빠른 메모 창
//! - 창을 닫으면 끝내지 않고 숨김(트레이에서 다시 열기), 앱을 한 번만 실행, 창 크기·위치 기억
//!
//! 화면 쪽과는 이벤트 이름 `desktop://…`로 주고받는다 (src/desktop/bridge.ts).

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

const MAIN: &str = "main";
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
        .title("빠른 메모 · note")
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
        .title(format!("{title} · note"))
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

/// Mac 메뉴 막대 (한국어). 복사·붙여넣기 같은 편집 항목이 있어야 Mac 웹뷰에서 ⌘C·⌘V가 동작한다.
/// ⌘W·⇧⌘T 같은 탭 단축키는 화면 쪽이 처리하므로 메뉴에 단축키를 달지 않는다.
#[cfg(target_os = "macos")]
fn build_mac_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    use tauri::menu::{AboutMetadata, Submenu};
    let about = AboutMetadata { name: Some("note".into()), version: Some(app.package_info().version.to_string()), ..Default::default() };
    let app_menu = Submenu::with_items(
        app,
        "note",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("note 정보"), Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "settings", "설정…", true, Some("CmdOrCtrl+,"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, Some("서비스"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, Some("note 가리기"))?,
            &PredefinedMenuItem::hide_others(app, Some("기타 가리기"))?,
            &PredefinedMenuItem::show_all(app, Some("모두 보기"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, Some("note 끝내기"))?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        "파일",
        true,
        &[
            &MenuItem::with_id(app, "new-note", "새 노트", true, None::<&str>)?,
            &MenuItem::with_id(app, "new-tab", "새 탭", true, None::<&str>)?,
            &MenuItem::with_id(app, "new-note-window", "새 노트 창", true, None::<&str>)?,
            &MenuItem::with_id(app, "quick", "빠른 메모", true, None::<&str>)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "편집",
        true,
        &[
            &PredefinedMenuItem::undo(app, Some("실행 취소"))?,
            &PredefinedMenuItem::redo(app, Some("다시 실행"))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, Some("오려두기"))?,
            &PredefinedMenuItem::copy(app, Some("복사하기"))?,
            &PredefinedMenuItem::paste(app, Some("붙여넣기"))?,
            &PredefinedMenuItem::select_all(app, Some("전체 선택"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "search", "노트 검색", true, None::<&str>)?,
        ],
    )?;
    let view = Submenu::with_items(app, "보기", true, &[&PredefinedMenuItem::fullscreen(app, Some("전체 화면"))?])?;
    let window = Submenu::with_items(
        app,
        "윈도우",
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some("최소화"))?,
            &PredefinedMenuItem::maximize(app, Some("확대/축소"))?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "open", "note 창 보기", true, None::<&str>)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window])
}

/// 메뉴(트레이·Mac 메뉴 막대) 항목을 눌렀을 때
fn on_menu(app: &AppHandle, id: &str) {
    match id {
        "open" => {
            show_main(app);
        }
        "quick" => show_quick(app),
        "new-note" => main_action(app, "desktop://new-note"),
        "new-tab" => main_action(app, "desktop://new-tab"),
        "new-note-window" => main_action(app, "desktop://new-note-window"),
        "search" => main_action(app, "desktop://search"),
        "settings" => main_action(app, "desktop://settings"),
        "quit" => {
            QUITTING.store(true, Ordering::SeqCst);
            app.exit(0);
        }
        _ => {}
    }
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
        .invoke_handler(tauri::generate_handler![open_note_window, set_global_shortcuts])
        .setup(|app| {
            // 트레이를 못 만드는 환경(일부 리눅스 데스크톱)에서도 앱은 뜨게 한다
            if let Err(e) = build_tray(app.handle()) {
                eprintln!("트레이 아이콘을 만들지 못했습니다: {e}");
            }
            #[cfg(target_os = "macos")]
            {
                let menu = build_mac_menu(app.handle())?;
                app.set_menu(menu)?;
                app.on_menu_event(|app, e| on_menu(app, e.id().as_ref()));
            }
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
