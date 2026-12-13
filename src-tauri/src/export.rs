//! Saves pictures of the page into Pictures/LockPaperScribbles.
//! No dialog: Kid Mode must not open other windows.

use std::fs;
use std::path::PathBuf;

const MAX_PNG_BYTES: usize = 200 * 1024 * 1024;

pub fn export_dir() -> PathBuf {
    dirs::picture_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("LockPaperScribbles")
}

/// A plain file name for the picture: "LockPaperScribbles 2026-12-13 15-04-05.png".
/// The time comes from the page (local time), checked to be digits and dashes.
fn picture_name(stamp: &str) -> Option<String> {
    let ok = !stamp.is_empty()
        && stamp.len() <= 19
        && stamp.chars().all(|c| c.is_ascii_digit() || c == '-' || c == ' ');
    ok.then(|| format!("LockPaperScribbles {stamp}.png"))
}

/// The PNG's bytes arrive as the raw request body, the time stamp in the
/// `x-stamp` header. Returns the full path it was saved to.
#[tauri::command]
pub fn export_png(request: tauri::ipc::Request) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the picture's bytes".into());
    };
    if bytes.len() < 8 || bytes.len() > MAX_PNG_BYTES || &bytes[..8] != b"\x89PNG\r\n\x1a\n" {
        return Err("not a PNG picture".into());
    }
    let stamp = request
        .headers()
        .get("x-stamp")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing time stamp")?;
    let name = picture_name(stamp).ok_or("bad time stamp")?;
    let dir = export_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let (stem, _) = name.rsplit_once('.').unwrap();
    let mut target = dir.join(&name);
    let mut n = 2;
    while target.exists() {
        target = dir.join(format!("{stem} ({n}).png"));
        n += 1;
    }
    fs::write(&target, bytes).map_err(|e| e.to_string())?;
    Ok(target.to_string_lossy().into_owned())
}

/// Opens the pictures folder in the file manager (parent mode only).
#[tauri::command]
pub fn open_export_dir() -> Result<(), String> {
    if crate::LOCKED.load(std::sync::atomic::Ordering::SeqCst) {
        return Err("not while Kid Mode is on".into());
    }
    let dir = export_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    let opener = "explorer";
    #[cfg(not(windows))]
    let opener = "xdg-open";
    std::process::Command::new(opener)
        .arg(&dir)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::picture_name;

    #[test]
    fn picture_names_are_plain() {
        assert_eq!(
            picture_name("2026-12-13 15-04-05").as_deref(),
            Some("LockPaperScribbles 2026-12-13 15-04-05.png")
        );
        assert_eq!(picture_name("../evil"), None);
        assert_eq!(picture_name("a\\b"), None);
        assert_eq!(picture_name(""), None);
    }
}
