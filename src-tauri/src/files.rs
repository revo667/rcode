use crate::store::data_dir;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

const READ_LIMIT: u64 = 40 * 1024 * 1024;
const LEFTOVER: Duration = Duration::from_secs(60 * 60);

#[derive(Serialize)]
pub struct FileInfo {
    path: String,
    name: String,
    size: u64,
    folder: bool,
}

fn clean(name: &str) -> String {
    let last = name.rsplit(['/', '\\']).next().unwrap_or_default();
    let text: String = last.chars().filter(|c| !c.is_control() && *c != ':').collect();
    let text = text.trim().trim_start_matches('.');
    let (stem, end) = match text.rfind('.') {
        Some(i) if text.len() - i <= 12 => text.split_at(i),
        _ => (text, ""),
    };
    let stem: String = stem.chars().take(80).collect();
    if stem.is_empty() {
        format!("file{end}")
    } else {
        format!("{stem}{end}")
    }
}

fn save(root: &Path, name: &str, bytes: &[u8]) -> Result<PathBuf, String> {
    let stamp = SystemTime::now().duration_since(UNIX_EPOCH).map_err(|e| e.to_string())?.as_nanos();
    let dir = root.join(format!("ek-{stamp}"));
    fs::create_dir_all(root).map_err(|e| e.to_string())?;
    fs::create_dir(&dir).map_err(|e| e.to_string())?;
    let path = dir.join(clean(name));
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

fn sweep(root: &Path, keep: &[String], age: Duration) {
    for entry in fs::read_dir(root).into_iter().flatten().flatten() {
        let path = entry.path();
        let ours = entry.file_name().to_string_lossy().starts_with("ek-")
            && entry.file_type().is_ok_and(|t| t.is_dir());
        let old = entry
            .metadata()
            .and_then(|m| m.modified())
            .is_ok_and(|t| t.elapsed().unwrap_or_default() >= age);
        if ours && old && !keep.iter().any(|k| Path::new(k).starts_with(&path)) {
            let _ = fs::remove_dir_all(path);
        }
    }
}

#[tauri::command]
pub async fn file_info(path: String) -> Result<FileInfo, String> {
    let real = Path::new(&path);
    let meta = fs::metadata(real).map_err(|_| format!("file not found: {path}"))?;
    Ok(FileInfo {
        name: real.file_name().unwrap_or(real.as_os_str()).to_string_lossy().into_owned(),
        size: meta.len(),
        folder: meta.is_dir(),
        path,
    })
}

#[tauri::command]
pub async fn file_read(path: String) -> Result<String, String> {
    let meta = fs::metadata(&path).map_err(|_| format!("file not found: {path}"))?;
    if !meta.is_file() || meta.len() > READ_LIMIT {
        return Err("the file is too large to read".into());
    }
    fs::read(&path).map(|b| STANDARD.encode(b)).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn attachment_save(app: AppHandle, name: String, data: String) -> Result<String, String> {
    let bytes = STANDARD.decode(data).map_err(|e| e.to_string())?;
    let path = save(&data_dir(&app)?.join("attachments"), &name, &bytes)?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn attachments_sweep(app: AppHandle, keep: Vec<String>) -> Result<(), String> {
    sweep(&data_dir(&app)?.join("attachments"), &keep, LEFTOVER);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_stay_inside() {
        assert_eq!(clean("../../etc/passwd"), "passwd");
        assert_eq!(clean("Ekran Resmi 2026-12-23.png"), "Ekran Resmi 2026-12-23.png");
        assert_eq!(clean(".."), "file");
        assert_eq!(clean(""), "file");
        assert_eq!(clean(&format!("{}.png", "ş".repeat(300))), format!("{}.png", "ş".repeat(80)));
    }

    #[test]
    fn sweep_only_removes_unused_copies() {
        let root = std::env::temp_dir().join(format!("rcode-ek-{}", std::process::id()));
        let used = save(&root, "a.png", b"a").unwrap();
        let unused = save(&root, "b.png", b"b").unwrap();
        fs::create_dir(root.join("baska")).unwrap();
        let keep = [used.to_string_lossy().into_owned()];
        sweep(&root, &keep, Duration::from_secs(60));
        assert!(unused.exists());
        sweep(&root, &keep, Duration::ZERO);
        assert!(used.exists() && !unused.exists() && root.join("baska").exists());
        fs::remove_dir_all(root).unwrap();
    }
}
