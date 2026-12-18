//! Finds the voice engine binary, downloading it the first time a voice plugin needs it.
//!
//! The engine is published as a signed archive per platform in the alethe-voice-engine releases.
//! The archive is checked against the app's own update key before anything is unpacked, then
//! kept in `<app data>/voice-engine/<version>/`. Older versions are removed after an install.

use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine as _;
use futures_util::StreamExt;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

/// The engine release this build of the app speaks to.
pub const ENGINE_VERSION: &str = "0.1.0";

const RELEASES: &str = "https://github.com/Kc1t/alethe-voice-engine/releases/download";

/// The minisign key the app's own updates are signed with (`plugins.updater.pubkey` in
/// tauri.conf.json); the engine archives are signed with the same key.
const PUBLIC_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDdERjQwQTVDMDJFMDY3QzQKUldURVorQUNYQXIwZlpTZjNhc1dNamhiSERnalducjJCdDdiR0NFYy8ydnJqcU52VG05cFNqcHUK";

/// Development override: a path to an engine binary to run instead of the installed one.
const ENV_OVERRIDE: &str = "ALETHE_VOICE_ENGINE";

const MAX_ARCHIVE_BYTES: u64 = 128 * 1024 * 1024;
const MAX_SIGNATURE_BYTES: usize = 4 * 1024;
const MAX_ENTRIES: usize = 64;
const MAX_UNPACKED_BYTES: u64 = 256 * 1024 * 1024;

pub const INSTALL_EVENT: &str = "voice-engine://install";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "phase")]
pub enum InstallProgress {
    Downloading { received: u64, total: Option<u64> },
    Ready,
    Failed { error: String },
}

/// The archive for this platform, or `None` where no engine is published.
pub fn asset_name(os: &str, arch: &str) -> Option<String> {
    let (target, ext) = match (os, arch) {
        ("windows", "x86_64") => ("x86_64-pc-windows-msvc", "zip"),
        ("linux", "x86_64") => ("x86_64-unknown-linux-gnu", "tar.gz"),
        _ => return None,
    };
    Some(format!(
        "alethe-voice-engine-v{ENGINE_VERSION}-{target}.{ext}"
    ))
}

pub fn binary_name() -> &'static str {
    if cfg!(windows) {
        "alethe-voice-engine.exe"
    } else {
        "alethe-voice-engine"
    }
}

fn engines_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::system::paths::app_data_dir(app)?.join("voice-engine"))
}

/// The installed engine for this app version, if it is there.
pub fn installed(app: &AppHandle) -> Option<PathBuf> {
    let binary = engines_dir(app)
        .ok()?
        .join(ENGINE_VERSION)
        .join(binary_name());
    binary.is_file().then_some(binary)
}

/// An engine to run without installing: the environment override, or in a debug build one
/// built next to the app.
fn local_override() -> Option<PathBuf> {
    if let Some(path) = std::env::var_os(ENV_OVERRIDE) {
        let path = PathBuf::from(path);
        return path.is_file().then_some(path);
    }
    if cfg!(debug_assertions) {
        let sibling = std::env::current_exe().ok()?.with_file_name(binary_name());
        return sibling.is_file().then_some(sibling);
    }
    None
}

/// The engine binary, installing it first when it is missing.
pub async fn ensure(app: &AppHandle) -> Result<PathBuf, String> {
    if let Some(path) = local_override().or_else(|| installed(app)) {
        return Ok(path);
    }
    let result = install(app).await;
    let progress = match &result {
        Ok(_) => InstallProgress::Ready,
        Err(error) => InstallProgress::Failed {
            error: error.clone(),
        },
    };
    let _ = app.emit(INSTALL_EVENT, progress);
    result
}

