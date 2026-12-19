//! Plain-Rust layer between the Tauri commands and a Darkey API.
//!
//! The webview never talks HTTP and never sees the owner session token, kept here on the Rust
//! side. Two transports: in local mode every UI request is dispatched in-process to the
//! embedded axum router with `tower::ServiceExt::oneshot` (the same router is also served over
//! HTTPS on 127.0.0.1 for the CLI); in remote mode it goes over HTTPS to a darkey-api on a VPS.

use std::net::{SocketAddr, TcpListener};
use std::path::{Path, PathBuf};

use crate::files;
use crate::server::{self, Remote, ServerConfig};

use axum::Router;
use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::{Method, Request, StatusCode, header};
use axum_server::tls_rustls::RustlsConfig;
use darkey_api::{AppState, open_db, router, tls};
use darkey_core::KdfParams;
use http_body_util::BodyExt;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::sync::Mutex;
use tower::ServiceExt;
use zeroize::Zeroizing;

pub const LOCAL_ADDR: SocketAddr =
    SocketAddr::new(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST), 7700);

/// Error sent to the webview. `code` is stable and translated by the UI; `message` is the
/// API's own (English) detail, never a secret value.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct CommandError {
    pub code: &'static str,
    pub message: String,
}

impl CommandError {
    pub fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
        }
    }

    pub(crate) fn internal(e: impl std::fmt::Display) -> Self {
        Self::new("internal", e.to_string())
    }
}

impl std::fmt::Display for CommandError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{}: {}", self.code, self.message)
    }
}

impl std::error::Error for CommandError {}

pub type CommandResult<T> = Result<T, CommandError>;

fn code_for(status: StatusCode) -> &'static str {
    match status {
        StatusCode::BAD_REQUEST => "bad_request",
        StatusCode::UNAUTHORIZED => "unauthorized",
        StatusCode::FORBIDDEN => "forbidden",
        StatusCode::NOT_FOUND => "not_found",
        StatusCode::CONFLICT => "conflict",
        StatusCode::LOCKED => "locked",
        StatusCode::PRECONDITION_FAILED => "not_initialized",
        StatusCode::TOO_MANY_REQUESTS => "too_many_requests",
        StatusCode::PAYLOAD_TOO_LARGE => "file_too_large",
        _ => "internal",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultStatus {
    pub initialized: bool,
    /// True only when this app holds a valid owner session, not merely when the vault is open.
    pub unlocked: bool,
    /// Set at init. `None` for vaults created without one (or by an older server).
    #[serde(default)]
    pub username: Option<String>,
}

const MAX_USERNAME_LEN: usize = 64;

/// Same rule as darkey-api: trimmed, 1 to 64 characters, no control characters.
pub fn normalize_username(raw: &str) -> CommandResult<String> {
    let name = raw.trim();
    let len = name.chars().count();
    if len == 0 || len > MAX_USERNAME_LEN || name.chars().any(char::is_control) {
        return Err(CommandError::new(
            "bad_request",
            format!(
                "username must be 1 to {MAX_USERNAME_LEN} characters, without control characters"
            ),
        ));
    }
    Ok(name.to_owned())
}

#[derive(Debug, Clone, Serialize)]
pub struct InitResult {
    pub recovery_phrase: String,
}

#[derive(Debug, Clone, Copy, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum UnlockMethod {
    Password,
    RecoveryPhrase,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Project {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    pub rotated_at: Option<i64>,
}

#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SecretKind {
    /// Older servers send no kind: everything was text.
    #[default]
    Text,
    File,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SecretMeta {
    pub name: String,
    #[serde(default)]
    pub kind: SecretKind,
    /// Files only: the original name, e.g. `AuthKey_ABC123.p8`.
    #[serde(default)]
    pub filename: Option<String>,
    /// Files only: decoded size in bytes.
    #[serde(default)]
    pub size: Option<i64>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Grant {
    pub project_id: String,
    /// `None`: permanent. Otherwise a temporary grant, typically from an approved request.
    pub expires_at: Option<i64>,
}

/// One secret opened by an approved access request; the rest of its project stays closed.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SecretGrant {
    pub project_id: String,
    pub secret_name: String,
    pub expires_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AgentInfo {
    pub id: String,
    pub name: String,
    pub projects: Vec<String>,
    #[serde(default)]
    pub grants: Vec<Grant>,
    /// Absent from servers that predate per-secret grants.
    #[serde(default)]
    pub secret_grants: Vec<SecretGrant>,
    pub created_at: i64,
    pub expires_at: Option<i64>,
    pub revoked_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CreatedAgent {
    pub id: String,
    pub token: String,
    pub expires_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AuditEntry {
    pub id: i64,
    pub at: i64,
    pub actor: String,
    pub action: String,
    pub project_id: Option<String>,
    pub secret_name: Option<String>,
    pub allowed: bool,
    /// Extra context, e.g. `ttl_secs=86400` on `access.approve`. Absent from older servers.
    #[serde(default)]
    pub detail: Option<String>,
}

/// What an approval granted. Both `None` from older servers, which ignore the chosen duration.
#[derive(Debug, Default, Serialize, Deserialize, PartialEq)]
pub struct ApprovedAccess {
    #[serde(default)]
    pub granted_ttl_secs: Option<i64>,
    /// When the access now ends; `None` if the agent had permanent access to the project anyway.
    #[serde(default)]
    pub granted_until: Option<i64>,
}

#[derive(Deserialize)]
struct InitResponse {
    recovery_phrase: String,
    token: String,
}

#[derive(Deserialize)]
struct TokenResponse {
    token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AccessRequest {
    pub id: String,
    pub agent_id: String,
    pub agent_name: String,
    pub project_id: String,
    pub project_name: String,
    /// The one secret asked for: an approval opens it alone. `None`: the whole project.
    #[serde(default)]
    pub secret_name: Option<String>,
    /// Written by the agent: the UI shows it as plain text only.
    pub reason: String,
    /// The duration the agent suggests; the owner picks the actual one when approving.
    pub ttl_secs: i64,
    pub status: String,
    pub created_at: i64,
    /// When the request stops waiting for an answer.
    pub expires_at: i64,
}

#[derive(Deserialize)]
struct SecretValue {
    #[serde(default)]
    kind: SecretKind,
    value: Option<String>,
    filename: Option<String>,
    content_b64: Option<String>,
}

/// A decrypted secret, wiped from memory when dropped.
enum Revealed {
    Text(Zeroizing<String>),
    File {
        filename: String,
        bytes: Zeroizing<Vec<u8>>,
    },
}

/// Percent-encodes one path segment so a name can never add segments or a query to the URI.
fn seg(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

#[derive(Clone)]
enum Transport {
    /// First launch: no server chosen yet.
    Unconfigured,
    InProcess(Router),
    Remote(Remote),
}

struct Conn {
    /// Bumped on every transport switch, so a reply from the previous server can never set or
    /// drop the session of the new one.
    epoch: u64,
    transport: Transport,
    session: Option<Zeroizing<String>>,
}

/// Where the app keeps its own files and how it starts the embedded server.
struct Host {
    data_dir: PathBuf,
    kdf: KdfParams,
    local_addr: SocketAddr,
}

/// The embedded API, once started (it then runs until the app exits).
struct LocalServer {
    app: Router,
    info: ServerInfo,
}

pub struct Backend {
    conn: Mutex<Conn>,
    config: Mutex<Option<ServerConfig>>,
    local: Mutex<Option<LocalServer>>,
    host: Option<Host>,
}

async fn dispatch(
    transport: Transport,
    method: Method,
    uri: &str,
    token: Option<&str>,
    body: Option<Value>,
) -> CommandResult<(StatusCode, Zeroizing<Vec<u8>>)> {
    // The JSON may hold a password or a secret value: wipe our copy once sent.
    let body = body.map(|v| Zeroizing::new(v.to_string()));
    match transport {
        Transport::Unconfigured => Err(CommandError::new(
            "not_configured",
            "no server configured: choose local or remote first",
        )),
        Transport::Remote(remote) => remote.send(method, uri, token, body).await,
        Transport::InProcess(app) => {
            let mut req = Request::builder().method(method).uri(uri);
            if let Some(t) = token {
                req = req.header(header::AUTHORIZATION, format!("Bearer {t}"));
            }
            let body = match body {
                Some(b) => {
                    req = req.header(header::CONTENT_TYPE, "application/json");
                    Body::from(b.as_bytes().to_vec())
                }
                None => Body::empty(),
            };
            let mut req = req.body(body).map_err(CommandError::internal)?;
            // In-process calls have no socket; give extractors such as a per-IP rate limiter
            // the loopback address they would see over the local HTTPS server.
            req.extensions_mut()
                .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 0))));
            let res = app.oneshot(req).await.map_err(CommandError::internal)?;
            let status = res.status();
            let bytes = res
                .into_body()
                .collect()
                .await
                .map_err(CommandError::internal)?
                .to_bytes()
                .to_vec();
            Ok((status, Zeroizing::new(bytes)))
        }
    }
}

fn api_error(status: StatusCode, bytes: &[u8]) -> CommandError {
    let message = serde_json::from_slice::<Value>(bytes)
        .ok()
        .and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_owned))
        .unwrap_or_else(|| status.to_string());
    CommandError::new(code_for(status), message)
}

