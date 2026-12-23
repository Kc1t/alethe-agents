use crate::agents::provider_common::run_blocking;
use chrono::DateTime;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};

use super::claude::is_session_file_stem;
use crate::agents::provider_common::{
    file_modified_ms, normalize_cwd_for, provider_home_dir, provider_scope,
};

#[derive(Serialize, Debug, Clone)]
pub struct AntigravitySessionSnapshot {
    pub id: String,
    pub preview: String,
    pub modified_at_ms: u128,
}

const METADATA_SEGMENTS: [&str; 4] = [
    ".gemini",
    "antigravity-cli",
    "cache",
    "conversation_metadata.json",
];

pub(crate) fn antigravity_metadata_file() -> Option<PathBuf> {
    provider_home_dir(&METADATA_SEGMENTS)
}

fn conversation_modified_ms(item: &serde_json::Value, default_ms: u128) -> u128 {
    let summary_updated = item
        .get("summary")
        .and_then(|s| s.get("UpdatedAt"))
        .and_then(|v| v.as_str());
    let last_modified = item.get("last_modified_time").and_then(|v| v.as_str());

    for candidate in [summary_updated, last_modified].into_iter().flatten() {
        if let Ok(parsed) = DateTime::parse_from_rfc3339(candidate) {
            let millis = parsed.timestamp_millis();
            if millis >= 0 {
                return millis as u128;
            }
        }
    }
    default_ms
}

fn normalize_uri_path(uri: &str, guest: bool) -> String {
    let mut clean = uri.trim();
    if let Some(rest) = clean.strip_prefix("file://") {
        clean = rest;
    }
    let decoded = clean
        .replace("%3A", ":")
        .replace("%3a", ":")
        .replace("%5C", "\\")
        .replace("%5c", "\\")
        .replace("%20", " ");
    if guest {
        // The leading slash of a guest URI is part of the path, not a separator to strip.
        return normalize_cwd_for(&decoded, true);
    }
    let trimmed = decoded.trim_matches('/');
    if cfg!(windows) {
        trimmed.replace('/', "\\").to_ascii_lowercase()
    } else {
        trimmed.to_string()
    }
}

/// True when one path contains the other (Antigravity records `WorkspaceURIs`, which
/// may be the workspace root or a subfolder). The separator check keeps
/// `c:\users\dev\project` from matching `c:\users\dev\project2`.
fn cwd_matches(norm: &str, target_cwd: &str, sep: char) -> bool {
    if norm == target_cwd {
        return true;
    }
    if let Some(rest) = norm.strip_prefix(target_cwd) {
        if rest.starts_with(sep) {
            return true;
        }
    }
    if let Some(rest) = target_cwd.strip_prefix(norm) {
        if rest.starts_with(sep) {
            return true;
        }
    }
    false
}

#[tauri::command]
pub async fn snapshot_antigravity_sessions(
    cwd: String,
) -> Result<Vec<AntigravitySessionSnapshot>, String> {
    run_blocking("snapshot_antigravity_sessions", move || {
        snapshot_antigravity_sessions_inner(cwd)
    })
    .await
}

