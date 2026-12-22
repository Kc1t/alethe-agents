use std::fs;
use std::path::{Path, PathBuf};

use crate::agents::provider_common::{normalize_cwd, provider_scope, ProviderScope};

use super::transcript::{claude_events, codex_events};
use super::{ActiveRemoteQuestions, Provider, TranscriptSnapshot};

pub(super) fn session_matches_scope(scope: &ProviderScope, session_cwd: &str) -> bool {
    scope.match_keys().contains(&scope.normalize(session_cwd))
}

pub(super) fn resolve_source_file(
    provider: Provider,
    cwd: &str,
    requested_id: Option<&str>,
) -> Result<(String, PathBuf, bool), String> {
    let normalized = normalize_cwd(cwd);
    if normalized.is_empty() || !Path::new(cwd).is_dir() {
        return Err("handoff cwd does not exist".to_string());
    }
    let mut candidates: Vec<(String, PathBuf, std::time::SystemTime)> = Vec::new();
    match provider {
        Provider::Claude => {
            for dir in crate::sessions::claude::project_dirs_for_cwd(cwd)? {
                let Ok(entries) = fs::read_dir(dir) else {
                    continue;
                };
                for entry in entries.flatten() {
                    let path = entry.path();
                    if path.extension().and_then(|value| value.to_str()) != Some("jsonl") {
                        continue;
                    }
                    let Some(id) = path
                        .file_stem()
                        .map(|value| value.to_string_lossy().to_string())
                    else {
                        continue;
                    };
                    let modified = entry
                        .metadata()
                        .and_then(|metadata| metadata.modified())
                        .unwrap_or(std::time::UNIX_EPOCH);
                    candidates.push((id, path, modified));
                }
            }
        }
        Provider::Codex => {
            let scope = provider_scope(cwd, &[".codex", "sessions"]);
            match scope {
                Some(scope) => {
                    let mut files = Vec::new();
                    crate::sessions::codex::collect_jsonl_files(&scope.root, &mut files);
                    for path in files {
                        let Some(meta) = crate::sessions::codex::conversation_meta(&path) else {
                            continue;
                        };
                        let id = meta.id;
                        if !session_matches_scope(&scope, &meta.cwd) {
                            continue;
                        }
                        let modified = fs::metadata(&path)
                            .and_then(|metadata| metadata.modified())
                            .unwrap_or(std::time::UNIX_EPOCH);
                        candidates.push((id, path, modified));
                    }
                }
                None if crate::system::wsl::wsl_target(cwd).is_some() => {}
                None => return Err("Codex sessions directory is unavailable".to_string()),
            }
        }
    }
    if let Some(requested) = requested_id.filter(|value| !value.trim().is_empty()) {
        return candidates
            .into_iter()
            .find(|(id, _, _)| id == requested)
            .map(|(id, path, _)| (id, path, false))
            .ok_or_else(|| {
                "session not found for this provider and working directory".to_string()
            });
    }
    candidates.sort_by(|left, right| right.2.cmp(&left.2));
    candidates
        .into_iter()
        .next()
        .map(|(id, path, _)| (id, path, true))
        .ok_or_else(|| "no session found for this provider and working directory".to_string())
}

/// The remote chat view reads the same transcripts the handoff capsule does.
/// `since` carries the last revision the caller saw, so an unchanged file skips
/// the parse entirely and the phone can poll cheaply.
pub(crate) fn transcript_snapshot(
    provider: &str,
    cwd: &str,
    session_id: Option<&str>,
    since: Option<u64>,
    limit: usize,
    reasoning: bool,
) -> Result<TranscriptSnapshot, String> {
    let provider = Provider::parse(provider)?;
    let resolved = resolve_source_file(provider, cwd, session_id)
        .or_else(|_| resolve_source_file(provider, cwd, None));
    let Ok((id, path, _)) = resolved else {
        return Ok(TranscriptSnapshot {
            session_id: None,
            revision: 0,
            unchanged: false,
            first_index: 0,
            messages: Vec::new(),
        });
    };
    let revision = fs::metadata(&path)
        .and_then(|metadata| metadata.modified())
        .ok()
        .and_then(|modified| modified.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0);
    if revision != 0 && since == Some(revision) {
        return Ok(TranscriptSnapshot {
            session_id: Some(id),
            revision,
            unchanged: true,
            first_index: 0,
            messages: Vec::new(),
        });
    }
    let events = match provider {
        Provider::Claude => claude_events(&path, reasoning)?,
        Provider::Codex => codex_events(&path, reasoning)?,
    };
    let (first_index, messages) = tail(events, limit);
    Ok(TranscriptSnapshot {
        session_id: Some(id),
        revision,
        unchanged: false,
        first_index,
        messages,
    })
}

/// The transcript of exactly this session. `transcript_snapshot` falls back to the latest one of the
/// folder, which can belong to another terminal.
fn saved_session(provider: &str, cwd: &str, session_id: &str) -> Option<(Provider, PathBuf)> {
    if session_id.trim().is_empty() {
        return None;
    }
    let provider = Provider::parse(provider).ok()?;
    let (_, path, _) = resolve_source_file(provider, cwd, Some(session_id)).ok()?;
    Some((provider, path))
}

pub(crate) fn session_is_saved(provider: &str, cwd: &str, session_id: &str) -> bool {
    saved_session(provider, cwd, session_id).is_some()
}

/// Role and text of every event of exactly this session; none when it is not on disk.
pub(crate) fn session_events(
    provider: &str,
    cwd: &str,
    session_id: &str,
) -> Vec<(&'static str, String)> {
    let Some((provider, path)) = saved_session(provider, cwd, session_id) else {
        return Vec::new();
    };
    let events = match provider {
        Provider::Claude => claude_events(&path, false),
        Provider::Codex => codex_events(&path, false),
    };
    events
        .unwrap_or_default()
        .into_iter()
        .map(|event| (event.role, event.text))
        .collect()
}

pub(super) fn tail<T>(mut items: Vec<T>, limit: usize) -> (usize, Vec<T>) {
    let dropped = items.len().saturating_sub(limit);
    items.drain(..dropped);
    (dropped, items)
}

pub(super) const VOICE_TRANSCRIPT_EVENTS: usize = 160;

pub(crate) fn active_remote_questions(
    provider: &str,
    cwd: &str,
    session_id: Option<&str>,
) -> Result<Option<ActiveRemoteQuestions>, String> {
    let provider = Provider::parse(provider)?;
    let (_, path, _) = resolve_source_file(provider, cwd, session_id)
        .or_else(|_| resolve_source_file(provider, cwd, None))?;
    let events = match provider {
        Provider::Claude => claude_events(&path, false)?,
        Provider::Codex => codex_events(&path, false)?,
    };
    Ok(events.last().and_then(|event| {
        event
            .questions
            .clone()
            .map(|questions| ActiveRemoteQuestions {
                id: event.question_set_id.clone().unwrap_or_default(),
                questions,
            })
    }))
}
