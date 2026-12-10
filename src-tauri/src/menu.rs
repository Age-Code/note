//! 창 메뉴 막대 — Evernote 데스크톱 앱과 같은 구성(파일 · 편집 · 보기 · 노트 · 창 · 도구 · 도움말).
//!
//! - Windows·Linux: 메인 창 위쪽 메뉴 막대(설정 '메뉴 막대 숨기기'로 숨김). Mac: 화면 맨 위 메뉴 막대 + 앱 메뉴(note).
//! - 항목을 누르면 메인 창 화면 쪽에 `desktop://menu` 이벤트로 항목 id를 보낸다. 실제 동작은 모두 화면 쪽
//!   (src/desktop/menu.ts)이 맡는다. 같은 단축키를 화면 쪽 키 처리도 알고 있어서, 메뉴 단축키가
//!   웹뷰보다 먼저 잡히는 운영체제(리눅스)와 웹뷰가 먼저 받는 운영체제(Mac·Windows) 모두에서 한 번만 실행된다.
//! - 노트 메뉴 항목은 노트를 열었을 때만 켜지고, 테마·노트 너비 체크는 화면 쪽이 `set_menu_state`로 맞춘다.
//!
//! 단축키 표는 src/desktop/menu.ts의 MENU_KEYS와 같아야 한다.

use tauri::{
    menu::{CheckMenuItem, IsMenuItem, Menu, MenuItem, PredefinedMenuItem, Submenu},
    AppHandle, Manager, Wry,
};

/// 노트를 열었을 때만 켜는 항목·체크 항목 (화면 쪽이 상태를 알려 줌)
pub struct MenuHandles {
    note_items: Vec<MenuItem<Wry>>,
    logout: MenuItem<Wry>,
    sidebar: MenuItem<Wry>,
    sidebar_counts: CheckMenuItem<Wry>,
    sidebar_recent: CheckMenuItem<Wry>,
    sidebar_quick: CheckMenuItem<Wry>,
    note_shortcut: MenuItem<Wry>,
    back: MenuItem<Wry>,
    forward: MenuItem<Wry>,
    theme_system: CheckMenuItem<Wry>,
    theme_dark: CheckMenuItem<Wry>,
    theme_light: CheckMenuItem<Wry>,
    width_read: CheckMenuItem<Wry>,
    width_full: CheckMenuItem<Wry>,
    slash_on: CheckMenuItem<Wry>,
    slash_off: CheckMenuItem<Wry>,
}

/// (id, 이름, Windows·Linux 단축키, Mac 단축키). Mac에서 ⌥ 하나만 쓰는 조합은 글자 입력(⌥T = †)과 겹쳐 뺀다.
type Def = (&'static str, &'static str, Option<&'static str>, Option<&'static str>);

