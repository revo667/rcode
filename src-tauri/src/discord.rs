use serde_json::{json, Value};
use std::io::{self, Read, Write};
use std::sync::Mutex;

const FRAME_LIMIT: usize = 64 * 1024;

#[cfg(unix)]
type Pipe = std::os::unix::net::UnixStream;
#[cfg(not(unix))]
type Pipe = std::fs::File;

#[derive(Default)]
pub struct Discord(Mutex<Option<Pipe>>);

fn write_frame(pipe: &mut impl Write, op: u32, body: &Value) -> io::Result<()> {
    let body = body.to_string();
    let mut frame = Vec::with_capacity(8 + body.len());
    frame.extend(op.to_le_bytes());
    frame.extend((body.len() as u32).to_le_bytes());
    frame.extend(body.as_bytes());
    pipe.write_all(&frame)
}

fn read_frame(pipe: &mut impl Read) -> io::Result<(u32, Value)> {
    let mut head = [0; 8];
    pipe.read_exact(&mut head)?;
    let op = u32::from_le_bytes([head[0], head[1], head[2], head[3]]);
    let size = u32::from_le_bytes([head[4], head[5], head[6], head[7]]) as usize;
    if size > FRAME_LIMIT {
        return Err(io::Error::other("Discord sent too much data"));
    }
    let mut body = vec![0; size];
    pipe.read_exact(&mut body)?;
    Ok((op, serde_json::from_slice(&body).unwrap_or(Value::Null)))
}

fn reply(pipe: &mut (impl Read + Write), done: impl Fn(&Value) -> bool) -> io::Result<()> {
    for _ in 0..16 {
        let (op, body) = read_frame(pipe)?;
        let said = |v: &Value| io::Error::other(v["message"].as_str().unwrap_or("Discord refused").to_string());
        match op {
            2 => return Err(said(&body)),
            3 => write_frame(pipe, 4, &body)?,
            _ if done(&body) => {
                #[cfg(test)]
                println!("{body}");
                return if body["evt"] == "ERROR" { Err(said(&body["data"])) } else { Ok(()) };
            }
            _ => {}
        }
    }
    Err(io::Error::other("Discord did not answer"))
}

fn greet(pipe: &mut (impl Read + Write), app: &str) -> io::Result<()> {
    write_frame(pipe, 0, &json!({ "v": 1, "client_id": app }))?;
    reply(pipe, |v| v["evt"] == "READY")
}

fn show(pipe: &mut (impl Read + Write), activity: &Value) -> io::Result<()> {
    let nonce = std::time::UNIX_EPOCH.elapsed().map(|t| t.as_nanos()).unwrap_or(0).to_string();
    let args = json!({ "pid": std::process::id(), "activity": activity });
    write_frame(pipe, 1, &json!({ "cmd": "SET_ACTIVITY", "args": args, "nonce": nonce }))?;
    reply(pipe, |v| v["nonce"] == nonce.as_str())
}

#[cfg(unix)]
fn open() -> Option<Pipe> {
    let wait = Some(std::time::Duration::from_secs(3));
    let folders = [std::env::temp_dir(), "/tmp".into()];
    folders.iter().flat_map(|f| (0..10).map(move |i| f.join(format!("discord-ipc-{i}")))).find_map(|path| {
        let pipe = Pipe::connect(path).ok()?;
        pipe.set_read_timeout(wait).ok()?;
        pipe.set_write_timeout(wait).ok()?;
        Some(pipe)
    })
}

#[cfg(not(unix))]
fn open() -> Option<Pipe> {
    (0..10).find_map(|i| std::fs::OpenOptions::new().read(true).write(true).open(format!(r"\\.\pipe\discord-ipc-{i}")).ok())
}

#[tauri::command(async)]
pub fn discord_show(discord: tauri::State<'_, Discord>, app: String, activity: Option<Value>) -> Result<bool, String> {
    let mut held = discord.0.lock().map_err(|e| e.to_string())?;
    let Some(activity) = activity else {
        *held = None;
        return Ok(false);
    };
    if let Some(mut pipe) = held.take() {
        if show(&mut pipe, &activity).is_ok() {
            *held = Some(pipe);
            return Ok(true);
        }
    }
    let Some(mut pipe) = open() else { return Ok(false) };
    greet(&mut pipe, &app).and_then(|_| show(&mut pipe, &activity)).map_err(|e| e.to_string())?;
    *held = Some(pipe);
    Ok(true)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn speaks_with_discord() {
        let (mut ours, mut theirs) = Pipe::pair().unwrap();
        let discord = std::thread::spawn(move || {
            let (op, hello) = read_frame(&mut theirs).unwrap();
            assert_eq!((op, hello["client_id"].as_str()), (0, Some("42")));
            write_frame(&mut theirs, 1, &json!({ "cmd": "DISPATCH", "evt": "READY" })).unwrap();
            let (_, set) = read_frame(&mut theirs).unwrap();
            assert_eq!(set["args"]["activity"]["details"], "Çalışıyor");
            write_frame(&mut theirs, 3, &json!({ "a": 1 })).unwrap();
            assert_eq!(read_frame(&mut theirs).unwrap(), (4, json!({ "a": 1 })));
            write_frame(&mut theirs, 1, &json!({ "nonce": set["nonce"], "evt": null })).unwrap();
            let _ = read_frame(&mut theirs).unwrap();
            write_frame(&mut theirs, 2, &json!({ "code": 4000, "message": "Invalid Client ID" })).unwrap();
        });
        greet(&mut ours, "42").unwrap();
        show(&mut ours, &json!({ "details": "Çalışıyor" })).unwrap();
        assert_eq!(greet(&mut ours, "0").unwrap_err().to_string(), "Invalid Client ID");
        discord.join().unwrap();
    }

    #[test]
    #[ignore]
    fn live() {
        let mut pipe = open().expect("Discord is not running");
        greet(&mut pipe, &std::env::var("DISCORD_APP").unwrap()).unwrap();
        show(&mut pipe, &json!({ "assets": { "large_image": std::env::var("DISCORD_LOGO").unwrap(), "large_text": "rcode" }, "timestamps": { "start": 1 }, "instance": false })).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(2));
    }
}
