use crate::agents;
use serde_json::{json, Value};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufRead, AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

const PATIENCE: Duration = Duration::from_secs(25);

#[derive(Clone, Copy, PartialEq)]
enum Framing {
    Lines,
    Headers,
}

fn frame(message: &Value, framing: Framing) -> Vec<u8> {
    let body = message.to_string();
    match framing {
        Framing::Lines => format!("{body}\n").into_bytes(),
        Framing::Headers => format!("Content-Length: {}\r\n\r\n{body}", body.len()).into_bytes(),
    }
}

async fn read(from: &mut (impl AsyncBufRead + Unpin), framing: Framing) -> Option<Value> {
    loop {
        let mut line = String::new();
        if from.read_line(&mut line).await.ok()? == 0 {
            return None;
        }
        if framing == Framing::Lines {
            if let Ok(value) = serde_json::from_str(&line) {
                return Some(value);
            }
            continue;
        }
        let Some(length) = line
            .to_ascii_lowercase()
            .strip_prefix("content-length:")
            .and_then(|v| v.trim().parse::<usize>().ok())
        else {
            continue;
        };
        while line.trim() != "" {
            line.clear();
            from.read_line(&mut line).await.ok()?;
        }
        if length > 4_000_000 {
            return None;
        }
        let mut body = vec![0; length];
        from.read_exact(&mut body).await.ok()?;
        return serde_json::from_slice(&body).ok();
    }
}

fn answer(message: &Value) -> Option<Result<Value, String>> {
    if message["type"] == "control_response" {
        let response = &message["response"];
        if response["request_id"] != "usage" {
            return None;
        }
        return Some(match response["error"].as_str() {
            Some(e) => Err(e.into()),
            None => Ok(response["response"].clone()),
        });
    }
    if message["id"] != "usage" {
        return None;
    }
    Some(match message.get("error") {
        Some(e) if !e.is_null() => Err(e["message"].as_str().unwrap_or("could not read usage").into()),
        _ => Ok(message["result"].clone()),
    })
}

async fn ask(mut cmd: Command, framing: Framing, messages: &[Value]) -> Result<Value, String> {
    let mut child = cmd
        .current_dir(std::env::temp_dir())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdin = child.stdin.take().ok_or("could not open stdin")?;
    let mut stdout = BufReader::new(child.stdout.take().ok_or("could not open stdout")?);
    let talk = async {
        for message in messages {
            stdin.write_all(&frame(message, framing)).await.map_err(|e| e.to_string())?;
        }
        stdin.flush().await.map_err(|e| e.to_string())?;
        while let Some(message) = read(&mut stdout, framing).await {
            if let Some(found) = answer(&message) {
                return found;
            }
        }
        Err("the agent closed without reporting usage".into())
    };
    let result = tokio::time::timeout(PATIENCE, talk)
        .await
        .unwrap_or_else(|_| Err("the agent did not respond within 25 seconds".into()));
    let _ = child.start_kill();
    let _ = child.wait().await;
    result
}

#[tauri::command]
pub async fn agent_usage(agent: String) -> Result<Value, String> {
    let bin = agents::resolve(&agent).await.ok_or_else(|| format!("{agent} is not installed"))?;
    let mut cmd = agents::command(&bin).await;
    match agent.as_str() {
        "claude" => {
            cmd.args([
                "-p",
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--verbose",
                "--permission-prompt-tool",
                "stdio",
            ]);
            let request = |id: &str, subtype: &str| json!({"type": "control_request", "request_id": id, "request": {"subtype": subtype}});
            ask(cmd, Framing::Lines, &[request("start", "initialize"), request("usage", "get_usage")]).await
        }
        "codex" => {
            cmd.arg("app-server");
            let hello = json!({"id": "start", "method": "initialize", "params": {"clientInfo": {"name": "rcode", "title": "rcode", "version": env!("CARGO_PKG_VERSION")}}});
            ask(
                cmd,
                Framing::Lines,
                &[hello, json!({"method": "initialized"}), json!({"id": "usage", "method": "account/rateLimits/read"})],
            )
            .await
        }
        "copilot" => {
            cmd.args(["--headless", "--stdio", "--no-auto-update"]);
            ask(
                cmd,
                Framing::Headers,
                &[json!({"jsonrpc": "2.0", "id": "usage", "method": "account.getQuota", "params": {}})],
            )
            .await
        }
        "antigravity" => {
            cmd.args(["usage", "--output-format", "json"])
                .stdin(Stdio::null())
                .stderr(Stdio::null())
                .kill_on_drop(true);
            let out = tokio::time::timeout(PATIENCE, cmd.output())
                .await
                .map_err(|_| "the agent did not respond within 25 seconds")?
                .map_err(|e| e.to_string())?;
            serde_json::from_slice(&out.stdout).map_err(|_| "could not read usage, you may need to log in".into())
        }
        _ => Err(format!("unknown agent: {agent}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn header_frames_round_trip() {
        let message = json!({"id": "usage", "result": {"ad": "çğü"}});
        let bytes = [frame(&json!({"id": 1}), Framing::Headers), frame(&message, Framing::Headers)].concat();
        let mut from = BufReader::new(&bytes[..]);
        assert!(answer(&read(&mut from, Framing::Headers).await.unwrap()).is_none());
        let found = answer(&read(&mut from, Framing::Headers).await.unwrap()).unwrap().unwrap();
        assert_eq!(found["ad"], "çğü");
    }

    #[test]
    fn errors_are_reported() {
        let failed = json!({"id": "usage", "error": {"message": "giriş yok"}});
        assert_eq!(answer(&failed), Some(Err("giriş yok".into())));
    }

    #[tokio::test]
    #[ignore]
    async fn live() {
        for agent in agents::AGENTS {
            let started = std::time::Instant::now();
            let text = match agent_usage(agent.into()).await {
                Ok(v) => format!("tamam, alanlar: {:?}", v.as_object().map(|o| o.keys().take(5).cloned().collect::<Vec<_>>())),
                Err(e) => format!("hata: {e}"),
            };
            println!("{agent} {:.1} sn {text}", started.elapsed().as_secs_f32());
        }
    }
}