impl Backend {
    fn with(transport: Transport, config: Option<ServerConfig>, host: Option<Host>) -> Self {
        Self {
            conn: Mutex::new(Conn {
                epoch: 0,
                transport,
                session: None,
            }),
            config: Mutex::new(config),
            local: Mutex::new(None),
            host,
        }
    }

    /// In-process over `app`, with no config file: for tests and embedding.
    pub fn new(app: Router) -> Self {
        Self::with(Transport::InProcess(app), Some(ServerConfig::Local), None)
    }

    /// Reads `server.json` in `data_dir`: local starts the embedded server on `local_addr`,
    /// remote does not, and no config starts nothing until [`Backend::connect`].
    pub async fn open(
        data_dir: &Path,
        kdf: KdfParams,
        local_addr: SocketAddr,
    ) -> Result<Self, Box<dyn std::error::Error + Send + Sync>> {
        let host = Host {
            data_dir: data_dir.to_owned(),
            kdf,
            local_addr,
        };
        let config = server::load_config(data_dir);
        let backend = match &config {
            None => Self::with(Transport::Unconfigured, None, Some(host)),
            Some(ServerConfig::Local) => {
                let local = start_embedded(data_dir, kdf, local_addr).await?;
                let backend =
                    Self::with(Transport::InProcess(local.app.clone()), config, Some(host));
                *backend.local.lock().await = Some(local);
                backend
            }
            Some(ServerConfig::Remote { url, fingerprint }) => {
                match Remote::new(url, fingerprint.as_deref()) {
                    Ok(r) => Self::with(Transport::Remote(r), config, Some(host)),
                    Err(e) => {
                        eprintln!("darkey: ignoring the saved remote server: {e}");
                        Self::with(Transport::Unconfigured, None, Some(host))
                    }
                }
            }
        };
        Ok(backend)
    }

    pub async fn config(&self) -> Option<ServerConfig> {
        self.config.lock().await.clone()
    }

    fn host(&self) -> CommandResult<&Host> {
        self.host
            .as_ref()
            .ok_or_else(|| CommandError::internal("this backend has no data directory"))
    }

    /// Starts the embedded server if it is not running yet, and returns its router.
    async fn ensure_local(&self) -> CommandResult<Router> {
        let host = self.host()?;
        let mut local = self.local.lock().await;
        if local.is_none() {
            let started = start_embedded(&host.data_dir, host.kdf, host.local_addr)
                .await
                .map_err(CommandError::internal)?;
            if let Some(e) = &started.info.error {
                eprintln!(
                    "darkey: local HTTPS server not started on {}: {e}",
                    started.info.address
                );
            }
            *local = Some(started);
        }
        Ok(local.as_ref().map(|l| l.app.clone()).expect("just set"))
    }

    fn switch(conn: &mut Conn, transport: Transport) {
        conn.epoch += 1;
        conn.transport = transport;
        conn.session = None;
    }

    /// Checks that the server answers (for remote: over TLS 1.3, pinned if a fingerprint is
    /// given), then saves the choice and switches to it. On error nothing changes.
    pub async fn connect(&self, config: ServerConfig) -> CommandResult<VaultStatus> {
        let config = config.normalized()?;
        let transport = match &config {
            ServerConfig::Local => Transport::InProcess(self.ensure_local().await?),
            ServerConfig::Remote { url, fingerprint } => {
                Transport::Remote(Remote::new(url, fingerprint.as_deref())?)
            }
        };
        let (status, body) =
            dispatch(transport.clone(), Method::GET, "/v1/vault", None, None).await?;
        if !status.is_success() {
            return Err(api_error(status, &body));
        }
        let api: VaultStatus = serde_json::from_slice(&body).map_err(|_| {
            CommandError::new("not_darkey", "GET /v1/vault did not return a vault status")
        })?;
        // Held across the write so concurrent connects save and switch in the same order.
        let mut current = self.config.lock().await;
        server::save_config(&self.host()?.data_dir, &config).map_err(CommandError::internal)?;
        Self::switch(&mut *self.conn.lock().await, transport);
        *current = Some(config);
        Ok(VaultStatus {
            unlocked: false,
            ..api
        })
    }

    /// Forgets the server choice. The embedded server, if started, keeps serving the CLI.
    pub async fn reset(&self) -> CommandResult<()> {
        server::delete_config(&self.host()?.data_dir).map_err(CommandError::internal)?;
        let mut current = self.config.lock().await;
        Self::switch(&mut *self.conn.lock().await, Transport::Unconfigured);
        *current = None;
        Ok(())
    }

    pub async fn server_info(&self) -> ServerInfo {
        let config = self.config.lock().await.clone();
        let mut info = match self.local.lock().await.as_ref() {
            Some(l) => l.info.clone(),
            None => ServerInfo {
                address: self
                    .host
                    .as_ref()
                    .map_or(LOCAL_ADDR, |h| h.local_addr)
                    .to_string(),
                fingerprint: String::new(),
                listening: false,
                error: None,
                data_dir: self
                    .host
                    .as_ref()
                    .map(|h| h.data_dir.clone())
                    .unwrap_or_default(),
                mode: None,
                url: None,
            },
        };
        match config {
            Some(ServerConfig::Local) => info.mode = Some(ServerMode::Local),
            Some(ServerConfig::Remote { url, fingerprint }) => {
                info.mode = Some(ServerMode::Remote);
                info.url = Some(url);
                info.fingerprint = fingerprint.unwrap_or_default();
            }
            None => {}
        }
        info
    }

