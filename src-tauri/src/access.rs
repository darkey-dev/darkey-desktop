//! Watches for agent access requests while the vault is unlocked, and pushes them to the webview.
//!
//! Polling runs here rather than in the webview so it keeps going while the window is hidden or
//! minimized, and so a new request can bring the window to the front.

use std::collections::HashSet;
use std::sync::Mutex;
use std::time::Duration;

use tauri::async_runtime::JoinHandle;
use tauri::{AppHandle, Emitter, Manager, Runtime, UserAttentionType};

use crate::backend::{AccessRequest, Backend};

pub const EVENT: &str = "access-request";
pub const POLL_INTERVAL: Duration = Duration::from_secs(3);

pub struct AccessPoller {
    interval: Duration,
    task: Mutex<Option<JoinHandle<()>>>,
}

impl AccessPoller {
    pub fn new(interval: Duration) -> Self {
        Self {
            interval,
            task: Mutex::new(None),
        }
    }

    /// (Re)starts polling for the current session. Call after a successful unlock.
    pub fn start<R: Runtime>(&self, app: AppHandle<R>) {
        let interval = self.interval;
        let mut task = self.task.lock().expect("poisoned");
        if let Some(old) = task.take() {
            old.abort();
        }
        *task = Some(tauri::async_runtime::spawn(run(app, interval)));
    }

    /// Call on lock and on server switch. The task also ends by itself when the session is gone.
    pub fn stop(&self) {
        if let Some(task) = self.task.lock().expect("poisoned").take() {
            task.abort();
        }
    }

    pub fn is_running(&self) -> bool {
        self.task
            .lock()
            .expect("poisoned")
            .as_ref()
            .is_some_and(|t| !t.inner().is_finished())
    }
}

async fn run<R: Runtime>(app: AppHandle<R>, interval: Duration) {
    let mut seen = HashSet::new();
    let mut last: Option<Vec<String>> = None;
    loop {
        let backend = app.state::<Backend>();
        if !backend.has_session().await {
            return;
        }
        match backend.access_requests_pending().await {
            Ok(list) => {
                let ids: Vec<String> = list.iter().map(|r| r.id.clone()).collect();
                let fresh: Vec<&AccessRequest> =
                    list.iter().filter(|r| !seen.contains(&r.id)).collect();
                if !fresh.is_empty() {
                    alert(&app, fresh[0], fresh.len());
                }
                seen.extend(ids.iter().cloned());
                if last.as_ref() != Some(&ids) {
                    let _ = app.emit(EVENT, &list);
                    last = Some(ids);
                }
            }
            Err(e) if matches!(e.code, "unauthorized" | "locked" | "not_configured") => return,
            // Network hiccup with a remote server: try again next tick.
            Err(_) => {}
        }
        tokio::time::sleep(interval).await;
    }
}

/// Brings the window to the front, and posts a system notification if it was not focused.
fn alert<R: Runtime>(app: &AppHandle<R>, first: &AccessRequest, count: usize) {
    let Some(window) = app.get_webview_window("main") else {
        return;
    };
    let focused = window.is_focused().unwrap_or(false);
    let _ = window.show();
    let _ = window.unminimize();
    let _ = window.set_focus();
    let _ = window.request_user_attention(Some(UserAttentionType::Critical));
    if focused {
        return;
    }
    use tauri_plugin_notification::{Notification, NotificationExt};
    // Not registered in tests.
    if app.try_state::<Notification<R>>().is_none() {
        return;
    }
    let what = match &first.secret_name {
        Some(secret) => format!("à la clé {secret} ({})", first.project_name),
        None => format!("au projet entier {}", first.project_name),
    };
    let body = if count > 1 {
        format!(
            "« {} » demande l'accès {what} (+{} autres)",
            first.agent_name,
            count - 1
        )
    } else {
        format!("« {} » demande l'accès {what}", first.agent_name)
    };
    let _ = app
        .notification()
        .builder()
        .title("Darkey : demande d'accès")
        .body(body)
        .show();
}
