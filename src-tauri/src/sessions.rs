use crate::agents;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc;

const MESSAGE_LIMIT: usize = 64 * 1024 * 1024;

#[derive(Default)]
pub struct Sessions(Mutex<HashMap<String, Session>>);

struct Session {
    pid: u32,
    stdin: mpsc::UnboundedSender<String>,
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ProcEvent {
    Line { line: String },
    Stderr { line: String },
    Exit { code: Option<i32> },
}

#[derive(Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct StartOptions {
    model: Option<String>,
    effort: Option<String>,
    mode: Option<String>,
    resume: Option<String>,
}

fn safe(value: &Option<String>) -> Result<Option<&str>, String> {
    match value.as_deref() {
        None | Some("") => Ok(None),
        Some(v) if v.starts_with('-') || v.chars().any(char::is_control) => {
            Err(format!("invalid value: {v}"))
        }
        Some(v) => Ok(Some(v)),
    }
}

fn arguments(agent: &str, options: &StartOptions) -> Result<Vec<String>, String> {
    let fixed: &[&str] = match agent {
        "claude" => &[
            "-p",
            "--input-format",
            "stream-json",
            "--output-format",
            "stream-json",
            "--verbose",
            "--include-partial-messages",
            "--permission-prompt-tool",
            "stdio",
        ],
        "codex" => &["app-server"],
        "antigravity" => &["acp"],
        "copilot" => &["--acp"],
        _ => return Err(format!("unknown agent: {agent}")),
    };
    let mut args: Vec<String> = fixed.iter().map(|s| s.to_string()).collect();
    if agent == "claude" {
        for (flag, value) in [
            ("--model", safe(&options.model)?),
            ("--effort", safe(&options.effort)?),
            ("--permission-mode", safe(&options.mode)?),
            ("--resume", safe(&options.resume)?),
        ] {
            if let Some(v) = value {
                args.push(flag.into());
                args.push(v.into());
            }
        }
    }
    if agent == "copilot" {
        for (flag, value) in [
            ("--model", safe(&options.model)?),
            ("--reasoning-effort", safe(&options.effort)?),
        ] {
            if let Some(v) = value {
                args.push(flag.into());
                args.push(v.into());
            }
        }
    }
    Ok(args)
}

#[cfg(unix)]
fn signal(pid: u32, sig: i32) {
    unsafe {
        libc::kill(-(pid as i32), sig);
    }
}

#[cfg(not(unix))]
fn signal(_pid: u32, _sig: i32) {}

#[cfg(unix)]
const TERM: i32 = libc::SIGTERM;
#[cfg(unix)]
const KILL: i32 = libc::SIGKILL;
#[cfg(not(unix))]
const TERM: i32 = 15;
#[cfg(not(unix))]
const KILL: i32 = 9;

impl Sessions {
    pub fn kill_all(&self) {
        for (_, s) in self.0.lock().unwrap().drain() {
            signal(s.pid, TERM);
        }
    }
}

#[tauri::command]
pub async fn session_start(
    app: AppHandle,
    id: String,
    agent: String,
    cwd: String,
    options: StartOptions,
    events: Channel<ProcEvent>,
) -> Result<(), String> {
    let args = arguments(&agent, &options)?;
    let bin = agents::resolve(&agent).await.ok_or_else(|| format!("{agent} is not installed"))?;
    if !Path::new(&cwd).is_dir() {
        return Err(format!("folder not found: {cwd}"));
    }
    let mut cmd = agents::command(&bin).await;
    cmd.args(args)
        .current_dir(&cwd);
    attach(app, id, cmd, &agent, events)
}

pub fn attach(app: AppHandle, id: String, cmd: Command, name: &str, events: Channel<ProcEvent>) -> Result<(), String> {
    connect(app, id, cmd, name, events, false)
}

pub fn attach_framed(app: AppHandle, id: String, cmd: Command, name: &str, events: Channel<ProcEvent>) -> Result<(), String> {
    connect(app, id, cmd, name, events, true)
}

async fn message(from: &mut (impl AsyncBufRead + Unpin), framed: bool) -> Option<String> {
    let mut line = String::new();
    if !framed {
        return from.lines().next_line().await.ok()?;
    }
    let mut length = None;
    loop {
        line.clear();
        if from.read_line(&mut line).await.ok()? == 0 {
            return None;
        }
        let head = line.trim().to_ascii_lowercase();
        if let Some(v) = head.strip_prefix("content-length:") {
            length = v.trim().parse::<usize>().ok();
        }
        if head.is_empty() {
            if let Some(n) = length.take().filter(|n| *n <= MESSAGE_LIMIT) {
                let mut body = vec![0; n];
                from.read_exact(&mut body).await.ok()?;
                return Some(String::from_utf8_lossy(&body).into_owned());
            }
        }
    }
}

