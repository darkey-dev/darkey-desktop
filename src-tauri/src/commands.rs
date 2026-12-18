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
use crate::server::{self, Probe, ServerConfig};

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

/// `None` on first launch: the UI then asks for local or remote.
#[tauri::command]
pub async fn server_config(backend: State<'_, Backend>) -> CommandResult<Option<ServerConfig>> {
    Ok(backend.config().await)
}

/// Trust on first use: the UI shows the fingerprint and the user confirms before connecting.
#[tauri::command]
pub async fn server_probe(url: String) -> CommandResult<Probe> {
    server::probe(&url).await
}

/// Saves the choice, switches to it and drops any owner session.
#[tauri::command]
pub async fn server_connect(
    backend: State<'_, Backend>,
    config: ServerConfig,
) -> CommandResult<VaultStatus> {
    backend.connect(config).await
}

#[tauri::command]
pub async fn server_reset(backend: State<'_, Backend>) -> CommandResult<()> {
    backend.reset().await
}

#[tauri::command]
pub async fn vault_status(backend: State<'_, Backend>) -> CommandResult<VaultStatus> {
    backend.status().await
}

#[tauri::command]
pub async fn vault_init(
    backend: State<'_, Backend>,
    username: String,
    password: String,
) -> CommandResult<InitResult> {
    backend.init(&username, Zeroizing::new(password)).await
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
pub async fn server_info(backend: State<'_, Backend>) -> CommandResult<ServerInfo> {
    Ok(backend.server_info().await)
}

#[cfg(test)]
mod tests {
    use darkey_api::{AppState, open_db, router};
    use darkey_core::KdfParams;
    use serde_json::{Value, json};
    use tauri::Manager;
    use tauri::ipc::{CallbackFn, InvokeBody};
    use tauri::test::{
        INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context, noop_assets,
    };
    use tauri::webview::InvokeRequest;
    use tauri::{App, WebviewWindow, WebviewWindowBuilder};

    use super::*;

    const PW: &str = "correct horse battery";

    fn app(dir: &std::path::Path) -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
        let backend = tauri::async_runtime::block_on(async {
            let db = open_db(&dir.join("t.db")).await.unwrap();
            Backend::new(router(AppState::new(db, KdfParams::INSECURE_FOR_TESTS)))
        });
        app_with(backend)
    }

    fn app_with(backend: Backend) -> (App<MockRuntime>, WebviewWindow<MockRuntime>) {
        let app = mock_builder()
            .invoke_handler(crate::invoke_handler())
            .build(mock_context(noop_assets()))
            .unwrap();
        app.manage(backend);
        app.manage(ClipboardGeneration::default());
        let webview = WebviewWindowBuilder::new(&app, "main", Default::default())
            .build()
            .unwrap();
        (app, webview)
    }

    fn call(webview: &WebviewWindow<MockRuntime>, cmd: &str, args: Value) -> Result<Value, Value> {
        get_ipc_response(
            webview,
            InvokeRequest {
                cmd: cmd.into(),
                callback: CallbackFn(0),
                error: CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: InvokeBody::Json(args),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|b| b.deserialize::<Value>().unwrap())
    }

    #[test]
    fn owner_token_never_reaches_the_webview() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w) = app(dir.path());

        let init = call(
            &w,
            "vault_init",
            json!({ "username": "Ada", "password": PW }),
        )
        .unwrap();
        let keys: Vec<_> = init.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["recovery_phrase"]);
        assert!(!init.to_string().contains("dk_owner_"));
        assert_eq!(
            call(&w, "vault_status", json!({})).unwrap(),
            json!({ "initialized": true, "unlocked": true, "username": "Ada" })
        );

        call(&w, "vault_lock", json!({})).unwrap();
        let unlocked = call(
            &w,
            "vault_unlock",
            json!({ "method": "password", "secret": PW }),
        )
        .unwrap();
        assert_eq!(unlocked, Value::Null);
    }

    #[test]
    fn commands_take_camel_case_args_and_return_coded_errors() {
        let dir = tempfile::tempdir().unwrap();
        let (_app, w) = app(dir.path());

        let err = call(&w, "projects_list", json!({})).unwrap_err();
        assert_eq!(err["code"], "unauthorized");

        call(
            &w,
            "vault_init",
            json!({ "username": "Ada", "password": PW }),
        )
        .unwrap();
        let project = call(&w, "project_create", json!({ "name": "billing" })).unwrap();
        let id = project["id"].as_str().unwrap();
        call(
            &w,
            "secret_put",
            json!({ "projectId": id, "name": "OPENAI_API_KEY", "value": "sk-1" }),
        )
        .unwrap();
        let list = call(&w, "secrets_list", json!({ "projectId": id })).unwrap();
        assert_eq!(list[0]["name"], "OPENAI_API_KEY");
        assert!(list[0].get("value").is_none());
        assert_eq!(
            call(
                &w,
                "secret_reveal",
                json!({ "projectId": id, "name": "OPENAI_API_KEY" })
            )
            .unwrap(),
            "sk-1"
        );

        let agent = call(
            &w,
            "agent_create",
            json!({ "name": "ci", "projects": [id], "ttlSecs": 60 }),
        )
        .unwrap();
        assert!(agent["token"].as_str().unwrap().starts_with("dk_agent_"));
        let audit = call(&w, "audit_list", json!({ "limit": 1, "beforeId": null })).unwrap();
        assert_eq!(audit.as_array().unwrap().len(), 1);

        let err = call(
            &w,
            "secret_delete",
            json!({ "projectId": id, "name": "MISSING" }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "not_found");
    }

    #[test]
    fn server_commands_remote_flow() {
        use crate::backend::test_support::{ANY, colons, remote_api};
        let api = tauri::async_runtime::block_on(remote_api());
        let dir = tempfile::tempdir().unwrap();
        let backend = tauri::async_runtime::block_on(Backend::open(
            dir.path(),
            KdfParams::INSECURE_FOR_TESTS,
            ANY,
        ))
        .unwrap();
        let (_app, w) = app_with(backend);

        assert_eq!(call(&w, "server_config", json!({})).unwrap(), Value::Null);
        let err = call(&w, "vault_status", json!({})).unwrap_err();
        assert_eq!(err["code"], "not_configured");
        let info = call(&w, "server_info", json!({})).unwrap();
        assert_eq!(info["mode"], Value::Null);
        assert_eq!(info["url"], Value::Null);
        assert_eq!(info["listening"], false);

        let err = call(&w, "server_probe", json!({ "url": "http://example.com" })).unwrap_err();
        assert_eq!(err["code"], "invalid_url");
        let probe = call(&w, "server_probe", json!({ "url": api.url })).unwrap();
        let fp = colons(&api.fingerprint);
        assert_eq!(
            probe,
            json!({
                "fingerprint": fp,
                "trustedBySystem": false,
                "status": { "initialized": false, "unlocked": false, "username": null }
            })
        );

        let err = call(
            &w,
            "server_connect",
            json!({ "config": { "mode": "remote", "url": api.url, "fingerprint": "00".repeat(32) } }),
        )
        .unwrap_err();
        assert_eq!(err["code"], "fingerprint_mismatch");
        let config = json!({ "mode": "remote", "url": api.url, "fingerprint": fp });
        let status = call(&w, "server_connect", json!({ "config": config })).unwrap();
        assert_eq!(
            status,
            json!({ "initialized": false, "unlocked": false, "username": null })
        );
        assert_eq!(call(&w, "server_config", json!({})).unwrap(), config);

        let err = call(&w, "vault_init", json!({ "username": " ", "password": PW })).unwrap_err();
        assert_eq!(err["code"], "bad_request");
        let init = call(
            &w,
            "vault_init",
            json!({ "username": "Ada", "password": PW }),
        )
        .unwrap();
        let keys: Vec<_> = init.as_object().unwrap().keys().collect();
        assert_eq!(keys, ["recovery_phrase"]);
        assert_eq!(
            call(&w, "vault_status", json!({})).unwrap(),
            json!({ "initialized": true, "unlocked": true, "username": "Ada" })
        );
        call(&w, "project_create", json!({ "name": "billing" })).unwrap();

        let info = call(&w, "server_info", json!({})).unwrap();
        assert_eq!(info["mode"], "remote");
        assert_eq!(info["url"], api.url);
        assert_eq!(info["fingerprint"], fp);

        assert_eq!(call(&w, "server_reset", json!({})).unwrap(), Value::Null);
        assert_eq!(call(&w, "server_config", json!({})).unwrap(), Value::Null);
        assert!(!dir.path().join("server.json").exists());
        let err = call(&w, "projects_list", json!({})).unwrap_err();
        assert_eq!(err["code"], "not_configured");
    }

    #[test]
    fn server_commands_local_flow() {
        use crate::backend::test_support::ANY;
        let dir = tempfile::tempdir().unwrap();
        let backend = tauri::async_runtime::block_on(Backend::open(
            dir.path(),
            KdfParams::INSECURE_FOR_TESTS,
            ANY,
        ))
        .unwrap();
        let (_app, w) = app_with(backend);

        let status = call(
            &w,
            "server_connect",
            json!({ "config": { "mode": "local" } }),
        )
        .unwrap();
        assert_eq!(
            status,
            json!({ "initialized": false, "unlocked": false, "username": null })
        );
        assert_eq!(
            call(&w, "server_config", json!({})).unwrap(),
            json!({ "mode": "local" })
        );
        let info = call(&w, "server_info", json!({})).unwrap();
        assert_eq!(info["mode"], "local");
        assert_eq!(info["url"], Value::Null);
        assert_eq!(info["listening"], true);
        assert_eq!(info["fingerprint"].as_str().unwrap().len(), 64);
        let err = call(&w, "server_connect", json!({ "config": { "mode": "ftp" } })).unwrap_err();
        assert!(err.as_str().is_some_and(|e| e.contains("config")), "{err}");
    }
}