const FILE: &[Def] = &[
    ("new-note", "새 노트", Some("Ctrl+N"), Some("Cmd+N")),
    ("new-notebook", "새 노트북", Some("Alt+Shift+N"), Some("Cmd+Shift+N")),
    ("new-space", "새 스페이스…", Some("Alt+Shift+S"), None),
    ("new-event", "새 일정…", Some("Alt+E"), None),
    ("new-task", "새 작업…", Some("Alt+T"), None),
    ("new-tag", "새 태그…", Some("Ctrl+Shift+T"), None),
];
const FILE_IO: &[Def] = &[
    ("import", "가져오기…", None, None),
    ("note-export", "노트 내보내기…", None, None),
    ("note-export-pdf", "PDF로 노트 내보내기…", None, None),
    ("note-print", "노트 인쇄…", Some("Ctrl+P"), Some("Cmd+P")),
];
const VIEW_NAV: &[Def] = &[
    ("reload", "새로 고침", Some("Ctrl+R"), Some("Cmd+R")),
    ("force-reload", "강제 새로 고침", None, None), // Ctrl+Shift+R은 편집기 오른쪽 정렬
    ("back", "뒤로 이동", Some("Alt+Left"), Some("Cmd+[")),
    ("forward", "앞으로 이동", Some("Alt+Right"), Some("Cmd+]")),
];
const VIEW_ZOOM: &[Def] = &[
    ("zoom-reset", "실제 크기", Some("Ctrl+0"), Some("Cmd+0")),
    ("zoom-in", "확대", Some("Ctrl+="), Some("Cmd+=")),
    ("zoom-out", "축소", Some("Ctrl+-"), Some("Cmd+-")),
    ("fullscreen", "전체 화면 켜기/끄기", Some("F11"), Some("Ctrl+Cmd+F")),
];
const EDIT_FIND: &[Def] = &[
    ("search", "노트 검색…", Some("Ctrl+K"), Some("Cmd+K")),
    ("switch", "전환…", Some("Ctrl+Q"), None),
    ("scratch", "스크래치 패드 전환…", Some("Ctrl+Shift+N"), None),
];
const NOTE_OPEN: &[Def] = &[
    ("note-window", "새 창에서 열기", Some("Alt+O"), None),
    ("note-tab", "새 탭에서 열기", Some("Alt+Shift+O"), None),
    ("note-light", "라이트 편집기에서 열기", Some("Ctrl+Alt+O"), Some("Cmd+Alt+O")),
    ("note-prev", "노트 보기 이전으로 섞기", Some("Ctrl+Alt+Left"), Some("Cmd+Alt+Left")),
    ("note-next", "노트 보기 다음으로 섞기", Some("Ctrl+Alt+Right"), Some("Cmd+Alt+Right")),
];
const NOTE_SHARE: &[Def] = &[("note-share", "노트 공유…", Some("Alt+S"), None)];
const NOTE_ORG: &[Def] = &[
    ("note-move", "노트 이동…", Some("Alt+Shift+M"), None),
    ("note-copy", "다음으로 복사…", None, None),
    ("note-duplicate", "노트 복제", None, None),
];
const NOTE_TAGS: &[Def] = &[("note-tags", "태그 편집…", Some("Ctrl+Alt+T"), Some("Cmd+Alt+T"))];
const NOTE_LINK: &[Def] = &[
    ("note-shortcut", "바로가기에 추가", None, None),
    ("note-template", "템플릿으로 저장", None, None),
    ("note-link", "노트 링크 복사", Some("Ctrl+Alt+L"), Some("Cmd+Alt+L")),
    ("note-internal-link", "내부 링크 복사", Some("Ctrl+Alt+Shift+C"), Some("Cmd+Alt+Shift+C")),
];
const NOTE_TOOLS: &[Def] = &[("note-find", "찾기 및 바꾸기", Some("Ctrl+H"), Some("Cmd+Alt+F"))];
const NOTE_INFO: &[Def] = &[
    ("note-info", "노트 정보 보기…", Some("Ctrl+Shift+I"), Some("Cmd+Shift+I")),
    ("note-history", "노트 기록 보기…", None, None),
];
const NOTE_TRASH: &[Def] = &[("note-trash", "휴지통으로 이동", None, None)];
const WINDOW_TABS: &[Def] = &[
    ("new-tab", "새 탭", Some("Alt+Shift+T"), Some("Cmd+Shift+T")),
    ("next-tab", "다음 탭 표시", Some("Ctrl+Tab"), Some("Ctrl+Tab")),
    ("prev-tab", "이전 탭 표시", Some("Ctrl+Shift+Tab"), Some("Ctrl+Shift+Tab")),
];
const WINDOW_END: &[Def] = &[
    ("close-tab", "닫기", Some("Ctrl+W"), Some("Cmd+W")),
    ("minimize", "최소화", Some("Ctrl+M"), Some("Cmd+M")),
];
const HELP: &[Def] = &[
    ("help", "도움말 및 학습", None, None),
    ("support", "지원 요청 제출", None, None),
    ("feedback", "새로운 기능 제안", None, None),
];
const HELP_KEYS: &[Def] = &[("shortcuts", "단축키", Some("Ctrl+/"), Some("Cmd+/"))];
const HELP_ABOUT: &[Def] = &[
    ("check-update", "업데이트 확인…", None, None),
    ("whats-new", "릴리즈 노트", None, None),
];