    /// Returns the epoch the request was sent under, for [`Backend::set_session`].
    async fn request(
        &self,
        method: Method,
        uri: &str,
        owner: bool,
        body: Option<Value>,
    ) -> CommandResult<(u64, Zeroizing<Vec<u8>>)> {
        let (epoch, transport, token) = {
            let conn = self.conn.lock().await;
            let token = if owner && !matches!(conn.transport, Transport::Unconfigured) {
                Some(
                    conn.session
                        .clone()
                        .ok_or_else(|| CommandError::new("unauthorized", "no owner session"))?,
                )
            } else {
                None
            };
            (conn.epoch, conn.transport.clone(), token)
        };
        let (status, bytes) = dispatch(
            transport,
            method,
            uri,
            token.as_ref().map(|t| t.as_str()),
            body,
        )
        .await?;
        if status.is_success() {
            return Ok((epoch, bytes));
        }
        if owner && matches!(status, StatusCode::UNAUTHORIZED | StatusCode::LOCKED) {
            // Expired session, or the vault was locked from elsewhere (e.g. the CLI).
            let mut conn = self.conn.lock().await;
            if conn.epoch == epoch {
                conn.session = None;
            }
        }
        Err(api_error(status, &bytes))
    }

    async fn send(
        &self,
        method: Method,
        uri: &str,
        owner: bool,
        body: Option<Value>,
    ) -> CommandResult<Zeroizing<Vec<u8>>> {
        self.request(method, uri, owner, body)
            .await
            .map(|(_, bytes)| bytes)
    }

    async fn set_session(&self, epoch: u64, token: String) {
        let token = Zeroizing::new(token);
        let mut conn = self.conn.lock().await;
        if conn.epoch == epoch {
            conn.session = Some(token);
        }
    }

    async fn drop_session(&self) {
        self.conn.lock().await.session = None;
    }

    async fn json<T: DeserializeOwned>(
        &self,
        method: Method,
        uri: &str,
        owner: bool,
        body: Option<Value>,
    ) -> CommandResult<T> {
        let bytes = self.send(method, uri, owner, body).await?;
        serde_json::from_slice(&bytes).map_err(CommandError::internal)
    }

    pub async fn status(&self) -> CommandResult<VaultStatus> {
        let api: VaultStatus = self.json(Method::GET, "/v1/vault", false, None).await?;
        let has_session = self.conn.lock().await.session.is_some();
        Ok(VaultStatus {
            unlocked: api.unlocked && has_session,
            ..api
        })
    }

    pub async fn init(
        &self,
        username: &str,
        password: Zeroizing<String>,
    ) -> CommandResult<InitResult> {
        let username = normalize_username(username)?;
        let body = json!({ "username": username, "password": password.as_str() });
        let (epoch, bytes) = self
            .request(Method::POST, "/v1/vault/init", false, Some(body))
            .await?;
        let res: InitResponse = serde_json::from_slice(&bytes).map_err(CommandError::internal)?;
        self.set_session(epoch, res.token).await;
        Ok(InitResult {
            recovery_phrase: res.recovery_phrase,
        })
    }

    pub async fn unlock(
        &self,
        method: UnlockMethod,
        secret: Zeroizing<String>,
    ) -> CommandResult<()> {
        let body = match method {
            UnlockMethod::Password => json!({ "password": secret.as_str() }),
            UnlockMethod::RecoveryPhrase => json!({ "recovery_phrase": secret.as_str() }),
        };
        let (epoch, bytes) = self
            .request(Method::POST, "/v1/vault/unlock", false, Some(body))
            .await?;
        let res: TokenResponse = serde_json::from_slice(&bytes).map_err(CommandError::internal)?;
        self.set_session(epoch, res.token).await;
        Ok(())
    }

    pub async fn lock(&self) -> CommandResult<()> {
        let res = self.send(Method::POST, "/v1/vault/lock", true, None).await;
        self.drop_session().await;
        match res {
            // Already locked or session gone: the outcome the user asked for.
            Err(e) if e.code == "unauthorized" || e.code == "locked" => Ok(()),
            other => other.map(|_| ()),
        }
    }

    pub async fn change_password(&self, new_password: Zeroizing<String>) -> CommandResult<()> {
        let body = json!({ "new_password": new_password.as_str() });
        self.send(Method::PUT, "/v1/vault/password", true, Some(body))
            .await
            .map(|_| ())
    }

    pub async fn projects(&self) -> CommandResult<Vec<Project>> {
        self.json(Method::GET, "/v1/projects", true, None).await
    }

    pub async fn create_project(&self, name: &str) -> CommandResult<Project> {
        self.json(
            Method::POST,
            "/v1/projects",
            true,
            Some(json!({ "name": name })),
        )
        .await
    }

    pub async fn delete_project(&self, id: &str) -> CommandResult<()> {
        let uri = format!("/v1/projects/{}", seg(id));
        self.send(Method::DELETE, &uri, true, None)
            .await
            .map(|_| ())
    }

    pub async fn rotate_project(&self, id: &str) -> CommandResult<()> {
        let uri = format!("/v1/projects/{}/rotate", seg(id));
        self.send(Method::POST, &uri, true, None).await.map(|_| ())
    }

    pub async fn secrets(&self, project_id: &str) -> CommandResult<Vec<SecretMeta>> {
        let uri = format!("/v1/projects/{}/secrets", seg(project_id));
        self.json(Method::GET, &uri, true, None).await
    }

    pub async fn put_secret(
        &self,
        project_id: &str,
        name: &str,
        value: Zeroizing<String>,
    ) -> CommandResult<()> {
        let uri = format!("/v1/projects/{}/secrets/{}", seg(project_id), seg(name));
        let body = json!({ "value": value.as_str() });
        self.send(Method::PUT, &uri, true, Some(body))
            .await
            .map(|_| ())
    }

    /// Uploads a file read here, by path: its bytes never go through the webview.
    pub async fn put_secret_file(
        &self,
        project_id: &str,
        name: &str,
        path: &Path,
    ) -> CommandResult<()> {
        use base64::Engine;
        let (filename, bytes) = files::read(path)?;
        let content_b64 =
            Zeroizing::new(base64::engine::general_purpose::STANDARD.encode(bytes.as_slice()));
        let uri = format!("/v1/projects/{}/secrets/{}", seg(project_id), seg(name));
        let body =
            json!({ "kind": "file", "filename": filename, "content_b64": content_b64.as_str() });
        self.send(Method::PUT, &uri, true, Some(body))
            .await
            .map(|_| ())
    }

    async fn reveal(&self, project_id: &str, name: &str) -> CommandResult<Revealed> {
        use base64::Engine;
        let uri = format!("/v1/projects/{}/secrets/{}", seg(project_id), seg(name));
        let res: SecretValue = self.json(Method::GET, &uri, true, None).await?;
        let value = res.value.map(Zeroizing::new);
        let content_b64 = res.content_b64.map(Zeroizing::new);
        match (res.kind, value, res.filename, content_b64) {
            (SecretKind::Text, Some(value), _, _) => Ok(Revealed::Text(value)),
            (SecretKind::File, _, Some(filename), Some(b64)) => {
                let bytes = base64::engine::general_purpose::STANDARD
                    .decode(b64.as_bytes())
                    .map_err(CommandError::internal)?;
                Ok(Revealed::File {
                    filename,
                    bytes: Zeroizing::new(bytes),
                })
            }
            _ => Err(CommandError::internal("unexpected secret shape")),
        }
    }

