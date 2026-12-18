pub mod backend;
pub mod commands;
pub mod server;
pub mod tls;

use darkey_core::KdfParams;
use tauri::ipc::Invoke;
use tauri::{Manager, Runtime};

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            // Local mode starts the embedded server (the CLI expects it on 7700); remote mode and
            // first launch start nothing until the UI calls `server_connect`.
            let backend = tauri::async_runtime::block_on(backend::Backend::open(
                &data_dir,
                KdfParams::RECOMMENDED,
                backend::LOCAL_ADDR,
            ))
            .map_err(|e| e as Box<dyn std::error::Error>)?;
            let info = tauri::async_runtime::block_on(backend.server_info());
            if let Some(e) = &info.error {
                eprintln!(
                    "darkey: local HTTPS server not started on {}: {e}",
                    info.address
                );
            }
            app.manage(backend);
            app.manage(commands::ClipboardGeneration::default());
            Ok(())
        })
        .invoke_handler(invoke_handler())
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

pub fn invoke_handler<R: Runtime>() -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    tauri::generate_handler![
        commands::server_config,
        commands::server_probe,
        commands::server_connect,
        commands::server_reset,
        commands::vault_status,
        commands::vault_init,
        commands::vault_unlock,
        commands::vault_lock,
        commands::vault_change_password,
        commands::projects_list,
        commands::project_create,
        commands::project_delete,
        commands::project_rotate,
        commands::secrets_list,
        commands::secret_put,
        commands::secret_reveal,
        commands::secret_copy,
        commands::secret_delete,
        commands::clipboard_copy,
        commands::agents_list,
        commands::agent_create,
        commands::agent_revoke,
        commands::audit_list,
        commands::server_info,
    ]
}
