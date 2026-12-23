//! Moves a plaintext Spotify client secret out of `projects.json` into the credential store.

use serde_json::Value;

use super::replace_secrets;
use crate::system::secure_store::{SecretKind, SecretStore};

const INVALID_PROJECTS_FILE: &str = "invalid_projects_file";

/// Takes `preferences.spotifyClientSecret` out of an already parsed `projects.json`, keeping it in
/// the credential store unless the store already holds one. Returns whether the value changed.
pub(crate) fn migrate_client_secret_value(
    value: &mut Value,
    profile_id: &str,
    store: &impl SecretStore,
) -> Result<bool, String> {
    let Some(preferences) = value.get_mut("preferences").and_then(Value::as_object_mut) else {
        return Ok(false);
    };
    let Some(legacy_value) = preferences.get("spotifyClientSecret") else {
        return Ok(false);
    };
    let plaintext = legacy_value.as_str().unwrap_or_default().trim().to_string();
    if !plaintext.is_empty() {
        let existing = store
            .get(profile_id, SecretKind::SpotifyClientSecret)
            .map_err(|error| error.to_string())?
            .filter(|secret| !secret.trim().is_empty());
        if existing.is_none() {
            replace_secrets(
                store,
                profile_id,
                &[(SecretKind::SpotifyClientSecret, plaintext.as_str())],
            )?;
        }
    }
    preferences.remove("spotifyClientSecret");
    Ok(true)
}

pub(crate) fn migrate_client_secret_content(
    content: &str,
    profile_id: &str,
    store: &impl SecretStore,
) -> Result<String, String> {
    let mut value: Value =
        serde_json::from_str(content).map_err(|_| INVALID_PROJECTS_FILE.to_string())?;
    if !migrate_client_secret_value(&mut value, profile_id, store)? {
        return Ok(content.to_string());
    }
    serde_json::to_string_pretty(&value).map_err(|_| INVALID_PROJECTS_FILE.to_string())
}

pub(crate) fn sanitize_client_secret_content(content: &str) -> Result<String, String> {
    let mut value: Value =
        serde_json::from_str(content).map_err(|_| INVALID_PROJECTS_FILE.to_string())?;
    let removed = value
        .get_mut("preferences")
        .and_then(Value::as_object_mut)
        .and_then(|preferences| preferences.remove("spotifyClientSecret"))
        .is_some();
    if !removed {
        return Ok(content.to_string());
    }
    serde_json::to_string_pretty(&value).map_err(|_| INVALID_PROJECTS_FILE.to_string())
}
