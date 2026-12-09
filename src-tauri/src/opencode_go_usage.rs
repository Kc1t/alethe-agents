//! OpenCode Go subscription usage. OpenCode Go exposes one meter per allowance window — the
//! 5-hour `rolling` window, the `weekly` window and the `monthly` allowance — on
//! `GET https://opencode.ai/inference/go/v1/usage`, authenticated with the Go key the OpenCode
//! CLI already stores. That key is the subscriber's personal API key (or a service-account key),
//! so this read never calls inference and never asks the user for a second credential.
//!
//! The key is read from the CLI's own store, kept in this module and never returned, logged or
//! put into an error: the reading only says whether a credential exists.

use std::path::{Path, PathBuf};
use std::time::Duration;

use rusqlite::OptionalExtension;
use serde::Serialize;
use serde_json::Value;

use crate::voice_providers::http::{
    send, CloudError, CloudErrorKind, HttpBody, HttpMethod, HttpRequest,
};

const USAGE_URL: &str = "https://opencode.ai/inference/go/v1/usage";
const TIMEOUT: Duration = Duration::from_secs(15);
/// The API asks clients to identify themselves instead of presenting as a generic HTTP library, and
/// its edge refuses requests that carry no user agent at all.
const USER_AGENT: &str = "Alethe (+https://github.com/Kc1t/alethe-agents)";

