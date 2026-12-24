use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

pub fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = match std::env::var_os("RCODE_DATA") {
        Some(d) => PathBuf::from(d),
        None => app.path().app_data_dir().map_err(|e| e.to_string())?,
    };
    fs::create_dir_all(dir.join("threads")).map_err(|e| e.to_string())?;
    Ok(dir)
}

pub fn write_atomic(path: &Path, text: &str) -> Result<(), String> {
    let real = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut name = real.file_name().unwrap_or_default().to_os_string();
    name.push(".rcode-tmp");
    let tmp = real.with_file_name(name);
    fs::write(&tmp, text).map_err(|e| e.to_string())?;
    fs::rename(&tmp, &real).map_err(|e| e.to_string())
}

fn thread_path(app: &AppHandle, id: &str) -> Result<PathBuf, String> {
    let ok = !id.is_empty() && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    if !ok {
        return Err("invalid chat id".into());
    }
    Ok(data_dir(app)?.join("threads").join(format!("{id}.json")))
}

#[tauri::command]
pub async fn threads_load(app: AppHandle) -> Result<Vec<Value>, String> {
    let dir = data_dir(&app)?.join("threads");
    let mut out = Vec::new();
    for entry in fs::read_dir(dir).map_err(|e| e.to_string())?.flatten() {
        if entry.path().extension().is_some_and(|e| e == "json") {
            if let Some(v) = fs::read(entry.path()).ok().and_then(|b| serde_json::from_slice(&b).ok()) {
                out.push(v);
            }
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn thread_save(app: AppHandle, id: String, data: Value) -> Result<(), String> {
    write_atomic(&thread_path(&app, &id)?, &data.to_string())
}

#[tauri::command]
pub async fn thread_delete(app: AppHandle, id: String) -> Result<(), String> {
    let path = thread_path(&app, &id)?;
    if path.exists() {
        fs::remove_file(path).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub async fn settings_load(app: AppHandle) -> Result<Value, String> {
    let path = data_dir(&app)?.join("settings.json");
    Ok(fs::read(path)
        .ok()
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_else(|| Value::Object(Default::default())))
}

#[tauri::command]
pub async fn settings_save(app: AppHandle, data: Value) -> Result<(), String> {
    write_atomic(&data_dir(&app)?.join("settings.json"), &data.to_string())
}

#[tauri::command]
pub async fn unsaved_load(app: AppHandle) -> Result<Value, String> {
    let path = data_dir(&app)?.join("unsaved.json");
    Ok(fs::read(path).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null))
}

#[tauri::command]
pub async fn unsaved_save(app: AppHandle, data: Value) -> Result<(), String> {
    write_atomic(&data_dir(&app)?.join("unsaved.json"), &data.to_string())
}
