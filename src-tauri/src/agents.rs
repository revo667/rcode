use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::process::Command;
use tokio::sync::OnceCell;

static PATH: OnceCell<String> = OnceCell::const_new();
const UPDATE_LIMIT: Duration = Duration::from_secs(300);
const MARK: &str = "__rcode_path__";

pub const AGENTS: [&str; 4] = ["claude", "codex", "antigravity", "copilot"];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentInfo {
    id: &'static str,
    path: Option<String>,
    version: Option<String>,
}

pub fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("/"))
}

async fn shell_path() -> String {
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let run = Command::new(shell)
        .args(["-ilc", &format!("printf '{MARK}%s{MARK}' \"$PATH\"")])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    let found = match tokio::time::timeout(Duration::from_secs(4), run).await {
        Ok(Ok(out)) => {
            let text = String::from_utf8_lossy(&out.stdout).into_owned();
            text.split(MARK).nth(1).unwrap_or_default().to_string()
        }
        _ => String::new(),
    };
    let home = home();
    let mut dirs: Vec<String> = Vec::new();
    let inherited = std::env::var("PATH").unwrap_or_default();
    let extra = [".local/bin", ".gemini/bin", ".bun/bin", ".cargo/bin"]
        .map(|d| home.join(d).to_string_lossy().into_owned());
    let system = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin"]
        .map(String::from);
    for dir in found
        .split(':')
        .chain(inherited.split(':'))
        .map(String::from)
        .chain(extra)
        .chain(system)
    {
        if dir.starts_with('/') && !dirs.contains(&dir) {
            dirs.push(dir);
        }
    }
    dirs.join(":")
}

pub async fn path() -> &'static str {
    PATH.get_or_init(shell_path).await
}

fn binary(agent: &str) -> Option<&'static str> {
    match agent {
        "claude" => Some("claude"),
        "codex" => Some("codex"),
        "antigravity" => Some("agy"),
        "copilot" => Some("copilot"),
        _ => None,
    }
}

pub async fn resolve(agent: &str) -> Option<PathBuf> {
    let name = binary(agent)?;
    path()
        .await
        .split(':')
        .map(|d| PathBuf::from(d).join(name))
        .find(|p| p.is_file())
}

pub async fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    let mut cmd = Command::new(program);
    for (key, _) in std::env::vars_os() {
        let key = key.to_string_lossy();
        if key.starts_with("CLAUDE") && key != "CLAUDE_CONFIG_DIR" {
            cmd.env_remove(key.as_ref());
        }
    }
    cmd.env("PATH", path().await);
    cmd
}

