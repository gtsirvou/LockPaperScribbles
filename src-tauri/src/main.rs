// Hide the console window on Windows in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod export;
mod lock;
mod storage;
mod sysfonts;

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Emitter, Manager, WindowEvent};

/// True while Kid Mode is engaged.
pub static LOCKED: AtomicBool = AtomicBool::new(false);

/// The parent's exit combination, as recorded by the frontend
/// (`code` is a `KeyboardEvent.code`, e.g. "F5" or "KeyQ").
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Combo {
    pub ctrl: bool,
    pub shift: bool,
    pub alt: bool,
    pub code: String,
}

/// What the lock managed to do on this machine.
#[derive(Debug, Clone, Serialize)]
pub struct LockReport {
    /// "full" when keyboard and mouse are both locked down, "partial" otherwise.
    pub level: &'static str,
    pub notes: Vec<String>,
}

#[derive(Serialize)]
struct PlatformInfo {
    os: &'static str,
    /// "windows", "x11", "wayland" or "other".
    session: String,
    notes: Vec<String>,
    /// Testing aid: start Kid Mode at launch when LPS_AUTOLOCK is set.
    autolock: bool,
    keylock: bool,
}

#[tauri::command]
fn platform_info() -> PlatformInfo {
    let session = lock::session_kind();
    PlatformInfo {
        os: std::env::consts::OS,
        notes: lock::platform_notes(&session),
        session,
        autolock: std::env::var_os("LPS_AUTOLOCK").is_some(),
        // The web engine's own fullscreen + Keyboard Lock is what stops the
        // Win key on Windows (WebView2). WebKitGTK on Linux aborts when the
        // page goes fullscreen on top of the fullscreen window, so it's
        // Windows only; LPS_FORCE_KEYLOCK=1 turns it on elsewhere for testing.
        keylock: !skipped("keylock")
            && (cfg!(windows) || std::env::var_os("LPS_FORCE_KEYLOCK").is_some()),
    }
}

#[tauri::command]
fn lock_kid(app: AppHandle, combo: Combo, allow_layout: Option<bool>) -> Result<LockReport, String> {
    let win = app
        .get_webview_window("main")
        .ok_or_else(|| "main window not found".to_string())?;
    if LOCKED.swap(true, Ordering::SeqCst) {
        return Ok(LockReport { level: "full", notes: vec![] });
    }
    let step = |m: &str| {
        if cfg!(target_os = "linux") && std::env::var_os("LPS_DEBUG").is_some() {
            eprintln!("[lps lock] {m}");
        }
    };
    if !skipped("topmost") {
        step("set_always_on_top");
        let _ = win.set_always_on_top(true);
    }
    if !skipped("fullscreen") {
        step("set_fullscreen");
        let _ = win.set_fullscreen(true);
    }
    step("set_focus");
    let _ = win.set_focus();
    Ok(lock::engage(&app, &win, &combo, allow_layout.unwrap_or(true)))
}

/// Troubleshooting: LPS_SKIP=topmost,fullscreen,keylock leaves out parts of
/// Kid Mode, to find which one causes a problem.
pub fn skipped(part: &str) -> bool {
    std::env::var("LPS_SKIP").map_or(false, |v| v.split(',').any(|p| p.trim() == part))
}

#[tauri::command]
fn unlock_kid(app: AppHandle) {
    unlock(&app);
}

/// Lets the page add a line to the LPS_DEBUG log.
#[tauri::command]
fn debug_note(msg: String) {
    lock::debug_note(&format!("page: {msg}"));
}

/// Leaves Kid Mode. Safe to call from any thread and more than once.
pub fn unlock(app: &AppHandle) {
    if !LOCKED.swap(false, Ordering::SeqCst) {
        return;
    }
    lock::release(app);
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.set_fullscreen(false);
        let _ = win.set_always_on_top(false);
        let _ = win.set_focus();
    }
    let _ = app.emit("kid-unlocked", ());
}

fn main() {
    // Kid Mode's keyboard guard runs as a helper copy of this exe.
    #[cfg(windows)]
    {
        let args: Vec<String> = std::env::args().collect();
        if args.get(1).map(String::as_str) == Some("--kid-hook") {
            lock::win::helper_main(&args[2..]);
            return;
        }
    }

    storage::migrate_old_data();

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            platform_info,
            lock_kid,
            unlock_kid,
            debug_note,
            storage::load_state,
            storage::save_state,
            storage::user_fonts,
            storage::user_font_read,
            storage::user_font_add,
            storage::user_font_remove,
            sysfonts::system_fonts,
            sysfonts::system_font_read,
            export::export_png,
            export::open_export_dir
        ])
        .setup(|app| {
            // Show the version next to the name in the title bar.
            if let Some(w) = app.get_webview_window("main") {
                let title = format!("LockPaperScribbles {}", app.package_info().version);
                let _ = w.set_title(&title);
            }
            Ok(())
        })
        .on_window_event(|_window, event| {
            // The window cannot be closed while Kid Mode is on.
            if let WindowEvent::CloseRequested { api, .. } = event {
                if LOCKED.load(Ordering::SeqCst) {
                    api.prevent_close();
                }
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running lockpaperscribbles");
}
