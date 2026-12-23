use serde::Serialize;
use std::fs;
use tauri::AppHandle;

mod capsule;
mod materialize;
mod parse;
mod snapshot;
mod transcript;

use capsule::{handoff_title, redact, render_capsule};
use materialize::{
    materialize_in_root, prune_in_root, validate_handoff_id, ORPHAN_HANDOFF_MIN_AGE,
};
pub(crate) use snapshot::{
    active_remote_questions, session_events, session_is_saved, transcript_snapshot,
};
use snapshot::{resolve_source_file, VOICE_TRANSCRIPT_EVENTS};
use transcript::{claude_events, codex_events};

const MAX_SOURCE_LINE_BYTES: usize = 2 * 1024 * 1024;
const DRAFT_CHAR_LIMIT: usize = 48_000;
const MATERIALIZED_BYTE_LIMIT: usize = 64 * 1024;
const HANDOFF_ID_ATTEMPTS: usize = 16;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Provider {
    Claude,
    Codex,
}

impl Provider {
    fn parse(value: &str) -> Result<Self, String> {
        match value.trim().to_ascii_lowercase().as_str() {
            "claude" => Ok(Self::Claude),
            "codex" => Ok(Self::Codex),
            _ => Err("handoff supports only claude and codex".to_string()),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Claude => "claude",
            Self::Codex => "codex",
        }
    }
}

/// How much of the source conversation a handoff carries to the other agent.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum HandoffScope {
    /// User and assistant messages, tool activity and filename-bearing Git detail.
    Full,
    /// User-authored messages and counts-only Git metadata.
    UserOnly,
}