async fn version(bin: &PathBuf) -> Option<String> {
    let mut cmd = command(bin).await;
    let run = cmd
        .arg("--version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(Duration::from_secs(8), run).await.ok()?.ok()?;
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    text.split_whitespace()
        .find(|w| w.chars().next().is_some_and(|c| c.is_ascii_digit()) && w.contains('.'))
        .map(|w| w.trim_end_matches('.').to_string())
}

async fn info(id: &'static str) -> AgentInfo {
    let bin = resolve(id).await;
    let version = match &bin {
        Some(p) => version(p).await,
        None => None,
    };
    AgentInfo { id, path: bin.map(|p| p.to_string_lossy().into_owned()), version }
}

#[tauri::command]
pub async fn agents_detect() -> Vec<AgentInfo> {
    let (a, b, c, d) = tokio::join!(
        info(AGENTS[0]),
        info(AGENTS[1]),
        info(AGENTS[2]),
        info(AGENTS[3])
    );
    vec![a, b, c, d]
}

#[derive(Serialize)]
pub struct Update {
    before: Option<String>,
    after: Option<String>,
    path: String,
}

fn reason(out: &str, err: &str) -> String {
    let last = |text: &str| text.lines().map(str::trim).rfind(|l| !l.is_empty()).map(str::to_string);
    last(err).or_else(|| last(out)).unwrap_or_else(|| "the updater stopped without a message".into())
}

fn npm_prefix(real: &Path) -> Option<PathBuf> {
    let text = real.to_str()?;
    let at = text.find("/lib/node_modules/")?;
    Some(PathBuf::from(&text[..at]))
}

async fn update(bin: PathBuf, limit: Duration) -> Result<Update, String> {
    let before = version(&bin).await;
    let mut cmd = command(&bin).await;
    if let Some(prefix) = std::fs::canonicalize(&bin).ok().as_deref().and_then(npm_prefix) {
        cmd.env("npm_config_prefix", prefix);
    }
    let run = cmd
        .arg("update")
        .env("NO_COLOR", "1")
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(limit, run)
        .await
        .map_err(|_| "the update took too long")?
        .map_err(|e| e.to_string())?;
    let after = version(&bin).await;
    if !out.status.success() && before == after {
        return Err(reason(&String::from_utf8_lossy(&out.stdout), &String::from_utf8_lossy(&out.stderr)));
    }
    Ok(Update { before, after, path: bin.to_string_lossy().into_owned() })
}

#[tauri::command]
pub async fn agent_update(agent: String) -> Result<Update, String> {
    let bin = resolve(&agent).await.ok_or_else(|| format!("{agent} is not installed"))?;
    update(bin, UPDATE_LIMIT).await
}

fn parse_models(help: &str) -> Vec<String> {
    help.lines()
        .skip_while(|l| !l.trim_start().starts_with("`model`"))
        .skip(1)
        .map(str::trim)
        .take_while(|l| l.starts_with("- \""))
        .map(|l| l.trim_start_matches("- ").trim_matches('"').to_string())
        .collect()
}

#[tauri::command]
pub async fn copilot_models() -> Result<Vec<String>, String> {
    let bin = resolve("copilot").await.ok_or("copilot is not installed")?;
    let run = command(&bin)
        .await
        .args(["help", "config"])
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output();
    let out = tokio::time::timeout(Duration::from_secs(10), run)
        .await
        .map_err(|_| "copilot did not respond")?
        .map_err(|e| e.to_string())?;
    Ok(parse_models(&String::from_utf8_lossy(&out.stdout)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn updates_report_both_versions() {
        use std::os::unix::fs::PermissionsExt;
        let dir = std::env::temp_dir().join(format!("rcode-update-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("v"), "1.0.0").unwrap();
        let put = |name: &str, body: &str| {
            let bin = dir.join(name);
            std::fs::write(&bin, format!("#!/bin/sh\ncd \"$(dirname \"$0\")\"\n[ \"$1\" = update ] || {{ cat v; exit; }}\n{body}\n")).unwrap();
            std::fs::set_permissions(&bin, std::fs::Permissions::from_mode(0o755)).unwrap();
            bin
        };
        let limit = Duration::from_secs(5);
        let done = update(put("good", "printf 1.1.0 > v"), limit).await.unwrap();
        assert_eq!((done.before.as_deref(), done.after.as_deref()), (Some("1.0.0"), Some("1.1.0")));
        let failed = update(put("bad", "echo working; echo 'no permission' >&2; exit 1"), limit).await;
        assert_eq!(failed.err().as_deref(), Some("no permission"));
        let slow = update(put("slow", "exec sleep 5"), Duration::from_millis(200)).await;
        assert!(slow.is_err());
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn the_copy_in_use_is_the_one_updated() {
        let of = |p: &str| npm_prefix(Path::new(p)).map(|p| p.to_string_lossy().into_owned());
        assert_eq!(of("/opt/homebrew/lib/node_modules/@anthropic-ai/claude-code/bin/claude.exe").as_deref(), Some("/opt/homebrew"));
        assert_eq!(of("/Users/a/.nvm/versions/node/v24/lib/node_modules/@openai/codex/bin/codex.js").as_deref(), Some("/Users/a/.nvm/versions/node/v24"));
        assert_eq!(of("/Users/a/.local/share/claude/versions/2.1.357"), None);
    }

    #[test]
    fn copilot_help_models() {
        let help = "  `logLevel`: x\n    - \"all\"\n\n  `model`: AI model\n    - \"gpt-6-luna\"\n    - \"claude-haiku-5.5\"\n\n  `contextTier`: y\n    - \"default\"\n";
        assert_eq!(parse_models(help), ["gpt-6-luna", "claude-haiku-5.5"]);
    }
}