fn snapshot_antigravity_sessions_inner(
    cwd: String,
) -> Result<Vec<AntigravitySessionSnapshot>, String> {
    let trimmed = cwd.trim();
    let (meta_path, target_cwd, sep, guest) = if trimmed.is_empty() {
        let Some(path) = antigravity_metadata_file() else {
            return Ok(Vec::new());
        };
        let host_sep = if cfg!(windows) { '\\' } else { '/' };
        (path, String::new(), host_sep, false)
    } else {
        let Some(scope) = provider_scope(trimmed, &METADATA_SEGMENTS) else {
            return Ok(Vec::new());
        };
        (
            scope.root.clone(),
            scope.match_key(),
            scope.separator(),
            scope.is_guest(),
        )
    };

    let mut snapshots = Vec::new();

    // `agy` records the newest conversation per workspace in `last_conversations.json`
    // right away, while `conversation_metadata.json` can lag behind (or never list it).
    // Without this, a new chat was never discovered, never saved, and lost on restart.
    let last_path = meta_path.with_file_name("last_conversations.json");
    if let Ok(contents) = fs::read_to_string(&last_path) {
        let last_ms = fs::metadata(&last_path)
            .ok()
            .as_ref()
            .map(file_modified_ms)
            .unwrap_or(0);
        if let Ok(serde_json::Value::Object(map)) = serde_json::from_str(&contents) {
            for (workspace, id) in map {
                let Some(id) = id.as_str() else { continue };
                let norm = normalize_uri_path(&workspace, guest);
                if target_cwd.is_empty() || cwd_matches(&norm, &target_cwd, sep) {
                    snapshots.push(AntigravitySessionSnapshot {
                        id: id.to_string(),
                        preview: String::new(),
                        modified_at_ms: last_ms,
                    });
                }
            }
        }
    }

    if !meta_path.is_file() {
        return Ok(snapshots);
    }

    let metadata = fs::metadata(&meta_path).ok();
    let default_ms = metadata.as_ref().map(file_modified_ms).unwrap_or(0);

    let contents = fs::read_to_string(&meta_path).map_err(|e| e.to_string())?;
    let json: serde_json::Value = serde_json::from_str(&contents).map_err(|e| e.to_string())?;

    let conversations = json.get("conversations").and_then(|v| v.as_object());
    if let Some(map) = conversations {
        for (id, item) in map {
            let summary = item.get("summary");
            let preview = summary
                .and_then(|s| s.get("Preview"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();

            let uris = summary
                .and_then(|s| s.get("WorkspaceURIs"))
                .and_then(|v| v.as_array());

            let mut matches_cwd = target_cwd.is_empty();
            if let Some(uri_list) = uris {
                for uri in uri_list {
                    if let Some(u_str) = uri.as_str() {
                        let norm = normalize_uri_path(u_str, guest);
                        if cwd_matches(&norm, &target_cwd, sep) {
                            matches_cwd = true;
                            break;
                        }
                    }
                }
            }

            if matches_cwd {
                // Prefer the metadata entry (it carries the preview) over the bare fallback.
                snapshots.retain(|existing| existing.id != *id);
                snapshots.push(AntigravitySessionSnapshot {
                    id: id.clone(),
                    preview,
                    modified_at_ms: conversation_modified_ms(item, default_ms),
                });
            }
        }
    }

    snapshots.sort_by(|a, b| b.modified_at_ms.cmp(&a.modified_at_ms));
    Ok(snapshots)
}

/// `<cli home>/conversations/<id>.db`, given the metadata file in `<cli home>/cache`.
fn has_conversation_file(metadata_file: &Path, session_id: &str) -> bool {
    metadata_file
        .parent()
        .and_then(Path::parent)
        .is_some_and(|home| {
            home.join("conversations")
                .join(format!("{session_id}.db"))
                .is_file()
        })
}

/// Whether a conversation can be resumed. The metadata cache can lag behind a chat that just
/// ended, so the conversation's own file is checked first.
#[tauri::command]
pub async fn antigravity_session_exists(cwd: String, session_id: String) -> Result<bool, String> {
    run_blocking("antigravity_session_exists", move || {
        if !is_session_file_stem(&session_id) {
            return Ok(false);
        }
        let on_disk = provider_scope(&cwd, &METADATA_SEGMENTS)
            .is_some_and(|scope| has_conversation_file(&scope.root, &session_id));
        if on_disk {
            return Ok(true);
        }
        Ok(snapshot_antigravity_sessions_inner(cwd)?
            .iter()
            .any(|session| session.id == session_id))
    })
    .await
}

#[cfg(test)]
mod cwd_match_tests {
    use super::*;

    #[test]
    fn a_conversation_missing_from_the_metadata_cache_is_found_by_its_file() {
        let home = std::env::temp_dir().join(format!("alethe-agy-{}", nanoid::nanoid!(8)));
        let conversations = home.join("conversations");
        fs::create_dir_all(&conversations).expect("conversations dir");
        fs::write(conversations.join("abc-1.db"), "").expect("conversation file");
        let metadata = home.join("cache").join("conversation_metadata.json");
        assert!(has_conversation_file(&metadata, "abc-1"));
        assert!(!has_conversation_file(&metadata, "abc-2"));
        let _ = fs::remove_dir_all(&home);
    }

    use crate::agents::provider_common::normalize_cwd;

    #[test]
    fn a_guest_workspace_uri_keeps_its_leading_slash_and_its_case() {
        let norm = normalize_uri_path("file:///home/Dev/App", true);
        assert_eq!(norm, "/home/Dev/App");
        assert!(cwd_matches(&norm, "/home/Dev/App", '/'));
        assert!(cwd_matches(
            &normalize_uri_path("file:///home/Dev/App/pkg", true),
            "/home/Dev/App",
            '/'
        ));
        assert!(!cwd_matches(&norm, "/home/Dev/Other", '/'));
    }

    #[test]
    fn a_windows_workspace_uri_is_folded_the_way_the_host_demands() {
        assert_eq!(
            normalize_uri_path("file:///c%3A/projects/Acme", false),
            normalize_cwd("c:/projects/Acme")
        );
    }
}
