use crate::agents::{command, home};
use crate::store::{data_dir, write_atomic};
use serde::Serialize;
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::AppHandle;
use tokio::io::AsyncWriteExt;

const NOTES: &str = "revo667.md";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Project {
    name: String,
    path: String,
    marked: bool,
    git: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Notes {
    path: Option<String>,
    text: String,
}

fn hub() -> PathBuf {
    std::env::var_os("REVO667_HOME").map(PathBuf::from).unwrap_or_else(|| home().join(".revo667"))
}

async fn revo(cwd: &str, args: &[&str], input: Option<&str>) -> Result<String, String> {
    let bin = hub().join("bin/revo");
    if !bin.is_file() {
        return Err("revo not found (~/.revo667/bin/revo)".into());
    }
    let mut child = command(&bin)
        .await
        .args(args)
        .current_dir(cwd)
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("revo failed: {e}"))?;
    if let (Some(text), Some(mut stdin)) = (input, child.stdin.take()) {
        stdin.write_all(text.as_bytes()).await.map_err(|e| e.to_string())?;
    }
    let out = child.wait_with_output().await.map_err(|e| e.to_string())?;
    if out.status.success() {
        Ok(String::from_utf8_lossy(&out.stdout).trim().to_string())
    } else {
        Err(String::from_utf8_lossy(&out.stderr).trim().to_string())
    }
}

fn added_file(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(data_dir(app)?.join("projects.json"))
}

fn added(app: &AppHandle) -> Vec<String> {
    added_file(app)
        .ok()
        .and_then(|p| fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default()
}

fn registered() -> Vec<String> {
    let raw = fs::read(hub().join("registry.json")).unwrap_or_default();
    let value: Value = serde_json::from_slice(&raw).unwrap_or_default();
    value["projects"]
        .as_array()
        .map(|a| a.iter().filter_map(|p| p["path"].as_str().map(String::from)).collect())
        .unwrap_or_default()
}

fn describe(path: &str) -> Option<Project> {
    let p = Path::new(path);
    p.is_dir().then(|| Project {
        name: p.file_name().unwrap_or_default().to_string_lossy().into_owned(),
        path: path.to_string(),
        marked: p.join(NOTES).exists(),
        git: p.join(".git").exists(),
    })
}

#[tauri::command]
pub async fn projects_list(app: AppHandle) -> Vec<Project> {
    let mut paths = registered();
    for p in added(&app) {
        if !paths.contains(&p) {
            paths.push(p);
        }
    }
    paths.iter().filter_map(|p| describe(p)).collect()
}

#[tauri::command]
pub async fn project_add(app: AppHandle, path: String) -> Result<Project, String> {
    let real = fs::canonicalize(&path).map_err(|e| e.to_string())?.to_string_lossy().into_owned();
    let project = describe(&real).ok_or("folder not found")?;
    let mut list = added(&app);
    if !list.contains(&real) && !registered().contains(&real) {
        list.push(real);
        write_atomic(&added_file(&app)?, &serde_json::to_string(&list).unwrap_or_default())?;
    }
    Ok(project)
}

#[tauri::command]
pub async fn project_remove(app: AppHandle, path: String) -> Result<(), String> {
    let list: Vec<String> = added(&app).into_iter().filter(|p| *p != path).collect();
    write_atomic(&added_file(&app)?, &serde_json::to_string(&list).unwrap_or_default())
}

#[tauri::command]
pub async fn revo_worktree(cwd: String, name: String) -> Result<String, String> {
    if name.starts_with('-') {
        return Err("invalid worktree name".into());
    }
    let out = revo(&cwd, &["wt", &name], None).await?;
    out.lines().last().map(String::from).ok_or_else(|| "could not get the worktree path".into())
}

#[tauri::command]
pub async fn revo_mark(cwd: String) -> Result<String, String> {
    revo(&cwd, &["mark"], None).await
}

#[tauri::command]
pub async fn revo_handoff(cwd: String, agent: String, body: String) -> Result<String, String> {
    if !crate::agents::AGENTS.contains(&agent.as_str()) {
        return Err("bilinmeyen ajan".into());
    }
    revo(&cwd, &["devret", &agent], Some(&body)).await
}

fn find_notes(cwd: &str) -> Option<PathBuf> {
    Path::new(cwd).ancestors().map(|d| d.join(NOTES)).find(|p| p.exists())
}

#[tauri::command]
pub async fn notes_read(cwd: String) -> Result<Notes, String> {
    match find_notes(&cwd) {
        Some(p) => Ok(Notes {
            text: fs::read_to_string(&p).map_err(|e| e.to_string())?,
            path: Some(p.to_string_lossy().into_owned()),
        }),
        None => Ok(Notes { path: None, text: String::new() }),
    }
}

#[tauri::command]
pub async fn notes_write(cwd: String, text: String, expected: String) -> Result<(), String> {
    let path = find_notes(&cwd).ok_or("revo667.md yok")?;
    let current = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    if current != expected {
        return Err("The file changed in the meantime. Reload it and try again.".into());
    }
    write_atomic(&path, &text)
}