fn accel(d: &Def) -> Option<&'static str> {
    if cfg!(target_os = "macos") { d.3 } else { d.2 }
}

fn items(app: &AppHandle, defs: &[Def]) -> tauri::Result<Vec<MenuItem<Wry>>> {
    defs.iter().map(|d| MenuItem::with_id(app, d.0, d.1, true, accel(d))).collect()
}

fn sep(app: &AppHandle) -> tauri::Result<PredefinedMenuItem<Wry>> {
    PredefinedMenuItem::separator(app)
}

/// 여러 묶음을 구분선으로 이어 하위 메뉴 하나로
fn submenu(app: &AppHandle, title: &str, groups: Vec<Vec<Box<dyn IsMenuItem<Wry>>>>) -> tauri::Result<Submenu<Wry>> {
    let mut all: Vec<Box<dyn IsMenuItem<Wry>>> = vec![];
    for (i, g) in groups.into_iter().enumerate() {
        if i > 0 {
            all.push(Box::new(sep(app)?));
        }
        all.extend(g);
    }
    let refs: Vec<&dyn IsMenuItem<Wry>> = all.iter().map(|b| b.as_ref()).collect();
    Submenu::with_items(app, title, true, &refs)
}

fn boxed(v: Vec<MenuItem<Wry>>) -> Vec<Box<dyn IsMenuItem<Wry>>> {
    v.into_iter().map(|i| Box::new(i) as Box<dyn IsMenuItem<Wry>>).collect()
}

