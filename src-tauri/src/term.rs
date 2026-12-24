use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::Path;
use std::sync::{mpsc, Arc, Condvar, Mutex};
use std::time::Duration;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager, State};

const AHEAD: usize = 2 * 1024 * 1024;
const GATHER: Duration = Duration::from_millis(4);
const SETTLE: Duration = Duration::from_millis(250);

#[derive(Default)]
pub struct Terminals(Mutex<HashMap<String, Terminal>>);

struct Terminal {
    master: Box<dyn MasterPty + Send>,
    keys: mpsc::Sender<Vec<u8>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    flow: Arc<Flow>,
}

#[derive(Default)]
struct Flow {
    state: Mutex<Pending>,
    changed: Condvar,
}

#[derive(Default)]
struct Pending {
    bytes: Vec<u8>,
    ahead: usize,
    ended: bool,
}

impl Flow {
    fn push(&self, bytes: &[u8]) -> bool {
        let mut state = self.state.lock().unwrap();
        while state.ahead + state.bytes.len() > AHEAD && !state.ended {
            state = self.changed.wait(state).unwrap();
        }
        state.bytes.extend_from_slice(bytes);
        self.changed.notify_all();
        !state.ended
    }

    fn end(&self) {
        self.state.lock().unwrap().ended = true;
        self.changed.notify_all();
    }

    fn ack(&self, count: usize) {
        let mut state = self.state.lock().unwrap();
        state.ahead = state.ahead.saturating_sub(count);
        self.changed.notify_all();
    }

    fn take(&self) -> (Vec<u8>, bool) {
        let mut state = self.state.lock().unwrap();
        let bytes = std::mem::take(&mut state.bytes);
        state.ahead += bytes.len();
        (bytes, state.ended)
    }

    fn wait(&self, limit: Option<Duration>) -> bool {
        let state = self.state.lock().unwrap();
        let empty = |s: &mut Pending| s.bytes.is_empty() && !s.ended;
        match limit {
            Some(limit) => !self.changed.wait_timeout_while(state, limit, empty).unwrap().1.timed_out(),
            None => {
                drop(self.changed.wait_while(state, empty).unwrap());
                true
            }
        }
    }
}

impl Terminals {
    pub fn kill_all(&self) {
        for (_, mut t) in self.0.lock().unwrap().drain() {
            let _ = t.killer.kill();
            t.flow.end();
        }
    }
}

fn size(cols: u16, rows: u16) -> PtySize {
    PtySize { rows: rows.max(2), cols: cols.max(2), pixel_width: 0, pixel_height: 0 }
}

#[cfg(target_os = "macos")]
fn process_name(pid: i32) -> Option<String> {
    let mut buffer = [0u8; 256];
    let n = unsafe { libc::proc_name(pid, buffer.as_mut_ptr().cast(), buffer.len() as u32) };
    (n > 0).then(|| String::from_utf8_lossy(&buffer[..n as usize]).into_owned())
}

#[cfg(all(unix, not(target_os = "macos")))]
fn process_name(pid: i32) -> Option<String> {
    std::fs::read_to_string(format!("/proc/{pid}/comm")).ok().map(|s| s.trim().to_string())
}

#[cfg(unix)]
fn foreground(master: &dyn MasterPty, shell: Option<u32>) -> Option<(String, bool)> {
    let pid = master.process_group_leader()?;
    Some((process_name(pid)?, shell != Some(pid as u32)))
}

#[cfg(not(unix))]
fn foreground(_: &dyn MasterPty, _: Option<u32>) -> Option<(String, bool)> {
    None
}