    /// Text secrets only: a file is exported to disk, never shown or copied as text.
    pub async fn reveal_secret(
        &self,
        project_id: &str,
        name: &str,
    ) -> CommandResult<Zeroizing<String>> {
        match self.reveal(project_id, name).await? {
            Revealed::Text(value) => Ok(value),
            Revealed::File { .. } => Err(CommandError::new(
                "is_file",
                "this secret is a file: export it instead",
            )),
        }
    }

    /// File secrets only: the original file name and the decoded bytes.
    pub async fn reveal_file(
        &self,
        project_id: &str,
        name: &str,
    ) -> CommandResult<(String, Zeroizing<Vec<u8>>)> {
        match self.reveal(project_id, name).await? {
            Revealed::File { filename, bytes } => Ok((filename, bytes)),
            Revealed::Text(_) => Err(CommandError::new("not_file", "this secret is not a file")),
        }
    }

    pub async fn delete_secret(&self, project_id: &str, name: &str) -> CommandResult<()> {
        let uri = format!("/v1/projects/{}/secrets/{}", seg(project_id), seg(name));
        self.send(Method::DELETE, &uri, true, None)
            .await
            .map(|_| ())
    }

    pub async fn agents(&self) -> CommandResult<Vec<AgentInfo>> {
        self.json(Method::GET, "/v1/agents", true, None).await
    }

    pub async fn create_agent(
        &self,
        name: &str,
        projects: &[String],
        ttl_secs: Option<i64>,
        permissions: &[String],
    ) -> CommandResult<CreatedAgent> {
        let body = json!({ "name": name, "projects": projects, "ttl_secs": ttl_secs, "permissions": permissions });
        self.json(Method::POST, "/v1/agents", true, Some(body))
            .await
    }

    pub async fn revoke_agent(&self, id: &str) -> CommandResult<()> {
        let uri = format!("/v1/agents/{}", seg(id));
        self.send(Method::DELETE, &uri, true, None)
            .await
            .map(|_| ())
    }

    /// Oldest first.
    pub async fn access_requests_pending(&self) -> CommandResult<Vec<AccessRequest>> {
        self.json(
            Method::GET,
            "/v1/access-requests?status=pending",
            true,
            None,
        )
        .await
    }

    /// `ttl_secs`: the duration the owner chose (1 h to 90 days); `None` grants the agent's
    /// suggestion.
    pub async fn approve_access_request(
        &self,
        id: &str,
        ttl_secs: Option<i64>,
    ) -> CommandResult<ApprovedAccess> {
        let uri = format!("/v1/access-requests/{}/approve", seg(id));
        let body = ttl_secs.map(|t| json!({ "ttl_secs": t }));
        let bytes = self.send(Method::POST, &uri, true, body).await?;
        // Older servers answer with an empty body.
        if bytes.iter().all(u8::is_ascii_whitespace) {
            return Ok(ApprovedAccess::default());
        }
        serde_json::from_slice(&bytes).map_err(CommandError::internal)
    }

    pub async fn deny_access_request(&self, id: &str) -> CommandResult<()> {
        let uri = format!("/v1/access-requests/{}/deny", seg(id));
        self.send(Method::POST, &uri, true, None).await.map(|_| ())
    }

    pub async fn has_session(&self) -> bool {
        self.conn.lock().await.session.is_some()
    }

    /// Calls the API with another bearer token, standing for an agent or the CLI.
    #[cfg(test)]
    pub(crate) async fn raw(
        &self,
        method: Method,
        uri: &str,
        token: &str,
        body: Option<Value>,
    ) -> (StatusCode, Value) {
        let transport = self.conn.lock().await.transport.clone();
        let (status, bytes) = dispatch(transport, method, uri, Some(token), body)
            .await
            .unwrap();
        (
            status,
            serde_json::from_slice(&bytes).unwrap_or(Value::Null),
        )
    }

    pub async fn audit(
        &self,
        limit: Option<i64>,
        before_id: Option<i64>,
    ) -> CommandResult<Vec<AuditEntry>> {
        let mut uri = format!("/v1/audit?limit={}", limit.unwrap_or(100));
        if let Some(b) = before_id {
            uri.push_str(&format!("&before_id={b}"));
        }
        self.json(Method::GET, &uri, true, None).await
    }
}

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum ServerMode {
    Local,
    Remote,
}

#[derive(Debug, Clone, Serialize)]
pub struct ServerInfo {
    /// Of the embedded server (`127.0.0.1:7700`), in every mode.
    pub address: String,
    /// Local mode: SHA-256 of the embedded server's certificate, to pin with
    /// `darkey login --fingerprint`. Remote mode: the configured pin, or empty.
    pub fingerprint: String,
    /// The embedded server is serving the CLI.
    pub listening: bool,
    /// Why the HTTPS server could not start (port taken, ...). The UI still works in-process.
    pub error: Option<String>,
    pub data_dir: PathBuf,
    /// `None` until a server is chosen.
    pub mode: Option<ServerMode>,
    /// Remote mode only.
    pub url: Option<String>,
}

/// Opens (or creates) the local vault in `data_dir`, serves it over HTTPS on `addr` and
/// returns a backend bound to it in-process, without reading or writing `server.json`.
/// Must run inside a Tokio runtime.
pub async fn start_local(
    data_dir: &Path,
    kdf: KdfParams,
    addr: SocketAddr,
) -> Result<(Backend, ServerInfo), Box<dyn std::error::Error + Send + Sync>> {
    let local = start_embedded(data_dir, kdf, addr).await?;
    let backend = Backend::with(
        Transport::InProcess(local.app.clone()),
        Some(ServerConfig::Local),
        Some(Host {
            data_dir: data_dir.to_owned(),
            kdf,
            local_addr: addr,
        }),
    );
    *backend.local.lock().await = Some(local);
    let info = backend.server_info().await;
    Ok((backend, info))
}

async fn start_embedded(
    data_dir: &Path,
    kdf: KdfParams,
    addr: SocketAddr,
) -> Result<LocalServer, Box<dyn std::error::Error + Send + Sync>> {
    std::fs::create_dir_all(data_dir)?;
    let tls = tls::load_or_generate(&data_dir.join("cert.pem"), &data_dir.join("key.pem"), true)?;
    let db = open_db(&data_dir.join("darkey.db")).await?;
    let app = router(AppState::new(db, kdf));

    let (address, listening, error) = match bind(addr) {
        Ok(listener) => {
            let local = listener.local_addr()?;
            let server =
                axum_server::from_tcp_rustls(listener, RustlsConfig::from_config(tls.config))?;
            let service = app
                .clone()
                .into_make_service_with_connect_info::<SocketAddr>();
            tokio::spawn(async move {
                if let Err(e) = server.serve(service).await {
                    eprintln!("darkey: local HTTPS server stopped: {e}");
                }
            });
            (local.to_string(), true, None)
        }
        Err(e) => (addr.to_string(), false, Some(e.to_string())),
    };

    Ok(LocalServer {
        app,
        info: ServerInfo {
            address,
            fingerprint: tls.fingerprint,
            listening,
            error,
            data_dir: data_dir.to_owned(),
            mode: None,
            url: None,
        },
    })
}

fn bind(addr: SocketAddr) -> std::io::Result<TcpListener> {
    let listener = TcpListener::bind(addr)?;
    listener.set_nonblocking(true)?;
    Ok(listener)
}

#[cfg(test)]
mod tests {
    use super::*;

    const PW: &str = "correct horse battery";

    async fn backend() -> (Backend, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let db = open_db(&dir.path().join("t.db")).await.unwrap();
        let app = router(AppState::new(db, KdfParams::INSECURE_FOR_TESTS));
        (Backend::new(app), dir)
    }