fn connect(
    app: AppHandle,
    id: String,
    mut cmd: Command,
    name: &str,
    events: Channel<ProcEvent>,
    framed: bool,
) -> Result<(), String> {
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(unix)]
    cmd.process_group(0);

    let mut child = cmd.spawn().map_err(|e| format!("{name} could not start: {e}"))?;
    let pid = child.id().ok_or("the process closed right away")?;
    let mut stdin = child.stdin.take().ok_or("could not open stdin")?;
    let stdout = child.stdout.take().ok_or("could not open stdout")?;
    let stderr = child.stderr.take().ok_or("could not open stderr")?;
    let (tx, mut rx) = mpsc::unbounded_channel::<String>();

    let previous = app
        .state::<Sessions>()
        .0
        .lock()
        .unwrap()
        .insert(id.clone(), Session { pid, stdin: tx });
    if let Some(old) = previous {
        signal(old.pid, TERM);
    }

    tokio::spawn(async move {
        while let Some(line) = rx.recv().await {
            let head = if framed { format!("Content-Length: {}\r\n\r\n", line.len()) } else { String::new() };
            let tail: &[u8] = if framed { b"" } else { b"\n" };
            if stdin.write_all(head.as_bytes()).await.is_err()
                || stdin.write_all(line.as_bytes()).await.is_err()
                || stdin.write_all(tail).await.is_err()
                || stdin.flush().await.is_err()
            {
                break;
            }
        }
    });

    let err_events = events.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            let _ = err_events.send(ProcEvent::Stderr { line });
        }
    });

    tokio::spawn(async move {
        let mut out = BufReader::new(stdout);
        while let Some(line) = message(&mut out, framed).await {
            if events.send(ProcEvent::Line { line }).is_err() {
                break;
            }
        }
        let code = child.wait().await.ok().and_then(|s| s.code());
        {
            let state = app.state::<Sessions>();
            let mut map = state.0.lock().unwrap();
            if map.get(&id).is_some_and(|s| s.pid == pid) {
                map.remove(&id);
            }
        }
        let _ = events.send(ProcEvent::Exit { code });
    });
    Ok(())
}

#[tauri::command]
pub fn session_send(state: State<'_, Sessions>, id: String, line: String) -> Result<(), String> {
    let map = state.0.lock().unwrap();
    let session = map.get(&id).ok_or("the session is closed")?;
    session.stdin.send(line).map_err(|_| "the session closed".to_string())
}

#[tauri::command]
pub async fn session_stop(state: State<'_, Sessions>, id: String) -> Result<(), String> {
    let session = state.0.lock().unwrap().remove(&id);
    if let Some(s) = session {
        signal(s.pid, TERM);
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(2)).await;
            signal(s.pid, KILL);
        });
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn claude_receives_options() {
        let options = StartOptions {
            model: Some("opus".into()),
            effort: Some("high".into()),
            mode: Some("plan".into()),
            resume: None,
        };
        let args = arguments("claude", &options).unwrap();
        assert!(args.windows(2).any(|w| w == ["--model", "opus"]));
        assert!(args.windows(2).any(|w| w == ["--effort", "high"]));
        assert!(!args.contains(&"--resume".to_string()));
    }

    #[tokio::test]
    async fn framed_and_plain_messages_are_split() {
        let raw = "Content-Length: 4\r\nContent-Type: x\r\n\r\nç{}Content-Length: 2\r\n\r\nab";
        let mut from = BufReader::new(raw.as_bytes());
        assert_eq!(message(&mut from, true).await.as_deref(), Some("ç{}"));
        assert_eq!(message(&mut from, true).await.as_deref(), Some("ab"));
        assert_eq!(message(&mut from, true).await, None);
        let mut lines = BufReader::new("a\nb\n".as_bytes());
        assert_eq!(message(&mut lines, false).await.as_deref(), Some("a"));
        assert_eq!(message(&mut lines, false).await.as_deref(), Some("b"));
    }

    #[test]
    fn flags_cannot_be_injected() {
        let options = StartOptions {
            model: Some("--dangerously-skip-permissions".into()),
            ..Default::default()
        };
        assert!(arguments("claude", &options).is_err());
        assert!(arguments("rm", &StartOptions::default()).is_err());
    }
}