fn client() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(15 * 60))
        .user_agent(concat!("Alethe/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| error.to_string())
}

async fn install(app: &AppHandle) -> Result<PathBuf, String> {
    let asset = asset_name(std::env::consts::OS, std::env::consts::ARCH)
        .ok_or("voice_engine_unsupported_platform")?;
    let url = format!("{RELEASES}/v{ENGINE_VERSION}/{asset}");
    let client = client()?;
    let signature = fetch_signature(&client, &format!("{url}.sig")).await?;
    let archive = fetch_archive(app, &client, &url).await?;
    verify(&archive, &signature)?;

    let root = engines_dir(app)?;
    let staging = root.join(format!(".{ENGINE_VERSION}-partial"));
    let target = root.join(ENGINE_VERSION);
    let is_zip = asset.ends_with(".zip");
    let (unpack_into, final_dir) = (staging.clone(), target.clone());
    crate::agents::provider_common::run_blocking("voice_engine_install", move || {
        let _ = std::fs::remove_dir_all(&unpack_into);
        let unpacked = if is_zip {
            crate::plugins::package::extract_zip_bounded(
                &archive,
                &unpack_into,
                MAX_ENTRIES,
                MAX_UNPACKED_BYTES,
            )
        } else {
            crate::agents::ai_memory::extract_tar_gz_bounded(
                &archive,
                &unpack_into,
                MAX_ENTRIES,
                MAX_UNPACKED_BYTES,
            )
        };
        if let Err(error) = unpacked {
            let _ = std::fs::remove_dir_all(&unpack_into);
            return Err(error);
        }
        let binary = unpack_into.join(binary_name());
        if !binary.is_file() {
            let _ = std::fs::remove_dir_all(&unpack_into);
            return Err("voice_engine_binary_missing".to_string());
        }
        make_executable(&binary)?;
        let _ = std::fs::remove_dir_all(&final_dir);
        std::fs::rename(&unpack_into, &final_dir)
            .map_err(|error| format!("voice_engine_install: {error}"))?;
        remove_other_versions(final_dir.parent().unwrap_or(&final_dir), ENGINE_VERSION);
        Ok(())
    })
    .await?;
    Ok(target.join(binary_name()))
}

async fn fetch_signature(client: &reqwest::Client, url: &str) -> Result<String, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("voice_engine_download: {error}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "voice_engine_download: http_{}",
            response.status().as_u16()
        ));
    }
    let body = response
        .bytes()
        .await
        .map_err(|error| format!("voice_engine_download: {error}"))?;
    if body.len() > MAX_SIGNATURE_BYTES {
        return Err("voice_engine_bad_signature".to_string());
    }
    String::from_utf8(body.to_vec()).map_err(|_| "voice_engine_bad_signature".to_string())
}

async fn fetch_archive(
    app: &AppHandle,
    client: &reqwest::Client,
    url: &str,
) -> Result<Vec<u8>, String> {
    let response = client
        .get(url)
        .send()
        .await
        .map_err(|error| format!("voice_engine_download: {error}"))?;
    if !response.status().is_success() {
        return Err(format!(
            "voice_engine_download: http_{}",
            response.status().as_u16()
        ));
    }
    let total = response.content_length();
    if total.is_some_and(|total| total > MAX_ARCHIVE_BYTES) {
        return Err("voice_engine_too_large".to_string());
    }
    let mut body = Vec::with_capacity(total.unwrap_or(0) as usize);
    let mut stream = response.bytes_stream();
    let mut last_report = 0u64;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|error| format!("voice_engine_download: {error}"))?;
        body.extend_from_slice(&chunk);
        let received = body.len() as u64;
        if received > MAX_ARCHIVE_BYTES {
            return Err("voice_engine_too_large".to_string());
        }
        if received - last_report >= 256 * 1024 || Some(received) == total {
            last_report = received;
            let _ = app.emit(
                INSTALL_EVENT,
                InstallProgress::Downloading { received, total },
            );
        }
    }
    Ok(body)
}

/// Checks `data` against a `.sig` file as `tauri signer sign` writes it: the minisign signature,
/// base64-encoded.
fn verify(data: &[u8], signature: &str) -> Result<(), String> {
    verify_with(PUBLIC_KEY, data, signature)
}

fn verify_with(public_key: &str, data: &[u8], signature: &str) -> Result<(), String> {
    let decode = |text: &str| {
        base64::engine::general_purpose::STANDARD
            .decode(text.trim())
            .ok()
            .and_then(|bytes| String::from_utf8(bytes).ok())
    };
    let key = decode(public_key)
        .and_then(|text| minisign_verify::PublicKey::decode(&text).ok())
        .ok_or("voice_engine_bad_key")?;
    let signature = decode(signature)
        .and_then(|text| minisign_verify::Signature::decode(&text).ok())
        .ok_or("voice_engine_bad_signature")?;
    key.verify(data, &signature, true)
        .map_err(|_| "voice_engine_bad_signature".to_string())
}

