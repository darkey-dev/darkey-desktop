//! Tauri commands: thin wrappers over [`Backend`]. Passwords and values arriving from the
//! webview are wrapped in `Zeroizing` so our copies are wiped after use.

use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use tauri::{AppHandle, Runtime, State};
use tauri_plugin_clipboard_manager::ClipboardExt;
use zeroize::Zeroizing;

use crate::access::AccessPoller;
use crate::backend::{
    AccessRequest, AgentInfo, ApprovedAccess, AuditEntry, Backend, CommandError, CommandResult,
    CreatedAgent, InitResult, Project, SecretMeta, ServerInfo, UnlockMethod, VaultStatus,
};
use crate::files::{self, ChosenFiles, PickedFile};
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
    poller: State<'_, AccessPoller>,
    config: ServerConfig,
) -> CommandResult<VaultStatus> {
    let status = backend.connect(config).await?;
    poller.stop();
    Ok(status)
}

#[tauri::command]
pub async fn server_reset(
    backend: State<'_, Backend>,
    poller: State<'_, AccessPoller>,
) -> CommandResult<()> {
    poller.stop();
    backend.reset().await
}

#[tauri::command]
pub async fn vault_status(backend: State<'_, Backend>) -> CommandResult<VaultStatus> {
    backend.status().await
}

#[tauri::command]
pub async fn vault_init<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
    poller: State<'_, AccessPoller>,
    username: String,
    password: String,
) -> CommandResult<InitResult> {
    let res = backend.init(&username, Zeroizing::new(password)).await?;
    poller.start(app);
    Ok(res)
}

#[tauri::command]
pub async fn vault_unlock<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
    poller: State<'_, AccessPoller>,
    method: UnlockMethod,
    secret: String,
) -> CommandResult<()> {
    backend.unlock(method, Zeroizing::new(secret)).await?;
    poller.start(app);
    Ok(())
}

#[tauri::command]
pub async fn vault_lock(
    backend: State<'_, Backend>,
    poller: State<'_, AccessPoller>,
) -> CommandResult<()> {
    poller.stop();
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

/// Native file picker. The chosen path is remembered so `secret_put_file` accepts it; `None`
/// when cancelled.
#[tauri::command]
pub async fn secret_pick_file<R: Runtime>(
    app: AppHandle<R>,
    chosen: State<'_, ChosenFiles>,
) -> CommandResult<Option<PickedFile>> {
    use tauri_plugin_dialog::DialogExt;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog().file().pick_file(move |p| {
        let _ = tx.send(p);
    });
    let Some(picked) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = picked.into_path().map_err(CommandError::internal)?;
    chosen.allow([path.clone()]);
    files::inspect(&path).map(Some)
}

/// Name and size of a file dropped on the window.
#[tauri::command]
pub fn file_inspect(chosen: State<'_, ChosenFiles>, path: String) -> CommandResult<PickedFile> {
    files::inspect(&chosen.check(&path)?)
}

/// Reads the file here and uploads it: its content never passes through the webview.
#[tauri::command]
pub async fn secret_put_file(
    backend: State<'_, Backend>,
    chosen: State<'_, ChosenFiles>,
    project_id: String,
    name: String,
    path: String,
) -> CommandResult<()> {
    let path = chosen.check(&path)?;
    backend.put_secret_file(&project_id, &name, &path).await
}

/// Asks where to save a file secret and writes it there, readable by the user only. Returns the
/// path written, or `None` when cancelled.
#[tauri::command]
pub async fn secret_export<R: Runtime>(
    app: AppHandle<R>,
    backend: State<'_, Backend>,
    project_id: String,
    name: String,
) -> CommandResult<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let (filename, bytes) = backend.reveal_file(&project_id, &name).await?;
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.dialog()
        .file()
        .set_file_name(&filename)
        .save_file(move |p| {
            let _ = tx.send(p);
        });
    let Some(target) = rx.await.ok().flatten() else {
        return Ok(None);
    };
    let path = target.into_path().map_err(CommandError::internal)?;
    files::write_private(&path, &bytes)?;
    Ok(Some(path.to_string_lossy().into_owned()))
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
    permissions: Option<Vec<String>>,
) -> CommandResult<CreatedAgent> {
    backend
        .create_agent(&name, &projects, ttl_secs, &permissions.unwrap_or_default())
        .await
}

