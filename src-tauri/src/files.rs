//! File secrets on the Rust side: the webview only ever handles a path the user picked or dropped,
//! never the file's bytes, which are read, uploaded, decoded and written here.

use std::collections::HashSet;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::Serialize;
use zeroize::Zeroizing;

use crate::backend::{CommandError, CommandResult};

/// Same limit as darkey-api: 1 MiB, decoded.
pub const MAX_FILE_SIZE: u64 = 1024 * 1024;

/// Paths the user chose in the native picker or dropped on the window. Only these can be
/// uploaded, so a script injected in the webview could not read an arbitrary file into the vault.
#[derive(Default)]
pub struct ChosenFiles(Mutex<HashSet<PathBuf>>);

impl ChosenFiles {
    pub fn allow(&self, paths: impl IntoIterator<Item = PathBuf>) {
        self.0.lock().expect("poisoned").extend(paths);
    }

    pub fn check(&self, path: &str) -> CommandResult<PathBuf> {
        let path = PathBuf::from(path);
        if self.0.lock().expect("poisoned").contains(&path) {
            Ok(path)
        } else {
            Err(CommandError::new(
                "forbidden",
                "pick the file or drop it on the window first",
            ))
        }
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
pub struct PickedFile {
    pub path: String,
    pub filename: String,
    pub size: u64,
}

fn unreadable(e: impl std::fmt::Display) -> CommandError {
    CommandError::new("file_unreadable", e.to_string())
}

fn too_large(size: u64) -> CommandError {
    CommandError::new(
        "file_too_large",
        format!("the file is {size} bytes, the limit is {MAX_FILE_SIZE}"),
    )
}

fn filename(path: &Path) -> CommandResult<String> {
    path.file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .ok_or_else(|| unreadable("not a file"))
}

/// Name and size, for the UI to show before uploading.
pub fn inspect(path: &Path) -> CommandResult<PickedFile> {
    let meta = std::fs::metadata(path).map_err(unreadable)?;
    if !meta.is_file() {
        return Err(unreadable("not a file"));
    }
    if meta.len() > MAX_FILE_SIZE {
        return Err(too_large(meta.len()));
    }
    Ok(PickedFile {
        path: path.to_string_lossy().into_owned(),
        filename: filename(path)?,
        size: meta.len(),
    })
}

/// Reads at most the limit plus one byte, so a file that grew since `inspect` is still refused
/// without being read whole.
pub fn read(path: &Path) -> CommandResult<(String, Zeroizing<Vec<u8>>)> {
    let name = filename(path)?;
    let file = std::fs::File::open(path).map_err(unreadable)?;
    if !file.metadata().map_err(unreadable)?.is_file() {
        return Err(unreadable("not a file"));
    }
    let mut bytes = Zeroizing::new(Vec::new());
    file.take(MAX_FILE_SIZE + 1)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    if bytes.len() as u64 > MAX_FILE_SIZE {
        return Err(too_large(bytes.len() as u64));
    }
    Ok((name, bytes))
}

/// Writes `bytes` readable by the current user only (0600 on Unix), replacing any existing file.
pub fn write_private(path: &Path, bytes: &[u8]) -> CommandResult<()> {
    use std::io::Write;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(path).map_err(unreadable)?;
    // `mode` only applies to new files: tighten one that already existed.
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        file.set_permissions(std::fs::Permissions::from_mode(0o600))
            .map_err(unreadable)?;
    }
    file.write_all(bytes).map_err(unreadable)?;
    file.sync_all().map_err(unreadable)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn inspect_and_read_enforce_the_limit() {
        let dir = tempfile::tempdir().unwrap();
        let ok = dir.path().join("AuthKey_ABC.p8");
        std::fs::write(&ok, b"-----BEGIN PRIVATE KEY-----").unwrap();
        let picked = inspect(&ok).unwrap();
        assert_eq!(picked.filename, "AuthKey_ABC.p8");
        assert_eq!(picked.size, 27);
        assert_eq!(
            read(&ok).unwrap().1.as_slice(),
            b"-----BEGIN PRIVATE KEY-----"
        );

        let exact = dir.path().join("exact.bin");
        std::fs::write(&exact, vec![7u8; MAX_FILE_SIZE as usize]).unwrap();
        assert_eq!(read(&exact).unwrap().1.len() as u64, MAX_FILE_SIZE);

        let big = dir.path().join("big.p12");
        std::fs::write(&big, vec![0u8; MAX_FILE_SIZE as usize + 1]).unwrap();
        assert_eq!(inspect(&big).unwrap_err().code, "file_too_large");
        assert_eq!(read(&big).unwrap_err().code, "file_too_large");

        assert_eq!(inspect(dir.path()).unwrap_err().code, "file_unreadable");
        assert_eq!(read(dir.path()).unwrap_err().code, "file_unreadable");
        let missing = dir.path().join("missing.pem");
        assert_eq!(read(&missing).unwrap_err().code, "file_unreadable");
    }

    #[cfg(unix)]
    #[test]
    fn exports_are_private() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("key.p8");
        std::fs::write(&out, b"old, world readable").unwrap();
        std::fs::set_permissions(&out, std::fs::Permissions::from_mode(0o644)).unwrap();
        write_private(&out, b"new").unwrap();
        assert_eq!(std::fs::read(&out).unwrap(), b"new");
        let mode = std::fs::metadata(&out).unwrap().permissions().mode() & 0o777;
        assert_eq!(mode, 0o600);
    }

    #[test]
    fn only_chosen_paths_pass() {
        let chosen = ChosenFiles::default();
        assert_eq!(chosen.check("/etc/passwd").unwrap_err().code, "forbidden");
        chosen.allow([PathBuf::from("/tmp/AuthKey.p8")]);
        assert!(chosen.check("/tmp/AuthKey.p8").is_ok());
    }
}
