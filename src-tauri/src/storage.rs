//! Saves the page and settings as one JSON file in the user's profile:
//! `%APPDATA%\LockPaperScribbles\state.json` on Windows,
//! `~/.local/share/LockPaperScribbles/state.json` on Linux.

use std::fs;
use std::path::PathBuf;

fn data_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("LockPaperScribbles")
}

/// The app used to be called words4kids. On the first start under the new
/// name, copy the old page, settings and added fonts across (the old folder
/// is left as it was, as a backup).
pub fn migrate_old_data() {
    let Some(base) = dirs::data_dir() else { return };
    let _ = copy_old_data(&base.join("words4kids"), &base.join("LockPaperScribbles"));
}

fn copy_old_data(old: &std::path::Path, new: &std::path::Path) -> std::io::Result<bool> {
    if new.join("state.json").exists() || !old.join("state.json").is_file() {
        return Ok(false);
    }
    fs::create_dir_all(new.join("fonts"))?;
    if let Ok(entries) = fs::read_dir(old.join("fonts")) {
        for e in entries.flatten() {
            let to = new.join("fonts").join(e.file_name());
            if e.path().is_file() && !to.exists() {
                fs::copy(e.path(), to)?;
            }
        }
    }
    // The page last, so an interrupted copy is simply tried again next start.
    fs::copy(old.join("state.json"), new.join("state.json"))?;
    Ok(true)
}

#[tauri::command]
pub fn load_state() -> Option<String> {
    fs::read_to_string(data_dir().join("state.json")).ok()
}

#[tauri::command]
pub fn save_state(data: String) -> Result<(), String> {
    let dir = data_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    // Write to a temp file first so a crash never leaves a half-written page.
    let tmp = dir.join("state.json.tmp");
    fs::write(&tmp, data).map_err(|e| e.to_string())?;
    fs::rename(&tmp, dir.join("state.json")).map_err(|e| e.to_string())
}

// ---------- Fonts the parent added ----------
// Kept as plain files in `<data dir>/fonts`; the page reads and checks them.

const FONT_EXTS: &[&str] = &["ttf", "otf", "ttc", "woff"];
const MAX_FONT_BYTES: usize = 40 * 1024 * 1024;

fn fonts_dir() -> PathBuf {
    data_dir().join("fonts")
}

/// A bare file name with a font extension, or None (no folders, no `..`).
fn font_file_name(name: &str) -> Option<String> {
    let name = name.trim();
    if name.is_empty() || name.contains(['/', '\\', ':']) || name.starts_with('.') {
        return None;
    }
    let ext = name.rsplit_once('.')?.1.to_ascii_lowercase();
    FONT_EXTS.contains(&ext.as_str()).then(|| name.to_string())
}

/// Undoes the page's encodeURIComponent (headers must be ASCII).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// File names of the added fonts, sorted.
#[tauri::command]
pub fn user_fonts() -> Vec<String> {
    let mut names: Vec<String> = fs::read_dir(fonts_dir())
        .map(|rd| {
            rd.filter_map(|e| e.ok())
                .filter(|e| e.path().is_file())
                .filter_map(|e| e.file_name().to_str().and_then(font_file_name))
                .collect()
        })
        .unwrap_or_default();
    names.sort_by_key(|n| n.to_lowercase());
    names
}

/// The bytes of one added font, sent to the page as an ArrayBuffer.
#[tauri::command]
pub fn user_font_read(name: String) -> Result<tauri::ipc::Response, String> {
    let name = font_file_name(&name).ok_or("bad font name")?;
    fs::read(fonts_dir().join(name))
        .map(tauri::ipc::Response::new)
        .map_err(|e| e.to_string())
}

/// Saves a font the page has already checked. The bytes come as the raw
/// request body, the original file name in the `x-font-name` header.
/// Returns the name it was saved under (made unique if needed).
#[tauri::command]
pub fn user_font_add(request: tauri::ipc::Request) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected the font's bytes".into());
    };
    if bytes.is_empty() || bytes.len() > MAX_FONT_BYTES {
        return Err("font file is empty or too big".into());
    }
    let header = request
        .headers()
        .get("x-font-name")
        .and_then(|v| v.to_str().ok())
        .ok_or("missing font name")?;
    let name = font_file_name(&percent_decode(header)).ok_or("not a font file name")?;
    let dir = fonts_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let (stem, ext) = name.rsplit_once('.').unwrap();
    let mut target = name.clone();
    let mut n = 2;
    while dir.join(&target).exists() {
        target = format!("{stem} ({n}).{ext}");
        n += 1;
    }
    fs::write(dir.join(&target), bytes).map_err(|e| e.to_string())?;
    Ok(target)
}

#[tauri::command]
pub fn user_font_remove(name: String) -> Result<(), String> {
    let name = font_file_name(&name).ok_or("bad font name")?;
    match fs::remove_file(fonts_dir().join(name)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names() {
        assert_eq!(font_file_name("Fun Font.TTF").as_deref(), Some("Fun Font.TTF"));
        assert!(font_file_name("../x.ttf").is_none());
        assert!(font_file_name("a\\x.otf").is_none());
        assert!(font_file_name("C:x.otf").is_none());
        assert!(font_file_name("x.woff2").is_none());
        assert!(font_file_name("x.exe").is_none());
        assert!(font_file_name(".ttf").is_none());
    }

    #[test]
    fn decode() {
        assert_eq!(percent_decode("%CE%93%CE%B5%CE%B9%CE%AC%20x.ttf"), "Γειά x.ttf");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("a%2"), "a%2");
    }

    #[test]
    fn copies_old_data_once() {
        let root = std::env::temp_dir().join(format!("lps-migrate-{}", std::process::id()));
        let (old, new) = (root.join("words4kids"), root.join("LockPaperScribbles"));
        fs::create_dir_all(old.join("fonts")).unwrap();
        fs::write(old.join("state.json"), "OLD").unwrap();
        fs::write(old.join("fonts").join("a.ttf"), "F").unwrap();
        assert!(copy_old_data(&old, &new).unwrap());
        assert_eq!(fs::read_to_string(new.join("state.json")).unwrap(), "OLD");
        assert!(new.join("fonts").join("a.ttf").is_file());
        assert!(old.join("state.json").is_file(), "old folder is kept");
        fs::write(new.join("state.json"), "NEW").unwrap();
        assert!(!copy_old_data(&old, &new).unwrap(), "never overwrites");
        assert_eq!(fs::read_to_string(new.join("state.json")).unwrap(), "NEW");
        let _ = fs::remove_dir_all(&root);
    }
}
