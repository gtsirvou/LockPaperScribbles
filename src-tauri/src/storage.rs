//! Saves the page and settings as one JSON file in the user's profile:
//! `%APPDATA%\words4kids\state.json` on Windows,
//! `~/.local/share/words4kids/state.json` on Linux.

use std::fs;
use std::path::PathBuf;

fn data_dir() -> PathBuf {
    dirs::data_dir()
        .unwrap_or_else(std::env::temp_dir)
        .join("words4kids")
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