    fn z(s: &str) -> Zeroizing<String> {
        Zeroizing::new(s.to_owned())
    }

    #[test]
    fn path_segments_are_escaped() {
        assert_eq!(seg("OPENAI_API_KEY"), "OPENAI_API_KEY");
        assert_eq!(seg("../x?y=1"), "..%2Fx%3Fy%3D1");
        assert_eq!(seg("a b"), "a%20b");
    }

    #[tokio::test]
    async fn full_owner_flow() {
        let (b, _dir) = backend().await;
        assert_eq!(
            b.status().await.unwrap(),
            VaultStatus {
                initialized: false,
                unlocked: false,
                username: None
            }
        );
        assert_eq!(b.projects().await.unwrap_err().code, "unauthorized");

        let init = b.init("Ada", z(PW)).await.unwrap();
        assert_eq!(init.recovery_phrase.split(' ').count(), 13);
        assert!(b.status().await.unwrap().unlocked);
        assert_eq!(b.init("Ada", z(PW)).await.unwrap_err().code, "conflict");

        let p = b.create_project("billing").await.unwrap();
        assert_eq!(
            b.create_project("billing").await.unwrap_err().code,
            "conflict"
        );
        b.put_secret(&p.id, "OPENAI_API_KEY", z("sk-test-1"))
            .await
            .unwrap();
        b.put_secret(&p.id, "STRIPE_KEY", z("sk-test-2"))
            .await
            .unwrap();
        assert_eq!(
            b.put_secret(&p.id, "bad name", z("x"))
                .await
                .unwrap_err()
                .code,
            "bad_request"
        );
        let names: Vec<_> = b
            .secrets(&p.id)
            .await
            .unwrap()
            .into_iter()
            .map(|s| s.name)
            .collect();
        assert_eq!(names, ["OPENAI_API_KEY", "STRIPE_KEY"]);
        assert_eq!(
            b.reveal_secret(&p.id, "OPENAI_API_KEY")
                .await
                .unwrap()
                .as_str(),
            "sk-test-1"
        );

        b.rotate_project(&p.id).await.unwrap();
        assert!(b.projects().await.unwrap()[0].rotated_at.is_some());
        assert_eq!(
            b.reveal_secret(&p.id, "STRIPE_KEY").await.unwrap().as_str(),
            "sk-test-2"
        );

        b.delete_secret(&p.id, "STRIPE_KEY").await.unwrap();
        assert_eq!(
            b.delete_secret(&p.id, "STRIPE_KEY").await.unwrap_err().code,
            "not_found"
        );

        let agent = b
            .create_agent("ci", std::slice::from_ref(&p.id), Some(3600), &[])
            .await
            .unwrap();
        assert!(agent.token.starts_with("dk_agent_"));
        assert!(agent.expires_at.is_some());
        assert_eq!(
            b.create_agent("", &[], None, &[]).await.unwrap_err().code,
            "bad_request"
        );
        // No project: the agent asks for access through requests.
        let bare = b
            .create_agent("bare", &[], None, &["keys.list".to_owned()])
            .await
            .unwrap();
        let agents = b.agents().await.unwrap();
        assert_eq!(agents.len(), 2);
        let ci = agents.iter().find(|a| a.id == agent.id).unwrap();
        assert_eq!(ci.projects, std::slice::from_ref(&p.id));
        let bare = agents.iter().find(|a| a.id == bare.id).unwrap();
        assert!(bare.projects.is_empty());
        b.revoke_agent(&agent.id).await.unwrap();
        assert!(b.agents().await.unwrap()[0].revoked_at.is_some());

        let audit = b.audit(Some(500), None).await.unwrap();
        assert!(audit.iter().any(|e| e.action == "secret.reveal"));
        assert!(audit.iter().any(|e| e.action == "agent.revoke"));
        let older = b.audit(Some(2), Some(audit[0].id)).await.unwrap();
        assert_eq!(older.len(), 2);
        assert!(older[0].id < audit[0].id);

        b.delete_project(&p.id).await.unwrap();
        assert!(b.projects().await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn lock_and_unlock() {
        let (b, _dir) = backend().await;
        let phrase = b.init("Ada", z(PW)).await.unwrap().recovery_phrase;
        b.create_project("p").await.unwrap();

        b.lock().await.unwrap();
        assert_eq!(
            b.status().await.unwrap(),
            VaultStatus {
                initialized: true,
                unlocked: false,
                username: Some("Ada".into())
            }
        );
        assert_eq!(b.projects().await.unwrap_err().code, "unauthorized");
        // Locking twice is not an error.
        b.lock().await.unwrap();

        assert_eq!(
            b.unlock(UnlockMethod::Password, z("wrong password!"))
                .await
                .unwrap_err()
                .code,
            "unauthorized"
        );
        b.unlock(UnlockMethod::Password, z(PW)).await.unwrap();
        assert_eq!(b.projects().await.unwrap().len(), 1);

        b.lock().await.unwrap();
        let messy = format!("  {}  ", phrase.to_uppercase().replace(' ', "   "));
        b.unlock(UnlockMethod::RecoveryPhrase, z(&messy))
            .await
            .unwrap();
        assert!(b.status().await.unwrap().unlocked);

        b.change_password(z("another long password")).await.unwrap();
        b.lock().await.unwrap();
        assert!(b.unlock(UnlockMethod::Password, z(PW)).await.is_err());
        b.unlock(UnlockMethod::Password, z("another long password"))
            .await
            .unwrap();
    }

    #[tokio::test]
    async fn short_password_is_rejected() {
        let (b, _dir) = backend().await;
        assert_eq!(
            b.init("Ada", z("short")).await.unwrap_err().code,
            "bad_request"
        );
        assert!(!b.status().await.unwrap().initialized);
    }

    #[tokio::test]
    async fn file_secrets_round_trip() {
        let (b, dir) = backend().await;
        b.init("Ada", z(PW)).await.unwrap();
        let p = b.create_project("ios").await.unwrap();
        let key = dir.path().join("AuthKey_ABC123.p8");
        let pem = b"-----BEGIN PRIVATE KEY-----\nMIGT\0\xff\n-----END PRIVATE KEY-----\n";
        std::fs::write(&key, pem).unwrap();

        b.put_secret_file(&p.id, "APPLE_AUTH_KEY", &key)
            .await
            .unwrap();
        b.put_secret(&p.id, "TEAM_ID", z("ABCDE12345"))
            .await
            .unwrap();
        let list = b.secrets(&p.id).await.unwrap();
        assert_eq!(list[0].name, "APPLE_AUTH_KEY");
        assert_eq!(list[0].kind, SecretKind::File);
        assert_eq!(list[0].filename.as_deref(), Some("AuthKey_ABC123.p8"));
        assert_eq!(list[0].size, Some(pem.len() as i64));
        assert_eq!(list[1].kind, SecretKind::Text);
        assert_eq!(list[1].filename, None);

        let (filename, bytes) = b.reveal_file(&p.id, "APPLE_AUTH_KEY").await.unwrap();
        assert_eq!(filename, "AuthKey_ABC123.p8");
        assert_eq!(bytes.as_slice(), pem);
        assert_eq!(
            b.reveal_secret(&p.id, "APPLE_AUTH_KEY")
                .await
                .unwrap_err()
                .code,
            "is_file"
        );
        assert_eq!(
            b.reveal_file(&p.id, "TEAM_ID").await.unwrap_err().code,
            "not_file"
        );

        // Replacing with a new file, then with text, changes the kind.
        let p12 = dir.path().join("cert.p12");
        std::fs::write(&p12, [0u8, 1, 2]).unwrap();
        b.put_secret_file(&p.id, "APPLE_AUTH_KEY", &p12)
            .await
            .unwrap();
        let (filename, bytes) = b.reveal_file(&p.id, "APPLE_AUTH_KEY").await.unwrap();
        assert_eq!(
            (filename.as_str(), bytes.as_slice()),
            ("cert.p12", &[0u8, 1, 2][..])
        );

        let big = dir.path().join("big.bin");
        std::fs::write(&big, vec![1u8; files::MAX_FILE_SIZE as usize + 1]).unwrap();
        assert_eq!(
            b.put_secret_file(&p.id, "BIG", &big)
                .await
                .unwrap_err()
                .code,
            "file_too_large"
        );
        assert_eq!(
            b.put_secret_file(&p.id, "GONE", &dir.path().join("nope"))
                .await
                .unwrap_err()
                .code,
            "file_unreadable"
        );
        assert_eq!(b.secrets(&p.id).await.unwrap().len(), 2);
    }

    #[tokio::test]
    async fn access_requests_are_approved_or_denied() {
        let (b, _dir) = backend().await;
        b.init("Ada", z(PW)).await.unwrap();
        let home = b.create_project("home").await.unwrap();
        let ios = b.create_project("ios").await.unwrap();
        let web = b.create_project("web").await.unwrap();
        for (p, name) in [(&ios, "APPLE_KEY"), (&ios, "APPLE_CERT"), (&web, "DEPLOY")] {
            b.put_secret(&p.id, name, z("v-1234567890")).await.unwrap();
        }
        let agent = b
            .create_agent("claude", std::slice::from_ref(&home.id), None, &[])
            .await
            .unwrap();
        let ask = |project: String, secret: &'static str| {
            let b = &b;
            let token = agent.token.clone();
            async move {
                b.raw(
                    Method::POST,
                    "/v1/agent/access-requests",
                    &token,
                    Some(json!({ "project": project, "secret": secret, "reason": "Publier\nla build", "ttl_secs": 3600 })),
                )
                .await
            }
        };
        let (status, first) = ask("ios".into(), "APPLE_KEY").await;
        assert_eq!(status, StatusCode::ACCEPTED, "{first}");
        let (_, second) = ask(web.id.clone(), "DEPLOY").await;

        let mut pending = b.access_requests_pending().await.unwrap();
        assert_eq!(pending.len(), 2);
        // Same second: the API's tie-break is the random id.
        if pending[0].id != first["id"].as_str().unwrap() {
            pending.reverse();
        }
        assert_eq!(pending[1].id, second["id"].as_str().unwrap());
        assert_eq!(pending[0].agent_name, "claude");
        assert_eq!(pending[0].project_name, "ios");
        assert_eq!(pending[0].secret_name.as_deref(), Some("APPLE_KEY"));
        assert_eq!(pending[0].reason, "Publier\nla build");
        assert_eq!(pending[0].ttl_secs, 3600);
        assert_eq!(pending[0].status, "pending");

        let approved = b
            .approve_access_request(&pending[0].id, None)
            .await
            .unwrap();
        assert_eq!(
            approved.granted_ttl_secs,
            Some(3600),
            "the agent's suggestion"
        );
        b.deny_access_request(&pending[1].id).await.unwrap();
        assert!(b.access_requests_pending().await.unwrap().is_empty());
        assert_eq!(
            b.approve_access_request(&pending[1].id, None)
                .await
                .unwrap_err()
                .code,
            "conflict"
        );
        assert_eq!(
            b.deny_access_request("nope").await.unwrap_err().code,
            "not_found"
        );

        // The approval opened APPLE_KEY alone, not the ios project.
        let agents = b.agents().await.unwrap();
        assert_eq!(
            agents[0].grants,
            vec![Grant {
                project_id: home.id.clone(),
                expires_at: None
            }]
        );
        assert_eq!(agents[0].projects, vec![home.id.clone()]);
        let [g] = agents[0].secret_grants.as_slice() else {
            panic!("{:?}", agents[0].secret_grants);
        };
        assert_eq!(
            (g.project_id.as_str(), g.secret_name.as_str()),
            (ios.id.as_str(), "APPLE_KEY")
        );
        assert!(g.expires_at > darkey_api::util::now());
        let (status, resolved) = b
            .raw(
                Method::POST,
                "/v1/agent/resolve",
                &agent.token,
                Some(json!({ "project": ios.id })),
            )
            .await;
        assert_eq!(status, StatusCode::OK);
        assert!(resolved["secrets"]["APPLE_KEY"].is_string());
        assert!(resolved["secrets"].get("APPLE_CERT").is_none());

        let uri = format!(
            "/v1/agent/access-requests/{}",
            second["id"].as_str().unwrap()
        );
        let (_, seen) = b.raw(Method::GET, &uri, &agent.token, None).await;
        assert_eq!(seen["status"], "denied");

        let actions: Vec<_> = b
            .audit(Some(50), None)
            .await
            .unwrap()
            .into_iter()
            .map(|e| e.action)
            .collect();
        for a in ["access.request", "access.approve", "access.deny"] {
            assert!(actions.iter().any(|x| x == a), "{a}");
        }

        // A whole-project request: the owner's duration, every secret of the project.
        let (status, c) = b
            .raw(
                Method::POST,
                "/v1/agent/access-requests",
                &agent.token,
                Some(json!({ "project": "web", "reason": "Déployer", "ttl_secs": 600 })),
            )
            .await;
        assert_eq!(status, StatusCode::ACCEPTED, "{c}");
        let pending = b.access_requests_pending().await.unwrap();
        assert_eq!(pending[0].secret_name, None);
        assert_eq!(pending[0].ttl_secs, 600);
        assert_eq!(
            b.approve_access_request(&pending[0].id, Some(60))
                .await
                .unwrap_err()
                .code,
            "bad_request",
            "under 1 h"
        );
        let approved = b
            .approve_access_request(&pending[0].id, Some(8 * 3600))
            .await
            .unwrap();
        assert_eq!(approved.granted_ttl_secs, Some(8 * 3600));
        let until = approved.granted_until.unwrap();
        assert!(until > darkey_api::util::now() + 8 * 3600 - 10);
        let agents = b.agents().await.unwrap();
        assert!(agents[0].grants.contains(&Grant {
            project_id: web.id.clone(),
            expires_at: Some(until),
        }));
        let (_, resolved) = b
            .raw(
                Method::POST,
                "/v1/agent/resolve",
                &agent.token,
                Some(json!({ "project": web.id })),
            )
            .await;
        assert!(resolved["secrets"]["DEPLOY"].is_string());
        let entries = b.audit(Some(50), None).await.unwrap();
        assert!(
            entries
                .iter()
                .any(|e| e.action == "access.approve"
                    && e.detail.as_deref() == Some("ttl_secs=28800"))
        );
    }

    #[tokio::test]
    async fn session_is_dropped_when_vault_is_locked_elsewhere() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_db(&dir.path().join("t.db")).await.unwrap();
        let app = router(AppState::new(db, KdfParams::INSECURE_FOR_TESTS));
        let ui = Backend::new(app.clone());
        let cli = Backend::new(app);
        ui.init("Ada", z(PW)).await.unwrap();
        cli.unlock(UnlockMethod::Password, z(PW)).await.unwrap();
        cli.lock().await.unwrap();

        assert_eq!(ui.projects().await.unwrap_err().code, "unauthorized");
        assert!(!ui.status().await.unwrap().unlocked);
    }

