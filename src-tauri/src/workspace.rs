use crate::agents::home;
use crate::git::git;
use serde::Serialize;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::UNIX_EPOCH;

const TEXT_LIMIT: u64 = 8 * 1024 * 1024;
const FILES_LIMIT: usize = 50_000;
const HITS_LIMIT: usize = 400;
const LINE_LIMIT: usize = 300;
const SKIPPED: [&str; 8] = [".git", "node_modules", "target", ".venv", "__pycache__", ".next", "Pods", "DerivedData"];

#[derive(Serialize)]
pub struct Entry {
    name: String,
    path: String,
    folder: bool,
}

#[derive(Serialize)]
pub struct Text {
    text: String,
    stamp: String,
}

#[derive(Serialize, PartialEq, Debug)]
pub struct Hit {
    path: String,
    line: u32,
    text: String,
}

fn stamp(path: &Path) -> Result<String, String> {
    let meta = fs::metadata(path).map_err(|e| e.to_string())?;
    let time = meta.modified().map_err(|e| e.to_string())?;
    let nanos = time.duration_since(UNIX_EPOCH).unwrap_or_default().as_nanos();
    Ok(format!("{nanos}-{}", meta.len()))
}

fn list(path: &Path) -> Result<Vec<Entry>, String> {
    let mut out: Vec<Entry> = fs::read_dir(path)
        .map_err(|e| e.to_string())?
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().into_owned();
            if name == ".git" || name == ".DS_Store" {
                return None;
            }
            let path = e.path();
            Some(Entry { name, folder: path.is_dir(), path: path.to_string_lossy().into_owned() })
        })
        .collect();
    out.sort_by_cached_key(|e| (!e.folder, e.name.to_lowercase()));
    Ok(out)
}

fn read(path: &Path) -> Result<Text, String> {
    let meta = fs::metadata(path).map_err(|_| "This file no longer exists.".to_string())?;
    if !meta.is_file() {
        return Err("This is not a file.".into());
    }
    if meta.len() > TEXT_LIMIT {
        return Err("This file is over 8 MB, too large to edit here.".into());
    }
    let stamp = stamp(path)?;
    let bytes = fs::read(path).map_err(|e| e.to_string())?;
    if bytes.contains(&0) {
        return Err("This is a binary file.".into());
    }
    let text = String::from_utf8(bytes).map_err(|_| "This file is not UTF-8 text.".to_string())?;
    Ok(Text { text, stamp })
}

fn write(path: &Path, text: &str, expected: Option<&str>) -> Result<String, String> {
    if let Some(expected) = expected {
        if stamp(path).is_ok_and(|now| now != expected) {
            return Err("changed".into());
        }
    }
    let mut file = fs::File::create(path).map_err(|e| e.to_string())?;
    file.write_all(text.as_bytes()).and_then(|_| file.sync_all()).map_err(|e| e.to_string())?;
    stamp(path)
}

fn named(path: &str) -> Result<PathBuf, String> {
    let path = PathBuf::from(path);
    let name = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
    if name.trim().is_empty() || path.components().any(|c| c.as_os_str() == "..") {
        return Err("That name can't be used.".into());
    }
    if fs::symlink_metadata(&path).is_ok() {
        return Err(format!("{name} already exists."));
    }
    Ok(path)
}

fn walk(root: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut open = vec![root.to_path_buf()];
    while let Some(dir) = open.pop() {
        for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            let name = entry.file_name();
            if kind.is_dir() {
                if !SKIPPED.iter().any(|s| name == *s) {
                    open.push(entry.path());
                }
            } else if name != ".DS_Store" {
                if let Ok(p) = entry.path().strip_prefix(root) {
                    out.push(p.to_string_lossy().into_owned());
                }
            }
            if out.len() >= FILES_LIMIT {
                return out;
            }
        }
    }
    out.sort();
    out
}

fn hits(raw: &[u8]) -> Vec<Hit> {
    String::from_utf8_lossy(raw)
        .split('\n')
        .filter_map(|l| {
            let mut parts = l.splitn(3, '\0');
            let path = parts.next()?.to_string();
            let line = parts.next()?.parse().ok()?;
            let text = parts.next()?.trim().chars().take(LINE_LIMIT).collect();
            Some(Hit { path, line, text })
        })
        .take(HITS_LIMIT)
        .collect()
}

#[tauri::command]
pub async fn dir_list(path: String) -> Result<Vec<Entry>, String> {
    list(Path::new(&path))
}

#[tauri::command]
pub async fn text_read(path: String) -> Result<Text, String> {
    read(Path::new(&path))
}

#[tauri::command]
pub async fn text_write(path: String, text: String, expected: Option<String>) -> Result<String, String> {
    write(Path::new(&path), &text, expected.as_deref())
}

#[tauri::command]
pub async fn text_stamp(path: String) -> Option<String> {
    stamp(Path::new(&path)).ok()
}

