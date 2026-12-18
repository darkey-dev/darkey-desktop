//! Tauri commands: thin wrappers over [`Backend`]. Passwords and values arriving from the
//! webview are wrapped in `Zeroizing` so our copies are wiped after use.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Runtime, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use zeroize::Zeroizing;

use crate::backend::{
    AgentInfo, AuditEntry, Backend, CommandError, CommandResult, CreatedAgent, InitResult, Project,
    SecretMeta, ServerInfo, UnlockMethod, VaultStatus,
};

pub const CLIPBOARD_CLEAR_SECS: u64 = 30;

/// Bumped on each copy so only the latest copy's timer clears the clipboard.
#[derive(Default)]
pub struct ClipboardGeneration(AtomicU64);

fn copy_with_auto_clear<R: Runtime>(
    app: &AppHandle<R>,
    generation: &ClipboardGeneration,
    text: Zeroizing<String>,
) -> CommandResult<u64> {
    app.clipboard()
        .write_text(text.as_str())
        .map_err(|e| CommandError::new("clipboard", e.to_string()))?;
    let mine = generation.0.fetch_add(1, Ordering::SeqCst) + 1;
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(CLIPBOARD_CLEAR_SECS)).await;
        let generation = tauri::Manager::state::<ClipboardGeneration>(&app);
        if generation.0.load(Ordering::SeqCst) != mine {
            return;
        }
        // Leave the clipboard alone if the user has copied something else since.
        let current = app.clipboard().read_text().ok().map(Zeroizing::new);
        if current.as_deref().map(String::as_str) == Some(text.as_str()) {
            let _ = app.clipboard().clear();
        }
    });
    Ok(CLIPBOARD_CLEAR_SECS)
}

#[tauri::command]
pub async fn vault_status(backend: State<'_, Backend>) -> CommandResult<VaultStatus> {
    backend.status().await
}

#[tauri::command]
pub async fn vault_init(
    backend: State<'_, Backend>,
    password: String,
) -> CommandResult<InitResult> {
    backend.init(Zeroizing::new(password)).await
}

#[tauri::command]
pub async fn vault_unlock(
    backend: State<'_, Backend>,
    method: UnlockMethod,
    secret: String,
) -> CommandResult<()> {
    backend.unlock(method, Zeroizing::new(secret)).await
}

#[tauri::command]
pub async fn vault_lock(backend: State<'_, Backend>) -> CommandResult<()> {
    backend.lock().await
}

#[tauri::command]
pub async fn vault_change_password(
    backend: State<'_, Backend>,
    new_password: String,
) -> CommandResult<()> {
    backend.change_password(Zeroizing::new(new_password)).await
}

#[tauri::command]
pub async fn projects_list(backend: State<'_, Backend>) -> CommandResult<Vec<Project>> {
    backend.projects().await
}

#[tauri::command]
pub async fn project_create(backend: State<'_, Backend>, name: String) -> CommandResult<Project> {
    backend.create_project(&name).await
}

#[tauri::command]
pub async fn project_delete(backend: State<'_, Backend>, id: String) -> CommandResult<()> {
    backend.delete_project(&id).await
}

#[tauri::command]
pub async fn project_rotate(backend: State<'_, Backend>, id: String) -> CommandResult<()> {
    backend.rotate_project(&id).await
}

#[tauri::command]
pub async fn secrets_list(
    backend: State<'_, Backend>,
    project_id: String,
) -> CommandResult<Vec<SecretMeta>> {
    backend.secrets(&project_id).await
}

#[tauri::command]
pub async fn secret_put(
    backend: State<'_, Backend>,
    project_id: String,
    name: String,
    value: String,
) -> CommandResult<()> {
    backend
        .put_secret(&project_id, &name, Zeroizing::new(value))
        .await
}

/// Returns the value to the webview: only used for an explicit "reveal" click.
#[tauri::command]
pub async fn secret_reveal(
    backend: State<'_, Backend>,
    project_id: String,
    name: String,
) -> CommandResult<String> {
    let value = backend.reveal_secret(&project_id, &name).await?;
    Ok(value.as_str().to_owned())
}

/// Copies a secret without the value ever reaching the webview. Returns the seconds before the
/// clipboard is cleared.
#[tauri::command]
pub async fn secret_copy<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
    generation: State<'_, ClipboardGeneration>,
    project_id: String,
    name: String,
) -> CommandResult<u64> {
    let value = backend.reveal_secret(&project_id, &name).await?;
    copy_with_auto_clear(&app, &generation, value)
}

/// For text the UI already shows (agent token, fingerprint), still cleared after a delay.
#[tauri::command]
pub fn clipboard_copy<R: Runtime>(
    app: AppHandle<R>,
    generation: State<'_, ClipboardGeneration>,
    text: String,
) -> CommandResult<u64> {
    copy_with_auto_clear(&app, &generation, Zeroizing::new(text))
}

#[tauri::command]
pub async fn secret_delete(
    backend: State<'_, Backend>,
    project_id: String,
    name: String,
) -> CommandResult<()> {
    backend.delete_secret(&project_id, &name).await
}

#[tauri::command]
pub async fn agents_list(backend: State<'_, Backend>) -> CommandResult<Vec<AgentInfo>> {
    backend.agents().await
}

#[tauri::command]
pub async fn agent_create(
    backend: State<'_, Backend>,
    name: String,
    projects: Vec<String>,
    ttl_secs: Option<i64>,
) -> CommandResult<CreatedAgent> {
    backend.create_agent(&name, &projects, ttl_secs).await
}

#[tauri::command]
pub async fn agent_revoke(backend: State<'_, Backend>, id: String) -> CommandResult<()> {
    backend.revoke_agent(&id).await
}

#[tauri::command]
pub async fn audit_list(
    backend: State<'_, Backend>,
    limit: Option<i64>,
    before_id: Option<i64>,
) -> CommandResult<Vec<AuditEntry>> {
    backend.audit(limit, before_id).await
}

#[tauri::command]
pub fn server_info(info: State<'_, ServerInfo>) -> ServerInfo {
    info.inner().clone()
}