/// One allowance window as the API reports it (`usage.<id>`).
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct OpenCodeGoWindow {
    /// rolling | weekly | monthly
    pub id: String,
    /// ok | rate-limited, as the API reports it.
    pub status: String,
    /// Used share of the window, 0–100.
    pub percent: f64,
    /// ISO 8601 instant the window resets.
    pub resets_at: String,
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct OpenCodeGoUsage {
    /// ready | no_credential | unsupported_auth | auth | entitlement | unavailable
    pub status: String,
    pub has_credential: bool,
    /// network | timeout | other — a code, never the provider's body.
    pub error: Option<&'static str>,
    /// rolling, weekly, monthly; a window the API omitted is absent here too.
    pub windows: Vec<OpenCodeGoWindow>,
    /// Any window the API marks rate-limited: requests on it are refused until it resets.
    pub rate_limited: bool,
}

fn empty(status: &str) -> OpenCodeGoUsage {
    OpenCodeGoUsage {
        status: status.into(),
        has_credential: false,
        error: None,
        windows: vec![],
        rate_limited: false,
    }
}

/// What the CLI's credential store holds for `opencode-go`.
#[derive(Debug, PartialEq, Eq)]
enum StoredKey {
    Key(String),
    /// A credential exists but is not a bearer key this endpoint accepts (for example an OAuth
    /// login): the app cannot read usage without the Go API key.
    Unsupported,
    Missing,
}

fn unsupported_auth() -> OpenCodeGoUsage {
    OpenCodeGoUsage {
        has_credential: true,
        ..empty("unsupported_auth")
    }
}

/// The `{ "type": "key", "key": "..." }` envelope OpenCode stores in its credential table.
fn parse_credential(raw: &str) -> StoredKey {
    let Ok(value) = serde_json::from_str::<Value>(raw) else {
        return StoredKey::Unsupported;
    };
    let kind = value
        .get("type")
        .and_then(Value::as_str)
        .unwrap_or_default();
    // Both spellings are bearer keys: `key` is what v2 stores, `api` older builds wrote.
    if kind != "key" && kind != "api" {
        return StoredKey::Unsupported;
    }
    let key = value
        .get("key")
        .and_then(Value::as_str)
        .map(str::trim)
        .unwrap_or_default();
    if key.is_empty() {
        StoredKey::Missing
    } else {
        StoredKey::Key(key.to_string())
    }
}

/// The active `opencode-go` credential in the CLI's database, opened read-only so a running
/// OpenCode keeps its writer lock.
fn read_stored_key(db_path: &Path) -> StoredKey {
    let Ok(conn) = rusqlite::Connection::open_with_flags(
        db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    ) else {
        return StoredKey::Missing;
    };
    let value: Option<String> = conn
        .query_row(
            "SELECT value FROM credential WHERE integration_id = 'opencode-go' AND active = 1 LIMIT 1",
            [],
            |row| row.get(0),
        )
        .optional()
        .ok()
        .flatten();
    match value {
        Some(raw) => parse_credential(&raw),
        None => StoredKey::Missing,
    }
}

/// The CLI's own database, found through `opencode db path` and the platform data directory.
fn credential_db_path() -> Option<PathBuf> {
    crate::agent_cost::opencode_db_path()
}

fn request(key: &str) -> HttpRequest {
    HttpRequest {
        method: HttpMethod::Get,
        url: USAGE_URL.to_string(),
        headers: vec![
            ("Authorization", format!("Bearer {key}")),
            ("Accept", "application/json".to_string()),
            ("User-Agent", USER_AGENT.to_string()),
        ],
        body: HttpBody::Empty,
        audio: false,
    }
}

fn percent(entry: &Value) -> Option<f64> {
    let value = entry.get("percent").and_then(Value::as_f64).or_else(|| {
        entry
            .get("percent")
            .and_then(Value::as_str)?
            .parse::<f64>()
            .ok()
    })?;
    value.is_finite().then(|| value.clamp(0.0, 100.0))
}

/// `usage.rolling`, `usage.weekly` and `usage.monthly`, in that order, skipping a malformed
/// window instead of dropping the whole reading.
pub fn parse_usage(body: &[u8]) -> Option<Vec<OpenCodeGoWindow>> {
    let value = serde_json::from_slice::<Value>(body).ok()?;
    let usage = value.get("usage")?.as_object()?;
    let windows = ["rolling", "weekly", "monthly"]
        .into_iter()
        .filter_map(|id| {
            let entry = usage.get(id)?;
            Some(OpenCodeGoWindow {
                id: id.to_string(),
                status: entry
                    .get("status")
                    .and_then(Value::as_str)
                    .unwrap_or("ok")
                    .to_string(),
                percent: percent(entry)?,
                resets_at: entry
                    .get("resetsAt")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string(),
            })
        })
        .collect::<Vec<_>>();
    (!windows.is_empty()).then_some(windows)
}

/// A refused read as one of the named statuses. A 403 is the entitlement refusal (no active Go
/// subscription covers this key); a 401 is the key itself.
fn assemble(has_credential: bool, reply: Result<Vec<u8>, CloudError>) -> OpenCodeGoUsage {
    match reply {
        Ok(body) => match parse_usage(&body) {
            Some(windows) => OpenCodeGoUsage {
                status: "ready".into(),
                has_credential,
                error: None,
                rate_limited: windows.iter().any(|window| window.status == "rate-limited"),
                windows,
            },
            None => OpenCodeGoUsage {
                status: "unavailable".into(),
                has_credential,
                error: Some("other"),
                windows: vec![],
                rate_limited: false,
            },
        },
        Err(error) => {
            let (status, code) = match (error.status, error.kind) {
                (Some(401), _) => ("auth", None),
                (Some(403), _) => ("entitlement", None),
                (_, CloudErrorKind::Network) => ("unavailable", Some("network")),
                (_, CloudErrorKind::Timeout) => ("unavailable", Some("timeout")),
                _ => ("unavailable", Some("other")),
            };
            OpenCodeGoUsage {
                status: status.into(),
                has_credential,
                error: code,
                windows: vec![],
                rate_limited: false,
            }
        }
    }
}

#[tauri::command]
pub async fn get_opencode_go_usage() -> Result<OpenCodeGoUsage, String> {
    let Some(db_path) = credential_db_path() else {
        return Ok(empty("no_credential"));
    };
    // SQLite reads block; keep them off the async runtime.
    let stored = tokio::task::spawn_blocking(move || read_stored_key(&db_path))
        .await
        .unwrap_or(StoredKey::Missing);
    let key = match stored {
        StoredKey::Key(key) => key,
        StoredKey::Unsupported => return Ok(unsupported_auth()),
        StoredKey::Missing => return Ok(empty("no_credential")),
    };
    Ok(assemble(true, send(request(&key), TIMEOUT).await))
}

#[cfg(test)]
mod tests {
    use super::*;

    const USAGE: &[u8] = br#"{"usage":{
        "rolling":{"status":"ok","percent":30,"resetsAt":"2026-11-21T15:00:00.000Z"},
        "weekly":{"status":"rate-limited","percent":100,"resetsAt":"2026-11-23T00:00:00.000Z"},
        "monthly":{"status":"ok","percent":50,"resetsAt":"2026-12-01T00:00:00.000Z"}
    }}"#;

    fn window<'a>(windows: &'a [OpenCodeGoWindow], id: &str) -> &'a OpenCodeGoWindow {
        windows.iter().find(|window| window.id == id).unwrap()
    }

    #[test]
    fn the_documented_reply_carries_the_three_windows_in_order() {
        let windows = parse_usage(USAGE).unwrap();
        assert_eq!(
            windows.iter().map(|w| w.id.as_str()).collect::<Vec<_>>(),
            ["rolling", "weekly", "monthly"]
        );
        assert_eq!(window(&windows, "rolling").percent, 30.0);
        assert_eq!(window(&windows, "weekly").status, "rate-limited");
        assert_eq!(window(&windows, "monthly").percent, 50.0);
        assert_eq!(
            window(&windows, "weekly").resets_at,
            "2026-11-23T00:00:00.000Z"
        );
    }

    #[test]
    fn a_partial_reply_keeps_the_windows_it_has() {
        let windows =
            parse_usage(br#"{"usage":{"rolling":{"status":"ok","percent":12.5}}}"#).unwrap();
        assert_eq!(windows.len(), 1);
        assert_eq!(windows[0].percent, 12.5);
        assert_eq!(windows[0].resets_at, "");
        assert!(parse_usage(br#"{"usage":{}}"#).is_none());
        assert!(parse_usage(b"not json").is_none());
        assert!(parse_usage(br#"{"usage":{"rolling":{"status":"ok"}}}"#).is_none());
    }

    #[test]
    fn percentages_are_clamped_and_strings_are_read() {
        let windows = parse_usage(
            br#"{"usage":{"rolling":{"status":"ok","percent":"42"},"weekly":{"percent":140}}}"#,
        )
        .unwrap();
        assert_eq!(window(&windows, "rolling").percent, 42.0);
        assert_eq!(window(&windows, "weekly").percent, 100.0);
        assert_eq!(window(&windows, "weekly").status, "ok");
    }

    #[test]
    fn the_credential_envelope_is_a_bearer_key() {
        assert_eq!(
            parse_credential(r#"{"type":"key","key":"oc_test"}"#),
            StoredKey::Key("oc_test".into())
        );
        assert_eq!(
            parse_credential(r#"{"type":"api","key":" oc_old "}"#),
            StoredKey::Key("oc_old".into())
        );
        assert_eq!(
            parse_credential(r#"{"type":"oauth","key":"token"}"#),
            StoredKey::Unsupported
        );
        assert_eq!(
            parse_credential(r#"{"type":"key","key":""}"#),
            StoredKey::Missing
        );
        assert_eq!(parse_credential("garbage"), StoredKey::Unsupported);
    }

    #[test]
    fn refusals_are_named_and_carry_no_body() {
        let auth = assemble(
            true,
            Err(CloudError {
                kind: CloudErrorKind::Auth,
                status: Some(401),
            }),
        );
        assert_eq!((auth.status.as_str(), auth.error), ("auth", None));
        let entitlement = assemble(
            true,
            Err(CloudError {
                kind: CloudErrorKind::Auth,
                status: Some(403),
            }),
        );
        assert_eq!(entitlement.status, "entitlement");
        let offline = assemble(true, Err(CloudError::of(CloudErrorKind::Network)));
        assert_eq!(
            (offline.status.as_str(), offline.error),
            ("unavailable", Some("network"))
        );
        let malformed = assemble(true, Ok(b"nope".to_vec()));
        assert_eq!(
            (malformed.status.as_str(), malformed.error),
            ("unavailable", Some("other"))
        );
    }

    #[test]
    fn a_ready_reading_flags_rate_limited_windows() {
        let usage = assemble(true, Ok(USAGE.to_vec()));
        assert_eq!(usage.status, "ready");
        assert!(usage.has_credential);
        assert!(usage.rate_limited);
        for id in ["rolling", "weekly", "monthly"] {
            let line = window(&usage.windows, id);
            assert!(line.percent <= 100.0);
        }
    }

    #[test]
    fn the_reading_never_serializes_a_credential() {
        let value = serde_json::to_value(assemble(true, Ok(USAGE.to_vec()))).unwrap();
        let text = value.to_string();
        assert!(!text.contains("key"));
        for field in [
            "status",
            "has_credential",
            "error",
            "windows",
            "rate_limited",
        ] {
            assert!(value.get(field).is_some(), "missing {field}");
        }
    }
}
