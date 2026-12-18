//! Plain-Rust layer between the Tauri commands and the embedded Darkey API.
//!
//! The webview never talks HTTP: every UI request is dispatched in-process to the axum router
//! with `tower::ServiceExt::oneshot`, and the owner session token is kept here, on the Rust side.
//! The same router (same `AppState`) is also served over HTTPS on 127.0.0.1 for the CLI.

use std::net::{SocketAddr, TcpListener};
use std::path::{Path, PathBuf};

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

    fn internal(e: impl std::fmt::Display) -> Self {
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
        _ => "internal",
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct VaultStatus {
    pub initialized: bool,
    /// True only when this app holds a valid owner session, not merely when the vault is open.
    pub unlocked: bool,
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

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SecretMeta {
    pub name: String,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct AgentInfo {
    pub id: String,
    pub name: String,
    pub projects: Vec<String>,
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

#[derive(Deserialize)]
struct SecretValue {
    value: String,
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

pub struct Backend {
    app: Router,
    session: Mutex<Option<Zeroizing<String>>>,
}

impl Backend {
    pub fn new(app: Router) -> Self {
        Self {
            app,
            session: Mutex::new(None),
        }
    }

    async fn send(
        &self,
        method: Method,
        uri: &str,
        owner: bool,
        body: Option<Value>,
    ) -> CommandResult<Vec<u8>> {
        let mut req = Request::builder().method(method).uri(uri);
        if owner {
            let session = self.session.lock().await;
            let token = session
                .as_ref()
                .ok_or_else(|| CommandError::new("unauthorized", "no owner session"))?;
            req = req.header(header::AUTHORIZATION, format!("Bearer {}", token.as_str()));
        }
        let body = match body {
            Some(v) => {
                req = req.header(header::CONTENT_TYPE, "application/json");
                // The JSON may hold a password or a secret value: wipe our copy once sent.
                Body::from(Zeroizing::new(v.to_string()).as_bytes().to_vec())
            }
            None => Body::empty(),
        };
        let mut req = req.body(body).map_err(CommandError::internal)?;
        // In-process calls have no socket; give extractors such as a per-IP rate limiter
        // the loopback address they would see over the local HTTPS server.
        req.extensions_mut()
            .insert(ConnectInfo(SocketAddr::from(([127, 0, 0, 1], 0))));

        let res = self
            .app
            .clone()
            .oneshot(req)
            .await
            .map_err(CommandError::internal)?;
        let status = res.status();
        let bytes = res
            .into_body()
            .collect()
            .await
            .map_err(CommandError::internal)?
            .to_bytes()
            .to_vec();
        if status.is_success() {
            return Ok(bytes);
        }
        if owner && matches!(status, StatusCode::UNAUTHORIZED | StatusCode::LOCKED) {
            // Expired session, or the vault was locked from elsewhere (e.g. the CLI).
            *self.session.lock().await = None;
        }
        let message = serde_json::from_slice::<Value>(&bytes)
            .ok()
            .and_then(|v| v.get("error").and_then(Value::as_str).map(str::to_owned))
            .unwrap_or_else(|| status.to_string());
        Err(CommandError::new(code_for(status), message))
    }

    async fn json<T: DeserializeOwned>(
        &self,
        method: Method,
        uri: &str,
        owner: bool,
        body: Option<Value>,
    ) -> CommandResult<T> {
        let bytes = Zeroizing::new(self.send(method, uri, owner, body).await?);
        serde_json::from_slice(&bytes).map_err(CommandError::internal)
    }

    pub async fn status(&self) -> CommandResult<VaultStatus> {
        let api: VaultStatus = self.json(Method::GET, "/v1/vault", false, None).await?;
        let has_session = self.session.lock().await.is_some();
        Ok(VaultStatus {
            initialized: api.initialized,
            unlocked: api.unlocked && has_session,
        })
    }

    pub async fn init(&self, password: Zeroizing<String>) -> CommandResult<InitResult> {
        let body = json!({ "password": password.as_str() });
        let res: InitResponse = self
            .json(Method::POST, "/v1/vault/init", false, Some(body))
            .await?;
        *self.session.lock().await = Some(Zeroizing::new(res.token));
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
        let res: TokenResponse = self
            .json(Method::POST, "/v1/vault/unlock", false, Some(body))
            .await?;
        *self.session.lock().await = Some(Zeroizing::new(res.token));
        Ok(())
    }

    pub async fn lock(&self) -> CommandResult<()> {
        let res = self.send(Method::POST, "/v1/vault/lock", true, None).await;
        *self.session.lock().await = None;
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

    pub async fn reveal_secret(
        &self,
        project_id: &str,
        name: &str,
    ) -> CommandResult<Zeroizing<String>> {
        let uri = format!("/v1/projects/{}/secrets/{}", seg(project_id), seg(name));
        let res: SecretValue = self.json(Method::GET, &uri, true, None).await?;
        Ok(Zeroizing::new(res.value))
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
    ) -> CommandResult<CreatedAgent> {
        let body = json!({ "name": name, "projects": projects, "ttl_secs": ttl_secs });
        self.json(Method::POST, "/v1/agents", true, Some(body))
            .await
    }

    pub async fn revoke_agent(&self, id: &str) -> CommandResult<()> {
        let uri = format!("/v1/agents/{}", seg(id));
        self.send(Method::DELETE, &uri, true, None)
            .await
            .map(|_| ())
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

#[derive(Debug, Clone, Serialize)]
pub struct ServerInfo {
    pub address: String,
    /// SHA-256 of the local certificate, to pin with `darkey login --fingerprint`.
    pub fingerprint: String,
    pub listening: bool,
    /// Why the HTTPS server could not start (port taken, ...). The UI still works in-process.
    pub error: Option<String>,
    pub data_dir: PathBuf,
}

/// Opens (or creates) the local vault in `data_dir` and serves it over HTTPS on `addr`.
/// Must run inside a Tokio runtime.
pub async fn start_local(
    data_dir: &Path,
    kdf: KdfParams,
    addr: SocketAddr,
) -> Result<(Backend, ServerInfo), Box<dyn std::error::Error + Send + Sync>> {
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

    Ok((
        Backend::new(app),
        ServerInfo {
            address,
            fingerprint: tls.fingerprint,
            listening,
            error,
            data_dir: data_dir.to_owned(),
        },
    ))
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
                unlocked: false
            }
        );
        assert_eq!(b.projects().await.unwrap_err().code, "unauthorized");

        let init = b.init(z(PW)).await.unwrap();
        assert_eq!(init.recovery_phrase.split(' ').count(), 13);
        assert!(b.status().await.unwrap().unlocked);
        assert_eq!(b.init(z(PW)).await.unwrap_err().code, "conflict");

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
            .create_agent("ci", std::slice::from_ref(&p.id), Some(3600))
            .await
            .unwrap();
        assert!(agent.token.starts_with("dk_agent_"));
        assert!(agent.expires_at.is_some());
        assert_eq!(
            b.create_agent("x", &[], None).await.unwrap_err().code,
            "bad_request"
        );
        let agents = b.agents().await.unwrap();
        assert_eq!(agents.len(), 1);
        assert_eq!(agents[0].projects, std::slice::from_ref(&p.id));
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
        let phrase = b.init(z(PW)).await.unwrap().recovery_phrase;
        b.create_project("p").await.unwrap();

        b.lock().await.unwrap();
        assert_eq!(
            b.status().await.unwrap(),
            VaultStatus {
                initialized: true,
                unlocked: false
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
        assert_eq!(b.init(z("short")).await.unwrap_err().code, "bad_request");
        assert!(!b.status().await.unwrap().initialized);
    }

    #[tokio::test]
    async fn session_is_dropped_when_vault_is_locked_elsewhere() {
        let dir = tempfile::tempdir().unwrap();
        let db = open_db(&dir.path().join("t.db")).await.unwrap();
        let app = router(AppState::new(db, KdfParams::INSECURE_FOR_TESTS));
        let ui = Backend::new(app.clone());
        let cli = Backend::new(app);
        ui.init(z(PW)).await.unwrap();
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