impl HandoffScope {
    /// Only the exact full-scope name widens the transfer; anything else is restrictive.
    fn parse(value: &str) -> Self {
        match value {
            "full" => Self::Full,
            _ => Self::UserOnly,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct HandoffEvent {
    role: &'static str,
    text: String,
    #[serde(rename = "questionSetId", skip_serializing_if = "Option::is_none")]
    question_set_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    questions: Option<Vec<RemoteQuestion>>,
    /// What a tool call does, in the few fields the voice narrator says ("Editing auth.ts").
    #[serde(skip_serializing_if = "Option::is_none")]
    tool: Option<ToolSummary>,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub(crate) struct ToolSummary {
    name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    description: Option<String>,
}

pub(crate) struct ActiveRemoteQuestions {
    pub id: String,
    pub questions: Vec<RemoteQuestion>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemoteQuestion {
    pub id: String,
    pub header: String,
    pub question: String,
    pub multi_select: bool,
    pub options: Vec<RemoteQuestionOption>,
}

#[derive(Clone, Debug, Serialize)]
pub(crate) struct RemoteQuestionOption {
    pub label: String,
    pub description: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct TranscriptSnapshot {
    pub session_id: Option<String>,
    pub revision: u64,
    pub unchanged: bool,
    /// Absolute index of `messages[0]` among every event of the transcript.
    pub first_index: usize,
    pub messages: Vec<HandoffEvent>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffDraft {
    source_provider: String,
    target_provider: String,
    source_session_id: String,
    cwd: String,
    title: String,
    content: String,
    included_event_count: usize,
    omitted_event_count: usize,
    redaction_count: usize,
    used_fallback: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HandoffArtifact {
    handoff_id: String,
    context_dir: String,
    context_path: String,
}

/// The voice narrator's view of a session transcript. `since` makes an unchanged file cheap.
#[tauri::command]
pub async fn agent_transcript_snapshot(
    provider: String,
    cwd: String,
    session_id: Option<String>,
    since: Option<u64>,
) -> Result<TranscriptSnapshot, String> {
    tokio::task::spawn_blocking(move || {
        transcript_snapshot(
            &provider,
            &cwd,
            session_id.as_deref(),
            since,
            VOICE_TRANSCRIPT_EVENTS,
            true,
        )
    })
    .await
    .map_err(|error| format!("agent_transcript_snapshot: {error}"))?
}

#[tauri::command]
pub async fn prepare_agent_handoff(
    source_provider: String,
    target_provider: String,
    source_session_id: Option<String>,
    cwd: String,
    scope: String,
) -> Result<HandoffDraft, String> {
    tokio::task::spawn_blocking(move || {
        let scope = HandoffScope::parse(&scope);
        let source = Provider::parse(&source_provider)?;
        let target = Provider::parse(&target_provider)?;
        if source == target {
            return Err("handoff destination must be a different provider".to_string());
        }
        let (resolved_id, path, used_fallback) =
            resolve_source_file(source, &cwd, source_session_id.as_deref())?;
        let events = match source {
            Provider::Claude => claude_events(&path, false)?,
            Provider::Codex => codex_events(&path, false)?,
        };
        if !events.iter().any(|event| event.role == "user") {
            return Err("the selected session has no transferable user messages".to_string());
        }
        let (title, title_redaction_count) = handoff_title(&events, source);
        let (rendered, included_event_count, omitted_event_count) =
            render_capsule(source, target, &resolved_id, &cwd, &events, scope);
        let (content, content_redaction_count) = redact(rendered);
        Ok(HandoffDraft {
            source_provider: source.as_str().to_string(),
            target_provider: target.as_str().to_string(),
            source_session_id: resolved_id,
            cwd,
            title,
            content,
            included_event_count,
            omitted_event_count,
            redaction_count: title_redaction_count + content_redaction_count,
            used_fallback,
        })
    })
    .await
    .map_err(|error| format!("prepare_agent_handoff task failed: {error}"))?
}

#[tauri::command]
pub async fn materialize_agent_handoff(
    app: AppHandle,
    content: String,
) -> Result<HandoffArtifact, String> {
    let root = crate::system::paths::profile_data_dir(&app)?.join("handoffs");
    tokio::task::spawn_blocking(move || {
        materialize_in_root(&root, &content, || nanoid::nanoid!(16))
    })
    .await
    .map_err(|error| format!("materialize_agent_handoff task failed: {error}"))?
}

#[tauri::command]
pub async fn complete_agent_handoff(app: AppHandle, handoff_id: String) -> Result<(), String> {
    validate_handoff_id(&handoff_id)?;
    let root = crate::system::paths::profile_data_dir(&app)?.join("handoffs");
    let target = root.join(&handoff_id);
    tokio::task::spawn_blocking(move || {
        if !target.exists() {
            return Ok(());
        }
        let canonical_root = fs::canonicalize(&root).map_err(|error| error.to_string())?;
        let canonical_target = fs::canonicalize(&target).map_err(|error| error.to_string())?;
        if canonical_target.parent() != Some(canonical_root.as_path()) || !canonical_target.is_dir()
        {
            return Err("handoff cleanup target is outside the handoff directory".to_string());
        }
        fs::remove_dir_all(canonical_target).map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("complete_agent_handoff task failed: {error}"))?
}

#[tauri::command]
pub async fn prune_agent_handoffs(app: AppHandle, keep: Vec<String>) -> Result<(), String> {
    let root = crate::system::paths::profile_data_dir(&app)?.join("handoffs");
    tokio::task::spawn_blocking(move || {
        prune_in_root(&root, &keep, ORPHAN_HANDOFF_MIN_AGE);
    })
    .await
    .map_err(|error| format!("prune_agent_handoffs task failed: {error}"))
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod session_scope_tests {
    use super::snapshot::session_matches_scope;
    use crate::agents::provider_common::{provider_scope_from, ProviderScope};
    use std::path::Path;

    fn windows_scope(cwd: &str) -> ProviderScope {
        provider_scope_from(
            cwd,
            Some(Path::new(r"C:\Users\dev")),
            None,
            None,
            &[".codex", "sessions"],
        )
        .expect("a windows cwd with a windows home resolves")
    }

    #[test]
    fn a_windows_cwd_matches_a_session_recorded_with_another_case_or_slashes() {
        let scope = windows_scope(r"C:\projects\acme");
        if cfg!(windows) {
            assert!(session_matches_scope(&scope, r"C:/Projects/Acme"));
        }
        assert!(session_matches_scope(&scope, r"C:\projects\acme"));
        assert!(!session_matches_scope(&scope, r"C:\projects\other"));
    }

    #[test]
    fn a_guest_cwd_matches_only_the_exact_guest_path_the_agent_recorded() {
        let scope = provider_scope_from(
            r"\\wsl.localhost\Ubuntu\home\dev\projects\app",
            Some(Path::new(r"C:\Users\dev")),
            Some(Path::new(r"\\wsl.localhost\Ubuntu\home\dev")),
            Some("/home/dev/projects/app"),
            &[".codex", "sessions"],
        )
        .expect("a wsl cwd with a resolved distro home resolves");

        assert!(session_matches_scope(&scope, "/home/dev/projects/app"));
        assert!(!session_matches_scope(&scope, "/home/dev/projects/App"));
    }
}

#[cfg(test)]
mod snapshot_tail_tests {
    use super::snapshot::tail;

    #[test]
    fn a_short_list_starts_at_zero() {
        assert_eq!(tail(vec![1, 2, 3], 5), (0, vec![1, 2, 3]));
    }

    // The voice narrator counts events by absolute position, so dropping the head must say how
    // many were dropped.
    #[test]
    fn a_long_list_keeps_its_tail_and_reports_where_it_starts() {
        assert_eq!(tail(vec![1, 2, 3, 4, 5], 2), (3, vec![4, 5]));
    }
}