pub fn build(app: &AppHandle) -> tauri::Result<(Menu<Wry>, MenuHandles)> {
    let mac = cfg!(target_os = "macos");
    let mut note_items: Vec<MenuItem<Wry>> = vec![];
    let mut note = |v: Vec<MenuItem<Wry>>| {
        note_items.extend(v.iter().cloned());
        boxed(v)
    };

    // 파일
    let file_io = items(app, FILE_IO)?;
    // 가져오기는 언제나, 내보내기·인쇄는 노트를 열었을 때만
    let mut io: Vec<Box<dyn IsMenuItem<Wry>>> = vec![Box::new(file_io[0].clone())];
    io.extend(note(file_io[1..].to_vec()));
    let mut file_groups = vec![boxed(items(app, FILE)?), io];
    let logout = MenuItem::with_id(app, "logout", "로그아웃", true, None::<&str>)?;
    file_groups.push(vec![Box::new(logout.clone())]);
    if !mac {
        file_groups.push(vec![Box::new(MenuItem::with_id(app, "quit", "note 종료", true, None::<&str>)?)]);
    }
    let file = submenu(app, "파일", file_groups)?;

    // 편집: 잘라내기·복사·붙여넣기는 운영체제 기본 항목이어야 웹뷰에서 동작한다
    let edit = submenu(
        app,
        "편집",
        vec![
            vec![Box::new(PredefinedMenuItem::undo(app, Some("실행 취소"))?), Box::new(PredefinedMenuItem::redo(app, Some("다시 실행"))?)],
            vec![
                Box::new(PredefinedMenuItem::cut(app, Some("잘라내기"))?),
                Box::new(PredefinedMenuItem::copy(app, Some("복사"))?),
                Box::new(PredefinedMenuItem::paste(app, Some("붙여넣기"))?),
                Box::new(MenuItem::with_id(app, "paste-plain", "현재 서식에 맞게 붙여넣기", true, Some(if mac { "Cmd+Alt+Shift+V" } else { "Ctrl+Shift+V" }))?),
            ],
            vec![Box::new(PredefinedMenuItem::select_all(app, Some("모두 선택"))?)],
            boxed(items(app, EDIT_FIND)?),
        ],
    )?;

    // 보기
    let theme_system = CheckMenuItem::with_id(app, "theme-system", "시스템 설정 사용", true, false, None::<&str>)?;
    let theme_dark = CheckMenuItem::with_id(app, "theme-dark", "다크 모드", true, false, None::<&str>)?;
    let theme_light = CheckMenuItem::with_id(app, "theme-light", "라이트 모드", true, false, None::<&str>)?;
    let theme = Submenu::with_items(app, "테마 모드", true, &[&theme_system, &theme_dark, &theme_light])?;
    let sidebar = MenuItem::with_id(app, "sidebar", "사이드바 숨기기", true, Some(if mac { "Cmd+Alt+S" } else { "F10" }))?;
    let sidebar_counts = CheckMenuItem::with_id(app, "sidebar-counts", "사이드바에 노트 개수 표시", true, false, None::<&str>)?;
    let sidebar_recent = CheckMenuItem::with_id(app, "sidebar-recent", "사이드바에 최근 노트 표시", true, true, None::<&str>)?;
    let sidebar_quick = CheckMenuItem::with_id(app, "sidebar-quick", "사이드바에 작업 및 이벤트 생성 버튼 표시", true, true, None::<&str>)?;
    let nav = items(app, &VIEW_NAV[2..])?;
    let (back, forward) = (nav[0].clone(), nav[1].clone());
    let view = submenu(
        app,
        "보기",
        vec![
            boxed(items(app, &VIEW_NAV[..2])?),
            boxed(nav),
            boxed(items(app, VIEW_ZOOM)?),
            vec![Box::new(sidebar.clone()), Box::new(sidebar_counts.clone()), Box::new(sidebar_recent.clone()), Box::new(sidebar_quick.clone())],
            vec![Box::new(theme)],
        ],
    )?;

    // 노트 (노트를 열었을 때만 켜짐)
    let width_read = CheckMenuItem::with_id(app, "width-read", "가독성 최적화", true, true, None::<&str>)?;
    let width_full = CheckMenuItem::with_id(app, "width-full", "창에 맞게", true, false, None::<&str>)?;
    let width = Submenu::with_items(app, "노트 폭", true, &[&width_read, &width_full])?;
    let slash_on = CheckMenuItem::with_id(app, "slash-hint-on", "인라인 힌트 표시", true, true, None::<&str>)?;
    let slash_off = CheckMenuItem::with_id(app, "slash-hint-off", "인라인 힌트 숨기기", true, false, None::<&str>)?;
    let slash = Submenu::with_items(app, "슬래시 명령어", true, &[&slash_on, &slash_off])?;
    let note_link = items(app, NOTE_LINK)?;
    let note_shortcut = note_link[0].clone();
    let mut tools = note(items(app, NOTE_TOOLS)?);
    tools.push(Box::new(width));
    tools.push(Box::new(slash));
    tools.extend(note(items(app, NOTE_INFO)?));
    let note_menu = submenu(
        app,
        "노트",
        vec![
            note(items(app, NOTE_OPEN)?),
            note(items(app, NOTE_SHARE)?),
            note(items(app, NOTE_ORG)?),
            note(items(app, NOTE_TAGS)?),
            note(note_link),
            tools,
            note(items(app, NOTE_TRASH)?),
        ],
    )?;

    // 창
    let tab_items: Vec<MenuItem<Wry>> = (1..=9)
        .map(|n| {
            let id = format!("tab-{n}");
            let acc = if mac { format!("Cmd+Ctrl+{n}") } else { format!("Ctrl+{n}") };
            MenuItem::with_id(app, id, format!("탭 선택 {n}"), true, Some(acc))
        })
        .collect::<tauri::Result<_>>()?;
    let tab_refs: Vec<&dyn IsMenuItem<Wry>> = tab_items.iter().map(|i| i as &dyn IsMenuItem<Wry>).collect();
    let pick = Submenu::with_items(app, "탭 선택", true, &tab_refs)?;
    let mut tabs = boxed(items(app, WINDOW_TABS)?);
    tabs.push(Box::new(pick));
    let window = submenu(app, "창", vec![tabs, boxed(items(app, WINDOW_END)?)])?;

    // 도구
    let tools_menu = submenu(
        app,
        "도구",
        vec![boxed(vec![
            MenuItem::with_id(app, "account", "계정 정보…", true, None::<&str>)?,
            MenuItem::with_id(app, "settings", "설정", true, Some(if mac { "Cmd+," } else { "Ctrl+," }))?,
        ])],
    )?;

    // 도움말
    let about = tauri::menu::AboutMetadata { name: Some("note".into()), version: Some(app.package_info().version.to_string()), ..Default::default() };
    let help = submenu(
        app,
        "도움말",
        vec![
            boxed(items(app, HELP)?),
            boxed(items(app, HELP_KEYS)?),
            boxed(items(app, HELP_ABOUT)?),
            vec![Box::new(PredefinedMenuItem::about(app, Some("note 정보"), Some(about.clone()))?)],
        ],
    )?;

    let menu = if mac {
        let app_menu = Submenu::with_items(
            app,
            "note",
            true,
            &[
                &PredefinedMenuItem::about(app, Some("note 정보"), Some(about))?,
                &sep(app)?,
                &MenuItem::with_id(app, "settings", "설정…", true, None::<&str>)?,
                &sep(app)?,
                &PredefinedMenuItem::services(app, Some("서비스"))?,
                &sep(app)?,
                &PredefinedMenuItem::hide(app, Some("note 가리기"))?,
                &PredefinedMenuItem::hide_others(app, Some("기타 가리기"))?,
                &PredefinedMenuItem::show_all(app, Some("모두 보기"))?,
                &sep(app)?,
                &PredefinedMenuItem::quit(app, Some("note 끝내기"))?,
            ],
        )?;
        Menu::with_items(app, &[&app_menu, &file, &edit, &view, &note_menu, &window, &tools_menu, &help])?
    } else {
        Menu::with_items(app, &[&file, &edit, &view, &note_menu, &window, &tools_menu, &help])?
    };
    for i in &note_items {
        i.set_enabled(false)?;
    }
    Ok((menu, MenuHandles { note_items, logout, sidebar, sidebar_counts, sidebar_recent, sidebar_quick, note_shortcut, back, forward, theme_system, theme_dark, theme_light, width_read, width_full, slash_on, slash_off }))
}

