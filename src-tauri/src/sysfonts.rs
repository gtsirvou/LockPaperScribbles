//! Lists the fonts installed on this computer, for the font picker's
//! "From this computer" view, and reads one when the parent adds it.
//!
//! Folders searched:
//! - Windows: `%WINDIR%\Fonts` and `%LOCALAPPDATA%\Microsoft\Windows\Fonts`
//!   (fonts installed "for me only").
//! - Linux: `/usr/share/fonts`, `/usr/local/share/fonts`,
//!   `~/.local/share/fonts` and `~/.fonts`, with their subfolders.
//!
//! Only the regular face of each family is listed (no Bold/Italic copies),
//! and only the first font of a `.ttc` collection, matching what the page's
//! own reader (src/fontparse.js) loads.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

const EXTS: &[&str] = &["ttf", "otf", "ttc"];
const MAX_BYTES: u64 = 40 * 1024 * 1024;

#[derive(Serialize, Clone)]
pub struct SystemFont {
    path: String,
    family: String,
    /// Code points with a glyph, as merged [from, to] ranges.
    ranges: Vec<[u32; 2]>,
}

fn font_dirs() -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    #[cfg(windows)]
    {
        let win = std::env::var_os("WINDIR").map(PathBuf::from).unwrap_or_else(|| "C:\\Windows".into());
        dirs.push(win.join("Fonts"));
        if let Some(local) = dirs::data_local_dir() {
            dirs.push(local.join("Microsoft").join("Windows").join("Fonts"));
        }
    }
    #[cfg(not(windows))]
    {
        dirs.push("/usr/share/fonts".into());
        dirs.push("/usr/local/share/fonts".into());
        if let Some(home) = dirs::home_dir() {
            dirs.push(home.join(".local/share/fonts"));
            dirs.push(home.join(".fonts"));
        }
    }
    dirs.into_iter().filter_map(|d| d.canonicalize().ok()).collect()
}

fn is_font_file(p: &Path) -> bool {
    p.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| EXTS.contains(&e.to_ascii_lowercase().as_str()))
}

fn collect(dir: &Path, depth: u32, out: &mut Vec<PathBuf>) {
    let Ok(rd) = fs::read_dir(dir) else { return };
    for entry in rd.flatten() {
        let p = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() && depth < 6 {
            collect(&p, depth + 1, out);
        } else if meta.is_file() && meta.len() <= MAX_BYTES && is_font_file(&p) {
            out.push(p);
        }
    }
}

/// The family name (name ID 1, English first), which keeps weights such as
/// "Arial Black" apart from "Arial".
fn family_name(face: &ttf_parser::Face) -> Option<String> {
    let mut best: Option<(u8, String)> = None;
    for name in face.names() {
        if name.name_id != ttf_parser::name_id::FAMILY {
            continue;
        }
        let Some(text) = name.to_string() else { continue };
        let text = text.trim().to_string();
        if text.is_empty() {
            continue;
        }
        let rank = if name.language_id == 0x409 { 0 } else { 1 };
        if best.as_ref().map_or(true, |(r, _)| rank < *r) {
            best = Some((rank, text));
        }
    }
    best.map(|(_, t)| t)
}

fn coverage(face: &ttf_parser::Face) -> Vec<[u32; 2]> {
    let mut cps = Vec::new();
    if let Some(cmap) = face.tables().cmap {
        for sub in cmap.subtables {
            if !sub.is_unicode() {
                continue;
            }
            sub.codepoints(|cp| {
                if sub.glyph_index(cp).is_some_and(|g| g.0 != 0) {
                    cps.push(cp);
                }
            });
        }
    }
    cps.sort_unstable();
    cps.dedup();
    let mut ranges: Vec<[u32; 2]> = Vec::new();
    for cp in cps {
        match ranges.last_mut() {
            Some(r) if cp == r[1] + 1 => r[1] = cp,
            _ => ranges.push([cp, cp]),
        }
    }
    ranges
}

/// How far a face is from plain Regular (lower is better).
fn regular_distance(face: &ttf_parser::Face) -> u32 {
    let w = face.weight().to_number() as i32;
    (w - 400).unsigned_abs() + if face.is_italic() || face.is_oblique() { 1000 } else { 0 }
}

fn scan() -> Vec<SystemFont> {
    let mut files = Vec::new();
    for dir in font_dirs() {
        collect(&dir, 0, &mut files);
    }
    // family -> (distance from Regular, font)
    let mut best: HashMap<String, (u32, SystemFont)> = HashMap::new();
    for path in files {
        let Ok(data) = fs::read(&path) else { continue };
        let Ok(face) = ttf_parser::Face::parse(&data, 0) else { continue };
        let Some(family) = family_name(&face) else { continue };
        let dist = regular_distance(&face);
        if best.get(&family).is_some_and(|(d, _)| *d <= dist) {
            continue;
        }
        let ranges = coverage(&face);
        if ranges.is_empty() {
            continue;
        }
        let font = SystemFont { path: path.to_string_lossy().into_owned(), family: family.clone(), ranges };
        best.insert(family, (dist, font));
    }
    let mut list: Vec<SystemFont> = best.into_values().map(|(_, f)| f).collect();
    list.sort_by_key(|f| f.family.to_lowercase());
    list
}

/// The installed fonts (one regular face per family), sorted by name.
/// Reads every font file once, so it runs off the main thread.
#[tauri::command]
pub async fn system_fonts() -> Result<Vec<SystemFont>, String> {
    tauri::async_runtime::spawn_blocking(scan).await.map_err(|e| e.to_string())
}

/// The bytes of one installed font. Only files inside the font folders
/// above can be read.
#[tauri::command]
pub fn system_font_read(path: String) -> Result<tauri::ipc::Response, String> {
    let real = Path::new(&path).canonicalize().map_err(|e| e.to_string())?;
    if !is_font_file(&real) || !font_dirs().iter().any(|d| real.starts_with(d)) {
        return Err("not an installed font".into());
    }
    fs::read(&real).map(tauri::ipc::Response::new).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_installed_fonts() {
        let list = scan();
        eprintln!("{} families", list.len());
        assert!(!list.is_empty());
        // No Bold/Italic duplicates of one family.
        let mut names: Vec<_> = list.iter().map(|f| f.family.as_str()).collect();
        names.dedup();
        assert_eq!(names.len(), list.len());
        #[cfg(windows)]
        {
            let arial = list.iter().find(|f| f.family == "Arial").expect("Arial");
            assert!(arial.path.to_lowercase().ends_with("arial.ttf"), "{}", arial.path);
            assert!(list.iter().any(|f| f.family == "Arial Black"));
        }
    }

    #[test]
    fn refuses_files_outside_font_folders() {
        assert!(system_font_read(file!().into()).is_err());
        let cargo = concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml");
        assert!(system_font_read(cargo.into()).is_err());
    }
}