#[tauri::command]
pub async fn path_create(path: String, folder: bool) -> Result<(), String> {
    let path = named(&path)?;
    let parent = if folder { Some(path.as_path()) } else { path.parent() };
    if let Some(p) = parent {
        fs::create_dir_all(p).map_err(|e| e.to_string())?;
    }
    if !folder {
        fs::File::create_new(&path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn path_rename(from: String, to: String) -> Result<(), String> {
    let same = from.to_lowercase() == to.to_lowercase();
    let to = if same { PathBuf::from(to) } else { named(&to)? };
    fs::rename(from, to).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn path_trash(path: String) -> Result<(), String> {
    let path = PathBuf::from(path);
    let tool = Path::new("/usr/bin/trash");
    if tool.exists() {
        let out = tokio::process::Command::new(tool).arg(&path).output().await.map_err(|e| e.to_string())?;
        if out.status.success() {
            return Ok(());
        }
    }
    let name = path.file_name().ok_or("That can't be moved to the Trash.")?.to_string_lossy().into_owned();
    let trash = home().join(".Trash");
    let mut target = trash.join(&name);
    let mut n = 2;
    while fs::symlink_metadata(&target).is_ok() {
        target = trash.join(format!("{name} {n}"));
        n += 1;
    }
    fs::rename(&path, target).map_err(|e| format!("Couldn't move it to the Trash: {e}"))
}

#[tauri::command]
pub async fn project_files(cwd: String) -> Result<Vec<String>, String> {
    if let Ok((true, out)) = git(&cwd, &["ls-files", "-z", "--cached", "--others", "--exclude-standard"]).await {
        let mut files: Vec<String> = String::from_utf8_lossy(&out)
            .split('\0')
            .filter(|f| !f.is_empty())
            .take(FILES_LIMIT)
            .map(String::from)
            .collect();
        files.dedup();
        return Ok(files);
    }
    Ok(walk(Path::new(&cwd)))
}

#[tauri::command]
pub async fn project_search(cwd: String, query: String) -> Result<Vec<Hit>, String> {
    if query.trim().is_empty() {
        return Ok(Vec::new());
    }
    let mut args = vec!["grep", "-n", "-I", "-z", "-F", "--full-name", "--no-color", "--max-count=40"];
    if !query.chars().any(char::is_uppercase) {
        args.push("-i");
    }
    let repo = matches!(git(&cwd, &["rev-parse", "--is-inside-work-tree"]).await, Ok((true, _)));
    args.push(if repo { "--untracked" } else { "--no-index" });
    args.extend(["-e", &query, "--", "."]);
    args.retain(|a| *a != "--full-name");
    git(&cwd, &args).await.map(|(_, out)| hits(&out))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn folder(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("rcode-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn a_changed_file_is_not_overwritten() {
        let dir = folder("write");
        let file = dir.join("a.txt");
        let first = write(&file, "one", None).unwrap();
        let second = write(&file, "two!", Some(&first)).unwrap();
        fs::write(&file, "someone else").unwrap();
        assert_eq!(write(&file, "three", Some(&second)), Err("changed".into()));
        assert_eq!(read(&file).unwrap().text, "someone else");
        assert!(write(&file, "three", None).is_ok());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn binary_files_stay_closed() {
        let dir = folder("binary");
        fs::write(dir.join("a.bin"), [1, 0, 2]).unwrap();
        fs::write(dir.join("b.txt"), [0xff, 0xfe]).unwrap();
        assert!(read(&dir.join("a.bin")).is_err());
        assert!(read(&dir.join("b.txt")).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn folders_come_first_and_names_are_checked() {
        let dir = folder("list");
        fs::create_dir(dir.join("zeta")).unwrap();
        fs::create_dir(dir.join(".git")).unwrap();
        fs::write(dir.join("Alpha.ts"), "").unwrap();
        fs::write(dir.join("beta.ts"), "").unwrap();
        let names: Vec<String> = list(&dir).unwrap().into_iter().map(|e| e.name).collect();
        assert_eq!(names, ["zeta", "Alpha.ts", "beta.ts"]);
        assert!(named(&dir.join("beta.ts").to_string_lossy()).is_err());
        assert!(named(&format!("{}/../x", dir.display())).is_err());
        assert!(named(&dir.join("new.ts").to_string_lossy()).is_ok());
        fs::remove_dir_all(dir).unwrap();
    }

    #[tokio::test]
    async fn search_finds_text_outside_and_inside_git() {
        let dir = folder("search");
        fs::write(dir.join("a b.ts"), "x\nconst Fail = 1:2\n").unwrap();
        let cwd = dir.to_string_lossy().into_owned();
        let want = vec![Hit { path: "a b.ts".into(), line: 2, text: "const Fail = 1:2".into() }];
        assert_eq!(project_search(cwd.clone(), "fail = 1:".into()).await.unwrap(), want);
        assert_eq!(project_search(cwd.clone(), "FAIL".into()).await.unwrap(), vec![]);
        assert_eq!(project_files(cwd.clone()).await.unwrap(), ["a b.ts"]);
        git(&cwd, &["init", "-q"]).await.unwrap();
        assert_eq!(project_search(cwd.clone(), "fail = 1:".into()).await.unwrap(), want);
        assert_eq!(project_files(cwd).await.unwrap(), ["a b.ts"]);
        fs::remove_dir_all(dir).unwrap();
    }
}
