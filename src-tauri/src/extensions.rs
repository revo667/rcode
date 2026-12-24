use crate::agents;
use crate::sessions::{self, ProcEvent};
use crate::store::data_dir;
use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::AppHandle;
use tokio::io::AsyncWriteExt;

const TOOL_LIMIT: Duration = Duration::from_secs(20);

#[derive(Serialize)]
pub struct Output {
    code: Option<i32>,
    stdout: String,
    stderr: String,
}

#[derive(Serialize)]
pub struct Found {
    path: String,
    ours: bool,
}

fn valid(id: &str) -> bool {
    !id.is_empty() && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

fn folder(root: &Path, id: &str) -> Result<PathBuf, String> {
    if !valid(id) {
        return Err("invalid extension id".into());
    }
    Ok(root.join("extensions").join(id))
}

async fn locate(root: &Path, id: &str, program: &str) -> Option<Found> {
    if program.contains('/') {
        return None;
    }
    let dir = folder(root, id).ok()?;
    for own in [dir.join("node_modules/.bin").join(program), dir.join("bin").join(program)] {
        if own.is_file() {
            return Some(Found { path: own.to_string_lossy().into_owned(), ours: true });
        }
    }
    let shared = agents::path().await.split(':').map(|d| Path::new(d).join(program)).find(|p| p.is_file());
    if let Some(path) = shared {
        let stub = path.starts_with("/usr/bin");
        let shim = fs::canonicalize(&path).is_ok_and(|p| p.file_name().is_some_and(|n| n == "rustup"));
        if !stub && !shim {
            return Some(Found { path: path.to_string_lossy().into_owned(), ours: false });
        }
        if shim {
            let out = agents::command("rustup").await.args(["which", program]).stdin(Stdio::null()).output().await.ok()?;
            let real = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return (out.status.success() && !real.is_empty()).then_some(Found { path: real, ours: false });
        }
    }
    if cfg!(target_os = "macos") && matches!(program, "clangd" | "sourcekit-lsp") {
        let ready = agents::command("xcode-select").await.arg("-p").stdin(Stdio::null()).output().await.ok()?;
        if ready.status.success() {
            let out = agents::command("xcrun").await.args(["-f", program]).stdin(Stdio::null()).output().await.ok()?;
            let real = String::from_utf8_lossy(&out.stdout).trim().to_string();
            return (out.status.success() && !real.is_empty()).then_some(Found { path: real, ours: false });
        }
    }
    None
}

#[tauri::command]
pub async fn tools_find(app: AppHandle, wanted: HashMap<String, String>) -> Result<HashMap<String, Found>, String> {
    let root = data_dir(&app)?;
    let mut out = HashMap::new();
    for (id, program) in wanted {
        if let Some(found) = locate(&root, &id, &program).await {
            out.insert(id, found);
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn extension_install(
    app: AppHandle,
    session: String,
    id: String,
    program: String,
    args: Vec<String>,
    events: Channel<ProcEvent>,
) -> Result<(), String> {
    let dir = folder(&data_dir(&app)?, &id)?;
    let bin = agents::path()
        .await
        .split(':')
        .map(|d| Path::new(d).join(&program))
        .find(|p| p.is_file())
        .ok_or_else(|| format!("{program} isn't installed on this Mac"))?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let mut cmd = agents::command(bin).await;
    cmd.args(args.iter().map(|a| a.replace("{dir}", &dir.to_string_lossy())))
        .current_dir(&dir)
        .env("GOBIN", dir.join("bin"))
        .env("HOMEBREW_NO_AUTO_UPDATE", "1")
        .env("NO_COLOR", "1");
    sessions::attach(app, session, cmd, &program, events)
}

#[tauri::command]
pub async fn extension_remove(app: AppHandle, id: String) -> Result<(), String> {
    let dir = folder(&data_dir(&app)?, &id)?;
    if dir.is_dir() {
        fs::remove_dir_all(dir).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn server_start(
    app: AppHandle,
    session: String,
    program: String,
    args: Vec<String>,
    cwd: String,
    events: Channel<ProcEvent>,
) -> Result<(), String> {
    let mut cmd = agents::command(&program).await;
    cmd.args(args).current_dir(cwd);
    sessions::attach_framed(app, session, cmd, &program, events)
}

#[tauri::command]
pub async fn tool_run(program: String, args: Vec<String>, cwd: String, input: String, seconds: Option<u64>) -> Result<Output, String> {
    let mut child = agents::command(&program)
        .await
        .args(args)
        .current_dir(cwd)
        .env("NO_COLOR", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdin = child.stdin.take().ok_or("could not open stdin")?;
    let feed = async move {
        let _ = stdin.write_all(input.as_bytes()).await;
        drop(stdin);
    };
    let run = async { tokio::join!(feed, child.wait_with_output()).1 };
    let limit = seconds.map_or(TOOL_LIMIT, Duration::from_secs);
    let out = tokio::time::timeout(limit, run)
        .await
        .map_err(|_| format!("it took longer than {} seconds", limit.as_secs()))?
        .map_err(|e| e.to_string())?;
    Ok(Output {
        code: out.status.code(),
        stdout: String::from_utf8_lossy(&out.stdout).into_owned(),
        stderr: String::from_utf8_lossy(&out.stderr).into_owned(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extension_folders_stay_inside() {
        let root = Path::new("/data");
        assert_eq!(folder(root, "typescript").unwrap(), Path::new("/data/extensions/typescript"));
        assert!(folder(root, "../threads").is_err());
        assert!(folder(root, "").is_err());
    }

    #[tokio::test]
    async fn tools_read_stdin_and_report_codes() {
        let big = "x".repeat(300_000);
        let out = tool_run("/bin/cat".into(), vec![], "/tmp".into(), big.clone(), None).await.unwrap();
        assert_eq!(out.stdout, big);
        let failed = tool_run("/bin/sh".into(), vec!["-c".into(), "echo no >&2; exit 3".into()], "/tmp".into(), String::new(), Some(5)).await.unwrap();
        assert_eq!((failed.code, failed.stderr.trim()), (Some(3), "no"));
    }
}
