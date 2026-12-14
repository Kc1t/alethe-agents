//! Profile-scoped OAuth tokens: secrets live in the OS credential store, the expiry in a
//! metadata file next to the profile.

use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use super::{active_profile_id, migrate_client_secret_content};
use crate::system::paths::app_data_dir;
use crate::system::secure_store::{OsSecretStore, SecretKind, SecretStore};

fn tokens_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app_data_dir(app)?.join("spotify_tokens.json"))
}

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
struct StoredTokenFile {
    #[serde(default)]
    access_token: String,
    #[serde(default)]
    refresh_token: String,
    #[serde(default)]
    expires_at: u64,
}

#[derive(Serialize, Clone, Debug)]
struct TokenMetadata {
    expires_at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct StoredTokens {
    pub(super) access_token: String,
    pub(super) refresh_token: String,
    pub(super) expires_at: u64,
}

type SecretSnapshot = Vec<(SecretKind, Option<String>)>;

fn write_raw_atomic(path: &Path, raw: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|_| "spotify_metadata_write_failed".to_string())?;
    }
    let temporary = path.with_extension(format!("json.{}.tmp", nanoid::nanoid!(10)));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .open(&temporary)
        .map_err(|_| "spotify_metadata_write_failed".to_string())?;
    if file
        .write_all(raw.as_bytes())
        .and_then(|_| file.sync_all())
        .is_err()
    {
        let _ = fs::remove_file(&temporary);
        return Err("spotify_metadata_write_failed".to_string());
    }
    #[cfg(windows)]
    if path.exists() {
        fs::remove_file(path).map_err(|_| "spotify_metadata_write_failed".to_string())?;
    }
    if fs::rename(&temporary, path).is_err() {
        let _ = fs::remove_file(&temporary);
        return Err("spotify_metadata_write_failed".to_string());
    }
    Ok(())
}

fn write_json_atomic(path: &Path, value: &impl Serialize) -> Result<(), String> {
    let raw = serde_json::to_string_pretty(value)
        .map_err(|_| "spotify_metadata_write_failed".to_string())?;
    write_raw_atomic(path, &raw)
}

fn restore_secrets(
    store: &impl SecretStore,
    profile_id: &str,
    snapshot: &SecretSnapshot,
) -> Result<(), String> {
    for (kind, previous) in snapshot {
        match previous {
            Some(value) => store.set(profile_id, *kind, value),
            None => store.delete(profile_id, *kind),
        }
        .map_err(|error| error.to_string())?;
    }
    Ok(())
}

pub(super) fn replace_secrets(
    store: &impl SecretStore,
    profile_id: &str,
    replacements: &[(SecretKind, &str)],
) -> Result<SecretSnapshot, String> {
    let mut snapshot = Vec::with_capacity(replacements.len());
    for (kind, _) in replacements {
        snapshot.push((
            *kind,
            store
                .get(profile_id, *kind)
                .map_err(|error| error.to_string())?,
        ));
    }

    for (kind, value) in replacements {
        let result = store
            .set(profile_id, *kind, value)
            .map_err(|error| error.to_string())
            .and_then(|()| {
                let verified = store
                    .get(profile_id, *kind)
                    .map_err(|error| error.to_string())?;
                if verified.as_deref() == Some(*value) {
                    Ok(())
                } else {
                    Err("secure_store_verification_failed".to_string())
                }
            });
        if let Err(error) = result {
            if restore_secrets(store, profile_id, &snapshot).is_err() {
                return Err("secure_store_rollback_failed".to_string());
            }
            return Err(error);
        }
    }
    Ok(snapshot)
}

pub(super) fn delete_spotify_secrets(
    store: &impl SecretStore,
    profile_id: &str,
) -> Result<(), String> {
    let kinds = [
        SecretKind::SpotifyClientSecret,
        SecretKind::SpotifyAccessToken,
        SecretKind::SpotifyRefreshToken,
    ];
    let mut snapshot = Vec::with_capacity(kinds.len());
    for kind in kinds {
        snapshot.push((
            kind,
            store
                .get(profile_id, kind)
                .map_err(|error| error.to_string())?,
        ));
    }
    for kind in kinds {
        if let Err(error) = store
            .delete(profile_id, kind)
            .map_err(|error| error.to_string())
        {
            if restore_secrets(store, profile_id, &snapshot).is_err() {
                return Err("secure_store_rollback_failed".to_string());
            }
            return Err(error);
        }
    }
    Ok(())
}