fn make_executable(binary: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mut perms = std::fs::metadata(binary)
            .map_err(|e| format!("stat_failed:{e}"))?
            .permissions();
        perms.set_mode(perms.mode() | 0o755);
        std::fs::set_permissions(binary, perms).map_err(|e| format!("chmod_failed:{e}"))?;
    }
    #[cfg(not(unix))]
    let _ = binary;
    Ok(())
}

/// Removes engines left by earlier app versions. Best effort: one still running on Windows stays.
fn remove_other_versions(root: &Path, keep: &str) {
    let Ok(entries) = std::fs::read_dir(root) else {
        return;
    };
    for entry in entries.flatten() {
        if entry.file_name() != keep && entry.path().is_dir() {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_key_is_the_update_key() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).unwrap();
        assert_eq!(
            config["plugins"]["updater"]["pubkey"].as_str(),
            Some(PUBLIC_KEY)
        );
    }

    #[test]
    fn only_published_platforms_have_an_asset() {
        assert_eq!(
            asset_name("linux", "x86_64").unwrap(),
            format!("alethe-voice-engine-v{ENGINE_VERSION}-x86_64-unknown-linux-gnu.tar.gz")
        );
        assert!(asset_name("windows", "x86_64").unwrap().ends_with(".zip"));
        assert!(asset_name("macos", "aarch64").is_none());
        assert!(asset_name("linux", "aarch64").is_none());
    }

    // A minisign public key made for this test only, and its prehashed signature of b"engine" in
    // the base64 form `tauri signer sign` writes.
    const TEST_KEY: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXkgQzkzRkM1RkM1QkQ5REE1RgpSV1RKUDhYOFc5bmFYNFpGcXgvbTRHa0w4bFpVa1F4bXA3QjFBWlY2NFlrVTh6OGlXQ0VIM0c1awo=";
    const TEST_SIG: &str = "dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIG1pbmlzaWduIHNlY3JldCBrZXkKUlVUSlA4WDhXOW5hWCtVRmNaOXRXcFRhTWJ0dW4zdkdUcTJzd2VtZ3VXMUR4YmxSbXZ5enRXaWtkODBjMG5ITTl5VUtYUW9URmh0VE1RUTFDdnZyMzBPZjJTbGtpdkRWQ0EwPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzAwMDAwMDAwCWZpbGU6ZW5naW5lCmR4a0tENThhZ1FDMGNWK2NPajNDT2xjR0pQSE1xWXFLNUdzczdiWGRvWjFjRmg4V0t1eCtURHQ3SDhNdEtHNW5KUUVPdnQvMnNSUG5DTi9wQk41OUFBPT0K";

    #[test]
    fn archives_must_carry_a_valid_signature() {
        assert!(verify_with(TEST_KEY, b"engine", TEST_SIG).is_ok());
        assert_eq!(
            verify_with(TEST_KEY, b"engine!", TEST_SIG).unwrap_err(),
            "voice_engine_bad_signature"
        );
        assert_eq!(
            verify_with(TEST_KEY, b"engine", "not base64").unwrap_err(),
            "voice_engine_bad_signature"
        );
        assert_eq!(
            verify(b"engine", TEST_SIG).unwrap_err(),
            "voice_engine_bad_signature",
            "a signature from another key is refused"
        );
    }

    #[test]
    fn other_versions_are_removed() {
        let root =
            std::env::temp_dir().join(format!("alethe-voice-engines-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        for version in ["0.0.9", ENGINE_VERSION] {
            std::fs::create_dir_all(root.join(version)).unwrap();
        }
        remove_other_versions(&root, ENGINE_VERSION);
        assert!(root.join(ENGINE_VERSION).is_dir());
        assert!(!root.join("0.0.9").exists());
        let _ = std::fs::remove_dir_all(&root);
    }
}
