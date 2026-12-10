//! 폴더 동기화 (Evernote 설정 › 폴더 동기화): 사용자가 고른 폴더의 새 파일을 노트로 가져온다.
//!
//! 화면(웹뷰)은 아무 경로나 읽을 수 없다. 폴더는 여기서 연 '폴더 고르기' 창으로 사용자가 직접 고른 것만
//! 목록(app_config_dir/sync-folders.json)에 넣고, 훑기·읽기는 그 폴더 안의 파일로만 한다.
//! 숨김 파일·바로가기(심볼릭 링크)는 건너뛴다.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
    time::UNIX_EPOCH,
};

use serde::Serialize;
use tauri::{ipc::Response, AppHandle, Manager, State};
use tauri_plugin_dialog::DialogExt;

/// 한 폴더에서 훑을 최대 파일 수와 깊이, 읽을 최대 크기
const MAX_FILES: usize = 5000;
const MAX_DEPTH: usize = 8;
const MAX_READ: u64 = 100 * 1024 * 1024;

#[derive(Default)]
pub struct SyncFolders(Mutex<Option<Vec<PathBuf>>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderFile {
    /// 폴더 기준 경로 (구분자는 /)
    rel: String,
    size: u64,
    modified: u64,
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("sync-folders.json"))
}

fn load(app: &AppHandle, state: &SyncFolders) -> Result<Vec<PathBuf>, String> {
    let mut g = state.0.lock().map_err(|_| "잠금 실패")?;
    if g.is_none() {
        let list: Vec<String> = fs::read_to_string(store_path(app)?)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        *g = Some(list.into_iter().map(PathBuf::from).collect());
    }
    Ok(g.clone().unwrap_or_default())
}

fn save(app: &AppHandle, state: &SyncFolders, list: Vec<PathBuf>) -> Result<(), String> {
    let p = store_path(app)?;
    if let Some(dir) = p.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let strs: Vec<String> = list.iter().map(|p| p.to_string_lossy().into_owned()).collect();
    fs::write(&p, serde_json::to_string(&strs).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    *state.0.lock().map_err(|_| "잠금 실패")? = Some(list);
    Ok(())
}

/// 목록에 있는 폴더인지 확인하고 그 경로를 돌려준다
fn allowed_root(app: &AppHandle, state: &SyncFolders, root: &str) -> Result<PathBuf, String> {
    let list = load(app, state)?;
    let want = PathBuf::from(root);
    list.into_iter().find(|p| *p == want).ok_or_else(|| "연결하지 않은 폴더입니다.".to_string())
}

fn hidden(name: &std::ffi::OsStr) -> bool {
    let s = name.to_string_lossy();
    s.starts_with('.') || s.starts_with('~') || s.eq_ignore_ascii_case("desktop.ini") || s.eq_ignore_ascii_case("thumbs.db")
}

/// 폴더 고르기 창을 열어 고른 폴더를 목록에 넣는다. 취소하면 None
#[tauri::command]
pub async fn folder_sync_pick(app: AppHandle, state: State<'_, SyncFolders>) -> Result<Option<String>, String> {
    let Some(picked) = app.dialog().file().set_title("동기화할 폴더 고르기").blocking_pick_folder() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(|e| e.to_string())?;
    let path = fs::canonicalize(&path).map_err(|e| e.to_string())?;
    if !path.is_dir() {
        return Err("폴더가 아닙니다.".into());
    }
    let mut list = load(&app, &state)?;
    if !list.contains(&path) {
        list.push(path.clone());
        save(&app, &state, list)?;
    }
    Ok(Some(path.to_string_lossy().into_owned()))
}

/// 연결해 둔 폴더 목록
#[tauri::command]
pub fn folder_sync_roots(app: AppHandle, state: State<'_, SyncFolders>) -> Result<Vec<String>, String> {
    Ok(load(&app, &state)?.iter().map(|p| p.to_string_lossy().into_owned()).collect())
}

/// 폴더 연결 끊기 (폴더와 이미 가져온 노트는 그대로)
#[tauri::command]
pub fn folder_sync_forget(app: AppHandle, state: State<'_, SyncFolders>, root: String) -> Result<(), String> {
    let want = PathBuf::from(root);
    let list: Vec<PathBuf> = load(&app, &state)?.into_iter().filter(|p| *p != want).collect();
    save(&app, &state, list)
}

fn walk(base: &Path, dir: &Path, depth: usize, recursive: bool, out: &mut Vec<FolderFile>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        if out.len() >= MAX_FILES {
            return;
        }
        if hidden(&entry.file_name()) {
            continue;
        }
        // 심볼릭 링크는 따라가지 않는다 (폴더 밖으로 나갈 수 있음)
        let Ok(ft) = entry.file_type() else { continue };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        if ft.is_dir() {
            if recursive && depth < MAX_DEPTH {
                walk(base, &path, depth + 1, recursive, out);
            }
            continue;
        }
        if !ft.is_file() {
            continue;
        }
        let Ok(meta) = entry.metadata() else { continue };
        let Ok(rel) = path.strip_prefix(base) else { continue };
        let rel = rel.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
        let modified = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
        out.push(FolderFile { rel, size: meta.len(), modified });
    }
}

/// 폴더 안 파일 목록 (recursive면 하위 폴더까지)
#[tauri::command]
pub async fn folder_sync_scan(app: AppHandle, state: State<'_, SyncFolders>, root: String, recursive: bool) -> Result<Vec<FolderFile>, String> {
    let base = allowed_root(&app, &state, &root)?;
    if !base.is_dir() {
        return Err("폴더를 찾을 수 없습니다. 옮기거나 지웠는지 확인하세요.".into());
    }
    let mut out = Vec::new();
    walk(&base, &base, 0, recursive, &mut out);
    Ok(out)
}

/// 폴더 안 파일 하나 읽기 (바이트 그대로)
#[tauri::command]
pub async fn folder_sync_read(app: AppHandle, state: State<'_, SyncFolders>, root: String, rel: String) -> Result<Response, String> {
    let base = allowed_root(&app, &state, &root)?;
    if rel.split('/').any(|p| p.is_empty() || p == "." || p == "..") {
        return Err("잘못된 경로".into());
    }
    let path = fs::canonicalize(base.join(&rel)).map_err(|e| e.to_string())?;
    if !path.starts_with(&base) || !path.is_file() {
        return Err("폴더 밖 파일은 읽을 수 없습니다.".into());
    }
    let meta = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
    if meta.len() > MAX_READ {
        return Err("파일이 너무 큽니다.".into());
    }
    Ok(Response::new(fs::read(&path).map_err(|e| e.to_string())?))
}