pub(super) fn load_tokens_from(
    path: &Path,
    profile_id: &str,
    store: &impl SecretStore,
) -> Result<Option<StoredTokens>, String> {
    let (stored, had_plaintext_fields) = match fs::read_to_string(path) {
        Ok(raw) => {
            let value: serde_json::Value =
                serde_json::from_str(&raw).map_err(|_| "invalid_spotify_metadata".to_string())?;
            let had_fields =
                value.get("access_token").is_some() || value.get("refresh_token").is_some();
            let stored = serde_json::from_value::<StoredTokenFile>(value)
                .map_err(|_| "invalid_spotify_metadata".to_string())?;
            (stored, had_fields)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            (StoredTokenFile::default(), false)
        }
        Err(_) => return Err("spotify_metadata_read_failed".to_string()),
    };

    let mut access = store
        .get(profile_id, SecretKind::SpotifyAccessToken)
        .map_err(|error| error.to_string())?
        .filter(|secret| !secret.trim().is_empty());
    let mut refresh = store
        .get(profile_id, SecretKind::SpotifyRefreshToken)
        .map_err(|error| error.to_string())?
        .filter(|secret| !secret.trim().is_empty());
    let mut replacements = Vec::new();
    if access.is_none() && !stored.access_token.trim().is_empty() {
        replacements.push((SecretKind::SpotifyAccessToken, stored.access_token.as_str()));
    }
    if refresh.is_none() && !stored.refresh_token.trim().is_empty() {
        replacements.push((
            SecretKind::SpotifyRefreshToken,
            stored.refresh_token.as_str(),
        ));
    }
    if !replacements.is_empty() {
        replace_secrets(store, profile_id, &replacements)?;
        access = store
            .get(profile_id, SecretKind::SpotifyAccessToken)
            .map_err(|error| error.to_string())?
            .filter(|secret| !secret.trim().is_empty());
        refresh = store
            .get(profile_id, SecretKind::SpotifyRefreshToken)
            .map_err(|error| error.to_string())?
            .filter(|secret| !secret.trim().is_empty());
    }
    if had_plaintext_fields {
        write_json_atomic(
            path,
            &TokenMetadata {
                expires_at: stored.expires_at,
            },
        )?;
    }

    match (access, refresh) {
        (None, None) => Ok(None),
        (Some(access_token), Some(refresh_token)) => Ok(Some(StoredTokens {
            access_token,
            refresh_token,
            expires_at: stored.expires_at,
        })),
        _ => Err("spotify_secure_credentials_incomplete".to_string()),
    }
}

pub(crate) fn migrate_profile_plaintext_files(
    profile_dir: &Path,
    profile_id: &str,
    store: &impl SecretStore,
) -> Result<(), String> {
    let projects_path = profile_dir.join("projects.json");
    if projects_path.exists() {
        let content = fs::read_to_string(&projects_path)
            .map_err(|_| "spotify_projects_read_failed".to_string())?;
        let migrated = migrate_client_secret_content(&content, profile_id, store)?;
        if migrated != content {
            write_raw_atomic(&projects_path, &migrated)?;
        }
    }
    let _ = load_tokens_from(&profile_dir.join("spotify_tokens.json"), profile_id, store)?;
    Ok(())
}

pub(super) fn load_tokens(app: &AppHandle) -> Result<Option<StoredTokens>, String> {
    let profile_id = active_profile_id(app)?;
    load_tokens_from(&tokens_path(app)?, &profile_id, &OsSecretStore)
}

pub(super) fn save_tokens_from(
    path: &Path,
    profile_id: &str,
    store: &impl SecretStore,
    tokens: &StoredTokens,
    client_secret: Option<&str>,
) -> Result<(), String> {
    let mut replacements = vec![
        (SecretKind::SpotifyAccessToken, tokens.access_token.as_str()),
        (
            SecretKind::SpotifyRefreshToken,
            tokens.refresh_token.as_str(),
        ),
    ];
    if let Some(secret) = client_secret.filter(|secret| !secret.trim().is_empty()) {
        replacements.push((SecretKind::SpotifyClientSecret, secret));
    }
    let snapshot = replace_secrets(store, profile_id, &replacements)?;
    if let Err(error) = write_json_atomic(
        path,
        &TokenMetadata {
            expires_at: tokens.expires_at,
        },
    ) {
        if restore_secrets(store, profile_id, &snapshot).is_err() {
            return Err("secure_store_rollback_failed".to_string());
        }
        return Err(error);
    }
    Ok(())
}

pub(super) fn save_tokens(
    app: &AppHandle,
    tokens: &StoredTokens,
    client_secret: Option<&str>,
) -> Result<(), String> {
    let profile_id = active_profile_id(app)?;
    save_tokens_from(
        &tokens_path(app)?,
        &profile_id,
        &OsSecretStore,
        tokens,
        client_secret,
    )
}

pub(super) fn delete_tokens(app: &AppHandle) -> Result<(), String> {
    let profile_id = active_profile_id(app)?;
    delete_spotify_secrets(&OsSecretStore, &profile_id)?;
    let path = tokens_path(app)?;
    if path.exists() {
        fs::remove_file(path).map_err(|_| "spotify_metadata_delete_failed".to_string())?;
    }
    Ok(())
}

pub(crate) fn delete_profile_secrets(profile_id: &str) -> Result<(), String> {
    delete_spotify_secrets(&OsSecretStore, profile_id)
}
