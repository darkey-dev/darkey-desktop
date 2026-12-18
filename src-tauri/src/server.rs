//! Which Darkey server the app talks to: the embedded one (local mode) or a remote darkey-api
//! (VPS) over HTTPS. The choice is persisted in `server.json` in the app data dir.

use std::path::{Path, PathBuf};
use std::time::Duration;

use axum::http::{Method, StatusCode};
use reqwest::header::{AUTHORIZATION, CONTENT_TYPE, HeaderValue};
use serde::{Deserialize, Serialize};
use url::Url;
use zeroize::Zeroizing;

use crate::backend::{CommandError, CommandResult, VaultStatus};
use crate::tls::{self, Fingerprint, FingerprintMismatch};

pub const CONFIG_FILE: &str = "server.json";

const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
const REQUEST_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "mode", rename_all = "lowercase")]
pub enum ServerConfig {
    Local,
    Remote {
        url: String,
        /// SHA-256 of the server's leaf certificate, `AB:CD:…`. `None`: validated by the
        /// system's CAs instead.
        #[serde(default)]
        fingerprint: Option<String>,
    },
}

impl ServerConfig {
    /// Checks the URL and fingerprint, and rewrites them in their canonical form.
    pub fn normalized(self) -> CommandResult<Self> {
        match self {
            ServerConfig::Local => Ok(ServerConfig::Local),
            ServerConfig::Remote { url, fingerprint } => {
                let url = parse_url(&url)?;
                let fingerprint = fingerprint
                    .filter(|f| !f.trim().is_empty())
                    .map(|f| parse_pin(&f).map(|fp| tls::format_fingerprint(&fp)))
                    .transpose()?;
                Ok(ServerConfig::Remote {
                    url: origin(&url),
                    fingerprint,
                })
            }
        }
    }
}

fn parse_pin(s: &str) -> CommandResult<Fingerprint> {
    tls::parse_fingerprint(s).ok_or_else(|| {
        CommandError::new(
            "invalid_fingerprint",
            "a certificate fingerprint is 64 hex characters (SHA-256)",
        )
    })
}

/// `https://host[:port]` only: routes are absolute (`/v1/…`), so a path would be ignored.
pub fn parse_url(s: &str) -> CommandResult<Url> {
    let invalid = |m: &str| CommandError::new("invalid_url", m);
    let url = Url::parse(s.trim()).map_err(|e| invalid(&format!("invalid URL: {e}")))?;
    if url.scheme() != "https" {
        return Err(invalid(
            "the server URL must start with https:// (darkey-api only speaks TLS)",
        ));
    }
    if url.host_str().is_none_or(str::is_empty) {
        return Err(invalid("the server URL has no host"));
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(invalid("the server URL must not contain credentials"));
    }
    if url.path() != "/" || url.query().is_some() || url.fragment().is_some() {
        return Err(invalid(
            "the server URL must be just https://host[:port], without a path",
        ));
    }
    Ok(url)
}

fn origin(url: &Url) -> String {
    url.as_str().trim_end_matches('/').to_owned()
}

pub fn config_path(data_dir: &Path) -> PathBuf {
    data_dir.join(CONFIG_FILE)
}

/// `None` when absent. An unreadable or invalid file is reported and treated as absent, so
/// the UI goes back to onboarding instead of failing to start.
pub fn load_config(data_dir: &Path) -> Option<ServerConfig> {
    let path = config_path(data_dir);
    let bytes = match std::fs::read(&path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return None,
        Err(e) => {
            eprintln!("darkey: cannot read {}: {e}", path.display());
            return None;
        }
    };
    match serde_json::from_slice::<ServerConfig>(&bytes).map(ServerConfig::normalized) {
        Ok(Ok(c)) => Some(c),
        Ok(Err(e)) => {
            eprintln!("darkey: ignoring {}: {e}", path.display());
            None
        }
        Err(e) => {
            eprintln!("darkey: ignoring {}: {e}", path.display());
            None
        }
    }
}

/// Written to a temporary file then renamed, so a crash never leaves a half-written config.
pub fn save_config(data_dir: &Path, config: &ServerConfig) -> std::io::Result<()> {
    std::fs::create_dir_all(data_dir)?;
    let path = config_path(data_dir);
    let tmp = data_dir.join(format!("{CONFIG_FILE}.tmp"));
    let _ = std::fs::remove_file(&tmp);
    write_private(&tmp, &serde_json::to_vec_pretty(config)?)?;
    std::fs::rename(&tmp, &path)
}