/// 화면 쪽이 알려 주는 상태: 노트를 열었는지, 테마, 노트 너비
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub fn set_menu_state(app: AppHandle, note_open: bool, theme: String, full_width: bool, user: Option<String>, sidebar_hidden: bool, slash_hint: bool, recent_shown: bool, counts_shown: bool, quick_shown: bool, shortcut: bool, can_back: bool, can_forward: bool) {
    let Some(h) = app.try_state::<MenuHandles>() else { return };
    for i in &h.note_items {
        let _ = i.set_enabled(note_open);
    }
    // theme: "system" | "dark" | "light" (시스템 설정 사용이면 그것만 체크)
    let _ = h.theme_system.set_checked(theme == "system");
    let _ = h.theme_dark.set_checked(theme == "dark");
    let _ = h.theme_light.set_checked(theme == "light");
    let _ = h.logout.set_text(match user.as_deref() {
        Some(u) if !u.is_empty() => format!("{u} 로그아웃"),
        _ => "로그아웃".into(),
    });
    let _ = h.sidebar.set_text(if sidebar_hidden { "사이드바 보이기" } else { "사이드바 숨기기" });
    let _ = h.sidebar_recent.set_checked(recent_shown);
    let _ = h.sidebar_counts.set_checked(counts_shown);
    let _ = h.sidebar_quick.set_checked(quick_shown);
    let _ = h.note_shortcut.set_text(if shortcut { "바로가기에서 삭제" } else { "바로가기에 추가" });
    let _ = h.back.set_enabled(can_back);
    let _ = h.forward.set_enabled(can_forward);
    let _ = h.slash_on.set_checked(slash_hint);
    let _ = h.slash_off.set_checked(!slash_hint);
    let _ = h.width_read.set_checked(!full_width);
    let _ = h.width_full.set_checked(full_width);
}

/// 메뉴 막대 숨기기·보이기 (Windows·Linux 메인 창). Mac은 화면 맨 위 메뉴라 숨기지 않는다.
#[tauri::command]
pub fn set_menu_bar_visible(app: AppHandle, visible: bool) {
    if cfg!(target_os = "macos") {
        return;
    }
    if let Some(w) = app.get_webview_window(crate::MAIN) {
        let _ = if visible { w.show_menu() } else { w.hide_menu() };
    }
}