#[tauri::command]
pub async fn agent_revoke(backend: State<'_, Backend>, id: String) -> CommandResult<()> {
    backend.revoke_agent(&id).await
}

#[tauri::command]
pub async fn access_requests_pending(
    backend: State<'_, Backend>,
) -> CommandResult<Vec<AccessRequest>> {
    backend.access_requests_pending().await
}

#[tauri::command]
pub async fn access_request_approve(
    backend: State<'_, Backend>,
    id: String,
    ttl_secs: Option<i64>,
) -> CommandResult<ApprovedAccess> {
    backend.approve_access_request(&id, ttl_secs).await
}

#[tauri::command]
pub async fn access_request_deny(backend: State<'_, Backend>, id: String) -> CommandResult<()> {
    backend.deny_access_request(&id).await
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
        app.manage(ChosenFiles::default());
        app.manage(AccessPoller::new(Duration::from_millis(20)));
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

    fn init_with_project(w: &WebviewWindow<MockRuntime>, name: &str) -> String {
        call(
            w,
            "vault_init",
            json!({ "username": "Ada", "password": PW }),
        )
        .unwrap();
        let project = call(w, "project_create", json!({ "name": name })).unwrap();
        project["id"].as_str().unwrap().to_owned()
    }

    #[test]
    fn file_secrets_go_by_chosen_path_only() {
        let dir = tempfile::tempdir().unwrap();
        let (app, w) = app(dir.path());
        let id = init_with_project(&w, "ios");
        let key = dir.path().join("AuthKey_ABC.p8");
        std::fs::write(&key, b"-----BEGIN PRIVATE KEY-----").unwrap();
        let path = key.to_str().unwrap();
        let put = |name: &str, path: &str| {
            call(
                &w,
                "secret_put_file",
                json!({ "projectId": id, "name": name, "path": path }),
            )
        };

        // Neither picked nor dropped: refused before anything is read.
        assert_eq!(put("APPLE_KEY", path).unwrap_err()["code"], "forbidden");
        assert_eq!(
            call(&w, "file_inspect", json!({ "path": path })).unwrap_err()["code"],
            "forbidden"
        );

        let big = dir.path().join("big.p12");
        std::fs::write(&big, vec![0u8; files::MAX_FILE_SIZE as usize + 1]).unwrap();
        let missing = dir.path().join("missing.pem");
        app.state::<ChosenFiles>()
            .allow([key.clone(), big.clone(), missing.clone()]);

        assert_eq!(
            call(&w, "file_inspect", json!({ "path": path })).unwrap(),
            json!({ "path": path, "filename": "AuthKey_ABC.p8", "size": 27 })
        );
        assert_eq!(put("APPLE_KEY", path).unwrap(), Value::Null);
        let err = put("BIG", big.to_str().unwrap()).unwrap_err();
        assert_eq!(err["code"], "file_too_large");
        let err = put("MISSING", missing.to_str().unwrap()).unwrap_err();
        assert_eq!(err["code"], "file_unreadable");

        let list = call(&w, "secrets_list", json!({ "projectId": id })).unwrap();
        assert_eq!(list.as_array().unwrap().len(), 1);
        assert_eq!(list[0]["kind"], "file");
        assert_eq!(list[0]["filename"], "AuthKey_ABC.p8");
        assert_eq!(list[0]["size"], 27);
        // A file is never handed to the webview as text.
        for cmd in ["secret_reveal", "secret_copy"] {
            let err = call(&w, cmd, json!({ "projectId": id, "name": "APPLE_KEY" })).unwrap_err();
            assert_eq!(err["code"], "is_file", "{cmd}");
        }
    }

    #[test]
    fn access_requests_poll_only_while_unlocked() {
        use std::sync::{Arc, Mutex};
        use tauri::Listener;

        let dir = tempfile::tempdir().unwrap();
        let (app, w) = app(dir.path());
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let sink = events.clone();
        app.listen_any(crate::access::EVENT, move |e| {
            sink.lock()
                .unwrap()
                .push(serde_json::from_str(e.payload()).unwrap());
        });
        let wait_for = |pred: &dyn Fn(&[Value]) -> bool| {
            for _ in 0..200 {
                if pred(&events.lock().unwrap()) {
                    return true;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
            false
        };
        let poller = || app.state::<AccessPoller>().is_running();

        assert!(!poller());
        let home = init_with_project(&w, "home");
        for name in ["ios", "web"] {
            let p = call(&w, "project_create", json!({ "name": name })).unwrap();
            call(
                &w,
                "secret_put",
                json!({ "projectId": p["id"], "name": "KEY", "value": "v-1234567890" }),
            )
            .unwrap();
        }
        assert!(poller(), "started by init");
        let agent = call(
            &w,
            "agent_create",
            json!({ "name": "claude", "projects": [home], "ttlSecs": null }),
        )
        .unwrap();
        let token = agent["token"].as_str().unwrap().to_owned();
        let ask = |project: &str| {
            let backend = app.state::<Backend>();
            let body = json!({ "project": project, "secret": "KEY", "reason": "deploy", "ttl_secs": 3600 });
            tauri::async_runtime::block_on(backend.raw(
                axum::http::Method::POST,
                "/v1/agent/access-requests",
                &token,
                Some(body),
            ))
        };

        assert!(wait_for(&|e| e.last().is_some_and(|l| l == &json!([]))));
        let (status, req) = ask("ios");
        assert_eq!(status, axum::http::StatusCode::ACCEPTED, "{req}");
        assert!(wait_for(&|e| e.last().is_some_and(|l| l
            .as_array()
            .unwrap()
            .len()
            == 1)));
        let pending = call(&w, "access_requests_pending", json!({})).unwrap();
        assert_eq!(pending[0]["agent_name"], "claude");
        assert_eq!(pending[0]["project_name"], "ios");
        assert_eq!(pending[0]["secret_name"], "KEY");
        let id = pending[0]["id"].as_str().unwrap();

        let approved = call(
            &w,
            "access_request_approve",
            json!({ "id": id, "ttlSecs": 86_400 }),
        )
        .unwrap();
        assert_eq!(approved["granted_ttl_secs"], 86_400);
        assert!(approved["granted_until"].is_i64());
        let err = call(&w, "access_request_deny", json!({ "id": id })).unwrap_err();
        assert_eq!(err["code"], "conflict");
        assert!(wait_for(&|e| e.last().is_some_and(|l| l == &json!([]))));
        let agents = call(&w, "agents_list", json!({})).unwrap();
        assert_eq!(
            agents[0]["grants"].as_array().unwrap().len(),
            1,
            "no new project"
        );
        assert_eq!(agents[0]["secret_grants"][0]["secret_name"], "KEY");

        // Locked: the poller stops and nothing more is pushed.
        call(&w, "vault_lock", json!({})).unwrap();
        assert!(!poller());
        let seen = events.lock().unwrap().len();
        std::thread::sleep(Duration::from_millis(150));
        assert_eq!(events.lock().unwrap().len(), seen);

        // Unlocked again: it restarts and sees a new request.
        call(
            &w,
            "vault_unlock",
            json!({ "method": "password", "secret": PW }),
        )
        .unwrap();
        assert!(poller());
        let (status, _) = ask("web");
        assert_eq!(status, axum::http::StatusCode::ACCEPTED);
        assert!(wait_for(&|e| {
            e.last().is_some_and(|l| {
                l.as_array()
                    .unwrap()
                    .iter()
                    .any(|r| r["project_name"] == "web")
            })
        }));
        let pending = call(&w, "access_requests_pending", json!({})).unwrap();
        let id = pending[0]["id"].as_str().unwrap();
        call(&w, "access_request_deny", json!({ "id": id })).unwrap();

        // Session lost elsewhere (the CLI locks the vault): the poller ends by itself.
        let cli = app.state::<Backend>();
        tauri::async_runtime::block_on(async {
            let (_, res) = cli
                .raw(
                    axum::http::Method::POST,
                    "/v1/vault/unlock",
                    "",
                    Some(json!({ "password": PW })),
                )
                .await;
            let t = res["token"].as_str().unwrap().to_owned();
            cli.raw(axum::http::Method::POST, "/v1/vault/lock", &t, None)
                .await;
        });
        for _ in 0..200 {
            if !poller() {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!poller());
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
