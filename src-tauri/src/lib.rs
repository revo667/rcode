mod agents;
mod discord;
mod extensions;
mod files;
mod git;
mod revo;
mod sessions;
mod store;
mod term;
mod usage;
mod voice;
mod workspace;

use tauri::menu::{AboutMetadata, Menu, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, RunEvent, UserAttentionType};

#[tauri::command]
fn attention(window: tauri::WebviewWindow) {
    if !window.is_focused().unwrap_or(true) {
        let _ = window.request_user_attention(Some(UserAttentionType::Informational));
    }
}

fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let about = AboutMetadata { name: Some("rcode".into()), version: Some(env!("CARGO_PKG_VERSION").into()), ..Default::default() };
    let own = Submenu::with_items(
        app,
        "rcode",
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(about))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::quit(app, None)?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&own, &edit, &window])
}

pub fn run() {
    let app = tauri::Builder::default()
        .menu(menu)
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(sessions::Sessions::default())
        .manage(term::Terminals::default())
        .manage(discord::Discord::default())
        .invoke_handler(tauri::generate_handler![
            attention,
            discord::discord_show,
            agents::agents_detect,
            agents::copilot_models,
            agents::agent_update,
            sessions::session_start,
            sessions::session_send,
            sessions::session_stop,
            files::file_info,
            files::file_read,
            files::attachment_save,
            files::attachments_sweep,
            usage::agent_usage,
            voice::voice_start,
            git::git_status,
            git::git_diff,
            git::git_worktrees,
            revo::projects_list,
            revo::project_add,
            revo::project_remove,
            revo::revo_worktree,
            revo::revo_mark,
            revo::revo_handoff,
            revo::notes_read,
            revo::notes_write,
            store::threads_load,
            store::thread_save,
            store::thread_delete,
            store::settings_load,
            store::settings_save,
            store::unsaved_load,
            store::unsaved_save,
            extensions::tools_find,
            extensions::extension_install,
            extensions::extension_remove,
            extensions::server_start,
            extensions::tool_run,
            git::git_blame,
            term::term_open,
            term::term_write,
            term::term_resize,
            term::term_ack,
            term::term_close,
            workspace::dir_list,
            workspace::text_read,
            workspace::text_write,
            workspace::text_stamp,
            workspace::path_create,
            workspace::path_rename,
            workspace::path_trash,
            workspace::project_files,
            workspace::project_search,
        ])
        .build(tauri::generate_context!())
        .expect("rcode could not start");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            handle.state::<sessions::Sessions>().kill_all();
            handle.state::<term::Terminals>().kill_all();
        }
    });
}
