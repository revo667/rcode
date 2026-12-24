use crate::sessions::{attach, ProcEvent};
use tauri::ipc::Channel;
use tauri::AppHandle;
use tokio::process::Command;

#[tauri::command]
pub async fn voice_start(app: AppHandle, id: String, events: Channel<ProcEvent>) -> Result<(), String> {
    let bin = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("rcode-voice");
    if !bin.is_file() {
        return Err("Ses motoru bu pakette yok.".into());
    }
    attach(app, id, Command::new(bin), "ses motoru", events)
}
