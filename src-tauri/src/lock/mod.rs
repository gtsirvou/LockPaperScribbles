//! Platform-specific Kid Mode lock.

#[cfg(target_os = "linux")]
mod lin;
#[cfg(windows)]
pub mod win;

/// Writes a line to the LPS_DEBUG log (Windows only; a no-op elsewhere).
pub fn debug_note(_msg: &str) {
    #[cfg(windows)]
    win::debug_log(_msg);
}

use crate::{Combo, LockReport};
use tauri::{AppHandle, WebviewWindow};

/// Locks keyboard and mouse to the window. Fullscreen and always-on-top
/// are already set by the caller.
pub fn engage(app: &AppHandle, window: &WebviewWindow, combo: &Combo, allow_layout: bool) -> LockReport {
    #[cfg(windows)]
    return win::engage(app, window, combo, allow_layout);
    #[cfg(target_os = "linux")]
    return lin::engage(app, window, combo, allow_layout);
    #[cfg(not(any(windows, target_os = "linux")))]
    {
        let _ = (app, window, combo, allow_layout);
        LockReport {
            level: "partial",
            notes: vec!["Only fullscreen is available on this system.".into()],
        }
    }
}

pub fn release(app: &AppHandle) {
    #[cfg(windows)]
    win::release(app);
    #[cfg(target_os = "linux")]
    lin::release(app);
    #[cfg(not(any(windows, target_os = "linux")))]
    let _ = app;
}

pub fn session_kind() -> String {
    if cfg!(windows) {
        return "windows".into();
    }
    if cfg!(target_os = "linux") {
        let wayland = std::env::var_os("WAYLAND_DISPLAY").is_some()
            || std::env::var("XDG_SESSION_TYPE").map(|v| v == "wayland").unwrap_or(false);
        // GDK_BACKEND=x11 forces the app onto XWayland, where grabs mostly work.
        let forced_x11 = std::env::var("GDK_BACKEND").map(|v| v.starts_with("x11")).unwrap_or(false);
        return if wayland && !forced_x11 { "wayland" } else { "x11" }.into();
    }
    "other".into()
}

pub fn platform_notes(session: &str) -> Vec<String> {
    match session {
        "windows" => vec![
            "Ctrl+Alt+Del and Win+L can't be blocked: Windows reserves them.".into(),
            "Touchscreen edge swipes and touchpad gestures may still work.".into(),
        ],
        "x11" => vec![
            "Ctrl+Alt+F1…F7 (switch to a text console) can't be blocked.".into(),
        ],
        "wayland" => vec![
            "This is a Wayland desktop: how much Kid Mode blocks depends on the desktop. Some system shortcuts (like Super or Alt+Tab) may still work.".into(),
            "On desktops that block everything, the exit keys are the only way out of Kid Mode, so make sure you know them.".into(),
        ],
        _ => vec!["Only fullscreen is available on this system.".into()],
    }
}