pub fn delete_config(data_dir: &Path) -> std::io::Result<()> {
    match std::fs::remove_file(config_path(data_dir)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

#[cfg(unix)]
fn write_private(path: &Path, data: &[u8]) -> std::io::Result<()> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let mut f = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .mode(0o600)
        .open(path)?;
    f.write_all(data)?;
    f.sync_all()
}

#[cfg(not(unix))]
fn write_private(path: &Path, data: &[u8]) -> std::io::Result<()> {
    std::fs::write(path, data)
}

fn is_loopback(url: &Url) -> bool {
    match url.host() {
        Some(url::Host::Domain(d)) => d.eq_ignore_ascii_case("localhost"),
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        None => false,
    }
}

fn client(url: &Url, tls: rustls::ClientConfig) -> CommandResult<reqwest::Client> {
    let mut builder = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(REQUEST_TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!("darkey-desktop/", env!("CARGO_PKG_VERSION")))
        .tls_backend_preconfigured(tls);
    if is_loopback(url) {
        builder = builder.no_proxy();
    }
    builder.build().map_err(CommandError::internal)
}

fn tls_config(pin: Option<Fingerprint>) -> CommandResult<rustls::ClientConfig> {
    match pin {
        Some(fp) => tls::pinned_config(fp),
        None => tls::system_config(),
    }
    .map_err(|e| CommandError::new("tls", e.to_string()))
}

/// HTTPS transport to a remote darkey-api.
#[derive(Clone)]
pub struct Remote {
    http: reqwest::Client,
    base: Url,
}

impl Remote {
    pub fn new(url: &str, fingerprint: Option<&str>) -> CommandResult<Self> {
        let base = parse_url(url)?;
        let pin = fingerprint.map(parse_pin).transpose()?;
        Ok(Self {
            http: client(&base, tls_config(pin)?)?,
            base,
        })
    }

    pub async fn send(
        &self,
        method: Method,
        uri: &str,
        token: Option<&str>,
        body: Option<Zeroizing<String>>,
    ) -> CommandResult<(StatusCode, Zeroizing<Vec<u8>>)> {
        let url = self.base.join(uri).map_err(CommandError::internal)?;
        let mut req = self.http.request(method, url);
        if let Some(t) = token {
            let mut v = HeaderValue::from_str(&format!("Bearer {t}"))
                .map_err(|_| CommandError::internal("invalid session token"))?;
            v.set_sensitive(true);
            req = req.header(AUTHORIZATION, v);
        }
        if let Some(b) = body {
            req = req
                .header(CONTENT_TYPE, "application/json")
                .body(b.as_bytes().to_vec());
        }
        let res = req.send().await.map_err(|e| send_error(&e))?;
        let status = res.status();
        let bytes = res.bytes().await.map_err(|e| send_error(&e))?;
        Ok((status, Zeroizing::new(bytes.to_vec())))
    }
}

fn find_rustls_error<'a>(err: &'a (dyn std::error::Error + 'static)) -> Option<&'a rustls::Error> {
    if let Some(r) = err.downcast_ref::<rustls::Error>() {
        return Some(r);
    }
    // `io::Error::source()` skips the error it wraps (itself possibly an `io::Error`), so
    // look inside explicitly.
    if let Some(inner) = err
        .downcast_ref::<std::io::Error>()
        .and_then(|io| io.get_ref())
        && let Some(r) = find_rustls_error(inner)
    {
        return Some(r);
    }
    err.source().and_then(find_rustls_error)
}

fn chain(e: &(dyn std::error::Error + 'static)) -> String {
    let mut msg = e.to_string();
    let mut cur = e.source();
    while let Some(s) = cur {
        let s_msg = s.to_string();
        if !msg.contains(&s_msg) {
            msg.push_str(": ");
            msg.push_str(&s_msg);
        }
        cur = s.source();
    }
    msg
}

/// `fingerprint_mismatch` (pinned certificate changed), `tls` (handshake failed: TLS 1.2-only
/// server, untrusted certificate, ...) or `unreachable` (DNS, refused, timeout, ...).
pub fn send_error(e: &reqwest::Error) -> CommandError {
    if let Some(r) = find_rustls_error(e) {
        if let rustls::Error::InvalidCertificate(rustls::CertificateError::Other(other)) = r
            && let Some(m) = other.0.downcast_ref::<FingerprintMismatch>()
        {
            return CommandError::new("fingerprint_mismatch", m.to_string());
        }
        return CommandError::new("tls", format!("TLS handshake failed: {r}"));
    }
    CommandError::new(
        "unreachable",
        format!("cannot reach the server: {}", chain(e)),
    )
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Probe {
    /// `AB:CD:…`, SHA-256 of the leaf certificate.
    pub fingerprint: String,
    /// The chain validates against the system's CAs for this host name: pinning is optional.
    pub trusted_by_system: bool,
    pub status: VaultStatus,
}

/// For trust on first use: reads the server's certificate, then fetches `GET /v1/vault`
/// pinned to it, so the status shown comes from the server holding that certificate.
pub async fn probe(url: &str) -> CommandResult<Probe> {
    let base = parse_url(url)?;
    let (recording, seen) =
        tls::recording_config().map_err(|e| CommandError::new("tls", e.to_string()))?;
    let first = client(&base, recording)?;
    let health = base.join("/v1/health").map_err(CommandError::internal)?;
    let first_err = first.get(health).send().await.err();
    let observed = *seen.lock().unwrap_or_else(|e| e.into_inner());
    let observed = match (observed, first_err) {
        (Some(o), _) => o,
        (None, Some(e)) => return Err(send_error(&e)),
        (None, None) => return Err(CommandError::internal("no certificate presented")),
    };

    let pinned = Remote {
        http: client(&base, tls_config(Some(observed.fingerprint))?)?,
        base,
    };
    let (status, body) = pinned.send(Method::GET, "/v1/vault", None, None).await?;
    let not_darkey = || {
        CommandError::new(
            "not_darkey",
            format!("the server answered {status} to GET /v1/vault, not a Darkey vault status"),
        )
    };
    if !status.is_success() {
        return Err(not_darkey());
    }
    let status: VaultStatus = serde_json::from_slice(&body).map_err(|_| not_darkey())?;
    Ok(Probe {
        fingerprint: tls::format_fingerprint(&observed.fingerprint),
        trusted_by_system: observed.trusted_by_system,
        status,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn urls_are_checked_and_normalized() {
        for bad in [
            "http://example.com",
            "example.com",
            "",
            "https://",
            "https://user:pw@example.com",
            "https://example.com/darkey",
            "https://example.com/?x=1",
        ] {
            assert_eq!(parse_url(bad).unwrap_err().code, "invalid_url", "{bad}");
        }
        let c = ServerConfig::Remote {
            url: " https://Vault.Example.com:8443/ ".into(),
            fingerprint: Some("ab".repeat(32)),
        }
        .normalized()
        .unwrap();
        assert_eq!(
            c,
            ServerConfig::Remote {
                url: "https://vault.example.com:8443".into(),
                fingerprint: Some(vec!["AB"; 32].join(":")),
            }
        );
        let err = ServerConfig::Remote {
            url: "https://example.com".into(),
            fingerprint: Some("abcd".into()),
        }
        .normalized()
        .unwrap_err();
        assert_eq!(err.code, "invalid_fingerprint");
    }

    #[test]
    fn config_json_shape() {
        assert_eq!(
            serde_json::to_value(ServerConfig::Local).unwrap(),
            serde_json::json!({ "mode": "local" })
        );
        let remote: ServerConfig = serde_json::from_value(serde_json::json!({
            "mode": "remote", "url": "https://x.example", "fingerprint": null
        }))
        .unwrap();
        assert_eq!(
            serde_json::to_value(&remote).unwrap(),
            serde_json::json!({ "mode": "remote", "url": "https://x.example", "fingerprint": null })
        );
    }

    #[test]
    fn config_is_saved_private_and_deleted() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load_config(dir.path()), None);
        let c = ServerConfig::Remote {
            url: "https://x.example".into(),
            fingerprint: None,
        };
        save_config(dir.path(), &c).unwrap();
        save_config(dir.path(), &c).unwrap();
        assert_eq!(load_config(dir.path()), Some(c));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = std::fs::metadata(config_path(dir.path()))
                .unwrap()
                .permissions()
                .mode();
            assert_eq!(mode & 0o777, 0o600);
        }
        delete_config(dir.path()).unwrap();
        delete_config(dir.path()).unwrap();
        assert_eq!(load_config(dir.path()), None);

        std::fs::write(config_path(dir.path()), "{not json").unwrap();
        assert_eq!(
            load_config(dir.path()),
            None,
            "corrupt file means onboarding"
        );
    }
}