    #[tokio::test]
    async fn local_server_starts_and_reports_port_conflicts() {
        let dir = tempfile::tempdir().unwrap();
        let any = SocketAddr::from(([127, 0, 0, 1], 0));
        let (backend, info) = start_local(dir.path(), KdfParams::INSECURE_FOR_TESTS, any)
            .await
            .unwrap();
        assert!(info.listening, "{:?}", info.error);
        assert_eq!(info.fingerprint.len(), 64);
        assert!(dir.path().join("cert.pem").exists());
        assert!(!backend.status().await.unwrap().initialized);

        let taken: SocketAddr = info.address.parse().unwrap();
        let (_, second) = start_local(dir.path(), KdfParams::INSECURE_FOR_TESTS, taken)
            .await
            .unwrap();
        assert!(!second.listening);
        assert!(second.error.is_some());
        // Same data dir: the certificate is reused, so a pinned fingerprint stays valid.
        assert_eq!(second.fingerprint, info.fingerprint);
    }

    #[tokio::test]
    async fn local_server_answers_over_pinned_tls13() {
        use rustls::pki_types::pem::PemObject;
        use rustls::pki_types::{CertificateDer, ServerName};
        use std::sync::Arc;
        use tokio::io::{AsyncReadExt, AsyncWriteExt};

        let dir = tempfile::tempdir().unwrap();
        let any = SocketAddr::from(([127, 0, 0, 1], 0));
        let (_backend, info) = start_local(dir.path(), KdfParams::INSECURE_FOR_TESTS, any)
            .await
            .unwrap();

        let mut roots = rustls::RootCertStore::empty();
        roots
            .add(CertificateDer::from_pem_file(dir.path().join("cert.pem")).unwrap())
            .unwrap();
        let client = rustls::ClientConfig::builder_with_provider(Arc::new(
            rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_safe_default_protocol_versions()
        .unwrap()
        .with_root_certificates(roots)
        .with_no_client_auth();
        let tcp = tokio::net::TcpStream::connect(&info.address).await.unwrap();
        let mut tls = tokio_rustls::TlsConnector::from(Arc::new(client))
            .connect(ServerName::try_from("localhost").unwrap(), tcp)
            .await
            .unwrap();
        assert_eq!(
            tls.get_ref().1.protocol_version(),
            Some(rustls::ProtocolVersion::TLSv1_3)
        );
        tls.write_all(b"GET /v1/vault HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n")
            .await
            .unwrap();
        let mut res = String::new();
        let _ = tls.read_to_string(&mut res).await;
        assert!(res.starts_with("HTTP/1.1 200"), "{res}");
        assert!(res.contains(r#""initialized":false"#), "{res}");
    }
}

/// Helpers to stand up a real darkey-api over TLS, as on a VPS. Shared with the IPC tests.
#[cfg(test)]
pub(crate) mod test_support {
    use super::*;

    pub const ANY: SocketAddr =
        SocketAddr::new(std::net::IpAddr::V4(std::net::Ipv4Addr::LOCALHOST), 0);

    pub struct RemoteApi {
        /// In-process access to the same `AppState`, standing for another client (the CLI).
        pub admin: Backend,
        pub url: String,
        /// Lowercase hex, as darkey-api reports it.
        pub fingerprint: String,
        _dir: tempfile::TempDir,
    }

    pub async fn remote_api() -> RemoteApi {
        let dir = tempfile::tempdir().unwrap();
        let (admin, info) = start_local(dir.path(), KdfParams::INSECURE_FOR_TESTS, ANY)
            .await
            .unwrap();
        assert!(info.listening, "{:?}", info.error);
        RemoteApi {
            admin,
            url: format!("https://{}", info.address),
            fingerprint: info.fingerprint,
            _dir: dir,
        }
    }

    /// A backend as the app opens it: reads `server.json` in its own data dir.
    pub async fn app_backend() -> (Backend, tempfile::TempDir) {
        let dir = tempfile::tempdir().unwrap();
        let b = Backend::open(dir.path(), KdfParams::INSECURE_FOR_TESTS, ANY)
            .await
            .unwrap();
        (b, dir)
    }

    pub fn colons(hex: &str) -> String {
        crate::tls::format_fingerprint(&crate::tls::parse_fingerprint(hex).unwrap())
    }
}

#[cfg(test)]
mod remote_tests {
    use std::sync::Arc;

    use super::test_support::*;
    use super::*;
    use crate::server::probe;

    const PW: &str = "correct horse battery";

    fn z(s: &str) -> Zeroizing<String> {
        Zeroizing::new(s.to_owned())
    }

    fn remote(url: &str, fingerprint: Option<&str>) -> ServerConfig {
        ServerConfig::Remote {
            url: url.to_owned(),
            fingerprint: fingerprint.map(str::to_owned),
        }
    }

    async fn serve_tls(config: rustls::ServerConfig, app: Router) -> String {
        let listener = bind(ANY).unwrap();
        let addr = listener.local_addr().unwrap();
        let server =
            axum_server::from_tcp_rustls(listener, RustlsConfig::from_config(Arc::new(config)))
                .unwrap();
        tokio::spawn(server.serve(app.into_make_service()));
        format!("https://{addr}")
    }

    fn server_config(
        dir: &Path,
        versions: &[&'static rustls::SupportedProtocolVersion],
    ) -> rustls::ServerConfig {
        use rustls::pki_types::pem::PemObject;
        use rustls::pki_types::{CertificateDer, PrivateKeyDer};
        let (cert, key) = (dir.join("cert.pem"), dir.join("key.pem"));
        tls::load_or_generate(&cert, &key, true).unwrap();
        let certs = CertificateDer::pem_file_iter(&cert)
            .unwrap()
            .collect::<Result<Vec<_>, _>>()
            .unwrap();
        let key = PrivateKeyDer::from_pem_file(&key).unwrap();
        rustls::ServerConfig::builder_with_provider(Arc::new(
            rustls::crypto::aws_lc_rs::default_provider(),
        ))
        .with_protocol_versions(versions)
        .unwrap()
        .with_no_client_auth()
        .with_single_cert(certs, key)
        .unwrap()
    }

    #[tokio::test]
    async fn probe_reports_fingerprint_and_status() {
        let api = remote_api().await;
        let p = probe(&api.url).await.unwrap();
        assert_eq!(p.fingerprint, colons(&api.fingerprint));
        assert_eq!(p.fingerprint.len(), 95);
        assert!(!p.trusted_by_system, "self-signed");
        assert_eq!(
            p.status,
            VaultStatus {
                initialized: false,
                unlocked: false,
                username: None
            }
        );

        api.admin.init("Ada", z(PW)).await.unwrap();
        let p = probe(&format!("{}/", api.url)).await.unwrap();
        assert!(p.status.initialized);
        assert_eq!(p.status.username.as_deref(), Some("Ada"));
    }

    #[tokio::test]
    async fn probe_errors_are_coded() {
        for bad in [
            "http://127.0.0.1:7700",
            "127.0.0.1:7700",
            "https://x.example/api",
        ] {
            assert_eq!(probe(bad).await.unwrap_err().code, "invalid_url", "{bad}");
        }

        let closed = bind(ANY).unwrap().local_addr().unwrap();
        let err = probe(&format!("https://{closed}")).await.unwrap_err();
        assert_eq!(err.code, "unreachable", "{err}");

        let dir = tempfile::tempdir().unwrap();
        let tls12 = serve_tls(
            server_config(dir.path(), &[&rustls::version::TLS12]),
            Router::new(),
        )
        .await;
        let err = probe(&tls12).await.unwrap_err();
        assert_eq!(err.code, "tls", "{err}");

        let dir = tempfile::tempdir().unwrap();
        let other = serve_tls(
            server_config(dir.path(), &[&rustls::version::TLS13]),
            Router::new().route("/v1/vault", axum::routing::get(|| async { "hello" })),
        )
        .await;
        let err = probe(&other).await.unwrap_err();
        assert_eq!(err.code, "not_darkey", "{err}");
    }

    #[tokio::test]
    async fn remote_mode_with_pin() {
        let api = remote_api().await;
        let (ui, dir) = app_backend().await;
        assert_eq!(ui.config().await, None);
        assert_eq!(ui.status().await.unwrap_err().code, "not_configured");
        assert!(!ui.server_info().await.listening, "nothing started yet");

        let fp = probe(&api.url).await.unwrap().fingerprint;
        let status = ui.connect(remote(&api.url, Some(&fp))).await.unwrap();
        assert!(!status.initialized);
        assert_eq!(
            ui.config().await,
            Some(remote(&api.url, Some(&fp))),
            "normalized pin"
        );
        assert!(dir.path().join("server.json").exists());

        ui.init("  Ada Lovelace ", z(PW)).await.unwrap();
        assert_eq!(
            ui.status().await.unwrap(),
            VaultStatus {
                initialized: true,
                unlocked: true,
                username: Some("Ada Lovelace".into())
            }
        );
        let p = ui.create_project("billing").await.unwrap();
        ui.put_secret(&p.id, "OPENAI_API_KEY", z("sk-remote"))
            .await
            .unwrap();
        assert_eq!(
            ui.reveal_secret(&p.id, "OPENAI_API_KEY")
                .await
                .unwrap()
                .as_str(),
            "sk-remote"
        );
        // Same vault, seen from the server's side.
        assert_eq!(
            api.admin.status().await.unwrap().username.as_deref(),
            Some("Ada Lovelace")
        );

        let info = ui.server_info().await;
        assert_eq!(info.mode, Some(ServerMode::Remote));
        assert_eq!(info.url.as_deref(), Some(api.url.as_str()));
        assert_eq!(info.fingerprint, fp);
        assert!(
            !info.listening,
            "remote mode does not start the embedded server"
        );

        ui.lock().await.unwrap();
        assert!(!ui.status().await.unwrap().unlocked);
        ui.unlock(UnlockMethod::Password, z(PW)).await.unwrap();
        assert_eq!(ui.projects().await.unwrap().len(), 1);

        // Reopening the app reconnects to the same server, without a session.
        drop(ui);
        let ui = Backend::open(dir.path(), KdfParams::INSECURE_FOR_TESTS, ANY)
            .await
            .unwrap();
        assert_eq!(ui.config().await, Some(remote(&api.url, Some(&fp))));
        let st = ui.status().await.unwrap();
        assert!(st.initialized && !st.unlocked);
        assert!(!ui.server_info().await.listening);
    }

    #[tokio::test]
    async fn wrong_pin_or_untrusted_certificate_is_rejected() {
        let api = remote_api().await;
        let (ui, dir) = app_backend().await;

        let err = ui
            .connect(remote(&api.url, Some(&"00".repeat(32))))
            .await
            .unwrap_err();
        assert_eq!(err.code, "fingerprint_mismatch", "{err}");
        // Without a pin the self-signed certificate fails CA validation.
        let err = ui.connect(remote(&api.url, None)).await.unwrap_err();
        assert_eq!(err.code, "tls", "{err}");
        let err = ui
            .connect(remote(&api.url, Some("not hex")))
            .await
            .unwrap_err();
        assert_eq!(err.code, "invalid_fingerprint");

        assert_eq!(ui.config().await, None, "nothing saved on failure");
        assert!(!dir.path().join("server.json").exists());
        assert_eq!(ui.status().await.unwrap_err().code, "not_configured");
    }

    #[tokio::test]
    async fn remote_session_is_dropped_when_locked_elsewhere() {
        let api = remote_api().await;
        let (ui, _dir) = app_backend().await;
        ui.connect(remote(&api.url, Some(&api.fingerprint)))
            .await
            .unwrap();
        ui.init("Ada", z(PW)).await.unwrap();
        api.admin
            .unlock(UnlockMethod::Password, z(PW))
            .await
            .unwrap();
        api.admin.lock().await.unwrap();

        assert_eq!(ui.projects().await.unwrap_err().code, "unauthorized");
        assert!(!ui.status().await.unwrap().unlocked);
        assert_eq!(
            ui.projects().await.unwrap_err().message,
            "no owner session",
            "the token was dropped, not just refused"
        );
    }

    #[tokio::test]
    async fn local_mode_is_saved_and_reset() {
        let api = remote_api().await;
        let (ui, dir) = app_backend().await;
        let st = ui.connect(ServerConfig::Local).await.unwrap();
        assert!(!st.initialized);
        let saved: Value =
            serde_json::from_slice(&std::fs::read(dir.path().join("server.json")).unwrap())
                .unwrap();
        assert_eq!(saved, json!({ "mode": "local" }));
        let info = ui.server_info().await;
        assert_eq!(info.mode, Some(ServerMode::Local));
        assert!(info.listening, "{:?}", info.error);
        assert_eq!(info.fingerprint.len(), 64);
        assert_eq!(info.url, None);

        ui.init("Ada", z(PW)).await.unwrap();
        assert!(ui.status().await.unwrap().unlocked);

        // Switching servers drops the session.
        ui.connect(remote(&api.url, Some(&api.fingerprint)))
            .await
            .unwrap();
        assert!(!ui.status().await.unwrap().initialized);
        ui.connect(ServerConfig::Local).await.unwrap();
        assert_eq!(
            ui.status().await.unwrap(),
            VaultStatus {
                initialized: true,
                unlocked: false,
                username: Some("Ada".into())
            },
            "same embedded vault, no session"
        );
        assert_eq!(ui.server_info().await.fingerprint, info.fingerprint);

        ui.reset().await.unwrap();
        assert_eq!(ui.config().await, None);
        assert!(!dir.path().join("server.json").exists());
        assert_eq!(ui.status().await.unwrap_err().code, "not_configured");
        let after = ui.server_info().await;
        assert_eq!(after.mode, None);
        assert!(after.listening, "the embedded server keeps serving the CLI");

        // Reopening with local saved starts the embedded server again.
        ui.connect(ServerConfig::Local).await.unwrap();
        drop(ui);
        let ui = Backend::open(dir.path(), KdfParams::INSECURE_FOR_TESTS, ANY)
            .await
            .unwrap();
        assert_eq!(ui.config().await, Some(ServerConfig::Local));
        assert!(ui.server_info().await.listening);
        assert!(ui.status().await.unwrap().initialized);
    }

    #[tokio::test]
    async fn username_is_validated_before_sending() {
        let (b, _dir) = app_backend().await;
        b.connect(ServerConfig::Local).await.unwrap();
        for bad in ["", "   ", "a\u{7}b", &"x".repeat(65)] {
            assert_eq!(b.init(bad, z(PW)).await.unwrap_err().code, "bad_request");
        }
        assert!(!b.status().await.unwrap().initialized);
    }
}