fn shell(program: Option<String>) -> Result<CommandBuilder, String> {
    let mut cmd = match program.filter(|p| !p.trim().is_empty()) {
        Some(p) if Path::new(p.trim()).is_file() => {
            let mut cmd = CommandBuilder::new(p.trim());
            cmd.arg("-l");
            cmd
        }
        Some(p) => return Err(format!("shell not found: {p}")),
        None => CommandBuilder::new_default_prog(),
    };
    for (key, _) in std::env::vars_os() {
        let name = key.to_string_lossy();
        if name.starts_with("CLAUDE") && name != "CLAUDE_CONFIG_DIR" {
            cmd.env_remove(&key);
        }
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    cmd.env("TERM_PROGRAM", "rcode");
    if std::env::var_os("LANG").is_none() {
        cmd.env("LANG", "en_US.UTF-8");
    }
    Ok(cmd)
}

fn text(value: serde_json::Value) -> InvokeResponseBody {
    InvokeResponseBody::Json(value.to_string())
}

#[tauri::command]
pub async fn term_open(
    app: AppHandle,
    id: String,
    cwd: String,
    cols: u16,
    rows: u16,
    program: Option<String>,
    events: Channel<InvokeResponseBody>,
) -> Result<(), String> {
    if !Path::new(&cwd).is_dir() {
        return Err(format!("folder not found: {cwd}"));
    }
    let pair = native_pty_system().openpty(size(cols, rows)).map_err(|e| e.to_string())?;
    let mut cmd = shell(program)?;
    cmd.cwd(&cwd);
    let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
    drop(pair.slave);
    let shell_pid = child.process_id();
    let killer = child.clone_killer();
    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let mut writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let (keys, typed) = mpsc::channel::<Vec<u8>>();
    let flow = Arc::new(Flow::default());

    std::thread::spawn(move || {
        while let Ok(bytes) = typed.recv() {
            if writer.write_all(&bytes).and_then(|_| writer.flush()).is_err() {
                break;
            }
        }
    });

    let incoming = flow.clone();
    std::thread::spawn(move || {
        let mut buffer = [0u8; 65536];
        while let Ok(n) = reader.read(&mut buffer) {
            if n == 0 || !incoming.push(&buffer[..n]) {
                break;
            }
        }
        incoming.end();
    });

    let terminal = Terminal { master: pair.master, keys, killer, flow: flow.clone() };
    app.state::<Terminals>().0.lock().unwrap().insert(id.clone(), terminal);

    std::thread::spawn(move || {
        let mut shown = None;
        let mut fresh = true;
        loop {
            if !flow.wait(fresh.then_some(SETTLE)) {
                fresh = false;
                let state = app.state::<Terminals>();
                let map = state.0.lock().unwrap();
                let now = map.get(&id).and_then(|t| foreground(&*t.master, shell_pid));
                drop(map);
                if now.is_some() && now != shown {
                    let (name, busy) = now.clone().unwrap();
                    let _ = events.send(text(serde_json::json!({ "type": "process", "name": name, "busy": busy })));
                    shown = now;
                }
                continue;
            }
            std::thread::sleep(GATHER);
            let (bytes, ended) = flow.take();
            fresh = true;
            if !bytes.is_empty() && events.send(InvokeResponseBody::Raw(bytes)).is_err() {
                flow.end();
            }
            if ended {
                break;
            }
        }
        let code = child.wait().ok().map(|s| s.exit_code());
        app.state::<Terminals>().0.lock().unwrap().remove(&id);
        let _ = events.send(text(serde_json::json!({ "type": "exit", "code": code })));
    });
    Ok(())
}

#[tauri::command]
pub fn term_write(state: State<'_, Terminals>, id: String, data: String) -> Result<(), String> {
    let map = state.0.lock().unwrap();
    let terminal = map.get(&id).ok_or("the terminal is closed")?;
    terminal.keys.send(data.into_bytes()).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn term_resize(state: State<'_, Terminals>, id: String, cols: u16, rows: u16) -> Result<(), String> {
    match state.0.lock().unwrap().get(&id) {
        Some(t) => t.master.resize(size(cols, rows)).map_err(|e| e.to_string()),
        None => Ok(()),
    }
}

#[tauri::command]
pub fn term_ack(state: State<'_, Terminals>, id: String, count: usize) {
    if let Some(t) = state.0.lock().unwrap().get(&id) {
        t.flow.ack(count);
    }
}

#[tauri::command]
pub async fn term_close(state: State<'_, Terminals>, id: String) -> Result<(), String> {
    let terminal = state.0.lock().unwrap().remove(&id);
    if let Some(mut t) = terminal {
        let _ = t.killer.kill();
        t.flow.end();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;

    #[test]
    fn shell_runs_in_a_real_terminal() {
        let pair = native_pty_system().openpty(size(91, 33)).unwrap();
        let mut cmd = CommandBuilder::new("/bin/sh");
        cmd.args(["-c", "test -t 0 && stty size && echo $TERM"]);
        cmd.env("TERM", "xterm-256color");
        let mut child = pair.slave.spawn_command(cmd).unwrap();
        drop(pair.slave);
        let mut out = String::new();
        pair.master.try_clone_reader().unwrap().read_to_string(&mut out).unwrap();
        assert!(child.wait().unwrap().success());
        assert!(out.contains("33 91") && out.contains("xterm-256color"), "{out}");
    }

    #[test]
    fn a_flood_waits_for_the_screen() {
        let flow = Arc::new(Flow::default());
        let other = flow.clone();
        let writer = std::thread::spawn(move || {
            for _ in 0..80 {
                other.push(&[0; 65536]);
            }
            other.end();
        });
        std::thread::sleep(Duration::from_millis(80));
        assert!(!writer.is_finished());
        assert!(flow.state.lock().unwrap().bytes.len() <= AHEAD + 65536);
        let start = Instant::now();
        let mut total = 0;
        loop {
            flow.wait(None);
            let (bytes, ended) = flow.take();
            total += bytes.len();
            flow.ack(bytes.len());
            if ended && bytes.is_empty() {
                break;
            }
            assert!(start.elapsed() < Duration::from_secs(5));
        }
        writer.join().unwrap();
        assert_eq!(total, 80 * 65536);
    }
}
