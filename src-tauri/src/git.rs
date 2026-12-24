use serde::Serialize;
use std::collections::HashMap;
use std::path::{Component, Path};
use std::process::Stdio;

const EMPTY_TREE: &str = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
const MAX_DIFF: usize = 400_000;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitFile {
    path: String,
    status: String,
    added: u32,
    removed: u32,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GitStatus {
    repo: bool,
    branch: String,
    files: Vec<GitFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Worktree {
    path: String,
    branch: String,
}

pub async fn git(cwd: &str, args: &[&str]) -> Result<(bool, Vec<u8>), String> {
    let out = crate::agents::command("git")
        .await
        .args(["-c", "core.quotepath=false"])
        .args(args)
        .current_dir(cwd)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .stdin(Stdio::null())
        .output()
        .await
        .map_err(|e| format!("git failed: {e}"))?;
    Ok((out.status.success(), out.stdout))
}

async fn text(cwd: &str, args: &[&str]) -> String {
    match git(cwd, args).await {
        Ok((true, out)) => String::from_utf8_lossy(&out).trim().to_string(),
        _ => String::new(),
    }
}

async fn base(cwd: &str) -> &'static str {
    if text(cwd, &["rev-parse", "--verify", "--quiet", "HEAD"]).await.is_empty() {
        EMPTY_TREE
    } else {
        "HEAD"
    }
}

fn parse_status(raw: &str) -> Vec<(String, String)> {
    let mut out = Vec::new();
    let mut parts = raw.split('\0');
    while let Some(entry) = parts.next() {
        if entry.len() < 4 {
            continue;
        }
        let code = entry[..2].trim().to_string();
        let path = entry[3..].to_string();
        if code.starts_with('R') || code.starts_with('C') {
            parts.next();
        }
        out.push((code, path));
    }
    out
}

fn parse_numstat(raw: &str) -> HashMap<String, (u32, u32)> {
    let mut out = HashMap::new();
    for line in raw.split('\0') {
        let mut cols = line.splitn(3, '\t');
        if let (Some(a), Some(r), Some(p)) = (cols.next(), cols.next(), cols.next()) {
            out.insert(p.to_string(), (a.parse().unwrap_or(0), r.parse().unwrap_or(0)));
        }
    }
    out
}

fn count_lines(path: &Path) -> u32 {
    match std::fs::metadata(path) {
        Ok(m) if m.is_file() && m.len() < 2_000_000 => std::fs::read(path)
            .map(|b| if b.contains(&0) { 0 } else { b.split(|c| *c == b'\n').filter(|l| !l.is_empty()).count() as u32 })
            .unwrap_or(0),
        _ => 0,
    }
}

#[tauri::command]
pub async fn git_status(cwd: String) -> Result<GitStatus, String> {
    let root = text(&cwd, &["rev-parse", "--show-toplevel"]).await;
    if root.is_empty() {
        return Ok(GitStatus { repo: false, branch: String::new(), files: vec![] });
    }
    let base = base(&root).await;
    let branch = text(&root, &["symbolic-ref", "--short", "-q", "HEAD"]).await;
    let (_, status) = git(&root, &["status", "--porcelain=v1", "-z", "-uall"]).await?;
    let (_, numstat) = git(&root, &["diff", "--numstat", "--no-renames", "-z", base]).await?;
    let counts = parse_numstat(&String::from_utf8_lossy(&numstat));
    let files = parse_status(&String::from_utf8_lossy(&status))
        .into_iter()
        .take(2000)
        .map(|(status, path)| {
            let (added, removed) = match counts.get(&path) {
                Some(c) => *c,
                None if status == "??" => (count_lines(&Path::new(&root).join(&path)), 0),
                None => (0, 0),
            };
            GitFile { path, status, added, removed }
        })
        .collect();
    Ok(GitStatus { repo: true, branch, files })
}

#[tauri::command]
pub async fn git_diff(cwd: String, path: String) -> Result<String, String> {
    let inside = Path::new(&path).components().all(|c| matches!(c, Component::Normal(_)));
    if !inside {
        return Err("invalid file path".into());
    }
    let root = text(&cwd, &["rev-parse", "--show-toplevel"]).await;
    if root.is_empty() {
        return Err("not a git repository".into());
    }
    let base = base(&root).await;
    let common = ["diff", "--no-color", "--no-ext-diff"];
    let (_, mut out) = git(&root, &[&common[..], &[base, "--", &path]].concat()).await?;
    if out.is_empty() {
        out = git(&root, &[&common[..], &["--no-index", "--", "/dev/null", &path]].concat()).await?.1;
    }
    out.truncate(MAX_DIFF);
    Ok(String::from_utf8_lossy(&out).into_owned())
}

#[tauri::command]
pub async fn git_worktrees(cwd: String) -> Result<Vec<Worktree>, String> {
    let raw = text(&cwd, &["worktree", "list", "--porcelain"]).await;
    Ok(raw
        .split("\n\n")
        .filter_map(|block| {
            let path = block.lines().find_map(|l| l.strip_prefix("worktree "))?;
            let branch = block
                .lines()
                .find_map(|l| l.strip_prefix("branch refs/heads/"))
                .unwrap_or_default();
            Path::new(path)
                .is_dir()
                .then(|| Worktree { path: path.into(), branch: branch.into() })
        })
        .collect())
}

#[derive(Serialize)]
pub struct Blame {
    author: String,
    time: i64,
    summary: String,
}

fn parse_blame(raw: &str) -> Option<Blame> {
    if raw.starts_with("0000000000") {
        return None;
    }
    let field = |name: &str| raw.lines().find_map(|l| l.strip_prefix(name)).unwrap_or_default().to_string();
    let time = field("author-time ").parse().ok()?;
    Some(Blame { author: field("author "), time, summary: field("summary ") })
}

#[tauri::command]
pub async fn git_blame(cwd: String, path: String, line: u32) -> Option<Blame> {
    let range = format!("{line},{line}");
    let (ok, out) = git(&cwd, &["blame", "--porcelain", "-L", &range, "--", &path]).await.ok()?;
    ok.then(|| parse_blame(&String::from_utf8_lossy(&out))).flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn status_with_rename_and_spaces() {
        let files = parse_status(" M src/a b.ts\0R  yeni.ts\0eski.ts\0?? ğ.md\0");
        assert_eq!(
            files,
            vec![
                ("M".into(), "src/a b.ts".into()),
                ("R".into(), "yeni.ts".into()),
                ("??".into(), "ğ.md".into())
            ]
        );
    }

    #[test]
    fn numstat_binary_is_zero() {
        let counts = parse_numstat("3\t1\ta.ts\0-\t-\tb.png\0");
        assert_eq!(counts["a.ts"], (3, 1));
        assert_eq!(counts["b.png"], (0, 0));
    }

    #[test]
    fn blame_reads_one_line() {
        let raw = "abc123 1 1 1\nauthor Ada\nauthor-mail <a@b>\nauthor-time 1766500000\nsummary First step\n\tcode\n";
        let b = parse_blame(raw).unwrap();
        assert_eq!((b.author.as_str(), b.time, b.summary.as_str()), ("Ada", 1766500000, "First step"));
        assert!(parse_blame("0000000000000000 1 1 1\nauthor Not Committed Yet\nauthor-time 1\n").is_none());
    }
}
