mod activity;
mod daily_counts;

pub use activity::*;

use serde::{Deserialize, Serialize};
use std::collections::{BTreeSet, HashMap};
use std::fs;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::SystemTime;

use crate::agents::provider_common::{
    file_modified_ms, provider_home_dir, provider_scope, run_blocking, ProviderScope,
};
use crate::orchestrator_core::workspace::without_signature;

#[derive(Serialize)]
pub struct ClaudeSessionMeta {
    pub id: String,
    pub title: Option<String>,
    pub first_user_prompt: Option<String>,
    pub message_count: usize,
    pub modified_at_ms: u128,
    pub size_bytes: u64,
}

#[derive(Serialize)]
pub struct ClaudeSessionSnapshot {
    pub id: String,
    pub modified_at_ms: u128,
    pub size_bytes: u64,
}

/// Mirrors Claude's project directory name: every non-alphanumeric UTF-16 unit becomes a hyphen.
fn encode_cwd_for_claude(cwd: &str) -> String {
    let trimmed = cwd.trim_end_matches(['\\', '/']);
    let path = if trimmed.is_empty() || trimmed.ends_with(':') {
        cwd
    } else {
        trimmed
    };
    let mut encoded = String::with_capacity(path.len());
    for c in path.chars() {
        if c.is_ascii_alphanumeric() {
            encoded.push(c);
        } else {
            for _ in 0..c.len_utf16() {
                encoded.push('-');
            }
        }
    }
    encoded
}

// Claude truncates longer names to this length and appends a hash of the full path.
const CLAUDE_DIR_NAME_LIMIT: usize = 200;

pub(crate) fn claude_projects_dir() -> Option<PathBuf> {
    provider_home_dir(&[".claude", "projects"])
}

pub(crate) fn truncate_chars(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    let mut count = 0;
    for c in s.chars() {
        if count >= max_chars {
            out.push('…');
            return out;
        }
        out.push(c);
        count += 1;
    }
    out
}

/// Session JSONL lines can be tens of MB (pasted files, image payloads, tool
/// results). Reading one whole line into memory is what made a single scan
/// allocate gigabytes and abort the process, so lines are capped here.
pub(crate) const MAX_LINE_BYTES: usize = 2 * 1024 * 1024;

/// Only the fields the sidebar and the history modal actually read. Deserializing
/// into this instead of `serde_json::Value` avoids building a full node tree for
/// every record — that tree, over a project's whole session history, is what made
/// the scan allocate gigabytes.
#[derive(Deserialize)]
struct RecordHeader {
    #[serde(rename = "type", default)]
    entry_type: Option<String>,
    #[serde(rename = "aiTitle", default)]
    ai_title: Option<String>,
}

/// Reads one line, keeping at most `MAX_LINE_BYTES` and discarding the rest
/// without buffering it. Returns false at EOF.
pub(crate) fn read_capped_line(
    reader: &mut impl BufRead,
    buf: &mut Vec<u8>,
) -> std::io::Result<bool> {
    Ok(read_capped_line_counted(reader, buf)?.is_some())
}

/// `read_capped_line` that also reports how many bytes the line took in the file, newline
/// included, and whether it ended with a newline (a line without one may still be being written).
fn read_capped_line_counted(
    reader: &mut impl BufRead,
    buf: &mut Vec<u8>,
) -> std::io::Result<Option<(u64, bool)>> {
    buf.clear();
    let mut consumed: u64 = 0;
    loop {
        let available = reader.fill_buf()?;
        if available.is_empty() {
            return Ok((consumed > 0).then_some((consumed, false)));
        }
        let newline = available.iter().position(|byte| *byte == b'\n');
        let chunk_len = newline.unwrap_or(available.len());
        if buf.len() < MAX_LINE_BYTES {
            let take = chunk_len.min(MAX_LINE_BYTES - buf.len());
            buf.extend_from_slice(&available[..take]);
        }
        match newline {
            Some(index) => {
                reader.consume(index + 1);
                consumed += index as u64 + 1;
                return Ok(Some((consumed, true)));
            }
            None => {
                let len = available.len();
                reader.consume(len);
                consumed += len as u64;
            }
        }
    }
}

fn first_text_block(line: &str) -> Option<String> {
    let value = serde_json::from_str::<serde_json::Value>(line).ok()?;
    let content = value
        .get("message")
        .and_then(|message| message.get("content"))?;
    match content {
        serde_json::Value::String(text) => Some(text.clone()),
        serde_json::Value::Array(blocks) => blocks.iter().find_map(|block| {
            block
                .get("text")
                .and_then(|text| text.as_str())
                .map(String::from)
        }),
        _ => None,
    }
}

const PROMPT_SCAN_LIMIT: usize = 20;

fn tag_body<'a>(text: &'a str, tag: &str) -> Option<&'a str> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = text.find(&open)? + open.len();
    let end = text[start..].find(&close)? + start;
    Some(text[start..end].trim())
}

fn strip_tag_blocks(text: &str, tag: &str) -> String {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let mut rest = text;
    let mut out = String::with_capacity(text.len());
    while let Some(start) = rest.find(&open) {
        out.push_str(&rest[..start]);
        match rest[start..].find(&close) {
            Some(end) => rest = &rest[start + end + close.len()..],
            None => {
                rest = "";
                break;
            }
        }
    }
    out.push_str(rest);
    out
}

// Claude Code records slash commands, their output and caveats as user turns wrapped in tags
fn prompt_title(text: &str) -> Option<String> {
    if let Some(command) = tag_body(text, "command-name").filter(|name| !name.is_empty()) {
        let args = tag_body(text, "command-args").unwrap_or("");
        let line = if args.is_empty() {
            command.to_string()
        } else {
            format!("{command} {args}")
        };
        return Some(line);
    }
    let cleaned = strip_tag_blocks(text, "system-reminder");
    let cleaned = cleaned.trim();
    if cleaned.is_empty() || cleaned.starts_with('<') || cleaned.starts_with("Caveat:") {
        return None;
    }
    Some(without_signature(cleaned).to_string())
}

/// What a scan of one transcript found, and where it stopped. Transcripts are append-only, so a
/// later scan only reads what was written after `offset`.
#[derive(Clone, Default)]
struct SessionScan {
    title: Option<String>,
    first_user_prompt: Option<String>,
    message_count: usize,
    prompts_seen: usize,
    /// End of the last complete line read.
    offset: u64,
    /// File state when `offset` reached the end, for the no-change fast path.
    len: u64,
    modified: Option<SystemTime>,
}

impl SessionScan {
    fn read_line(&mut self, line: &str) {
        let Ok(header) = serde_json::from_str::<RecordHeader>(line) else {
            return;
        };
        match header.entry_type.as_deref().unwrap_or("") {
            "ai-title" => {
                if self.title.is_none() {
                    self.title = header
                        .ai_title
                        .map(|value| value.trim().to_string())
                        .filter(|value| !value.is_empty());
                }
            }
            "user" => {
                self.message_count += 1;
                // Only the first user record needs its payload, so this is the
                // one line per file that still pays for a full value tree.
                if self.first_user_prompt.is_none() && self.prompts_seen < PROMPT_SCAN_LIMIT {
                    self.prompts_seen += 1;
                    self.first_user_prompt = first_text_block(line)
                        .as_deref()
                        .and_then(prompt_title)
                        .map(|s| truncate_chars(&s, 240));
                }
            }
            "assistant" => {
                self.message_count += 1;
            }
            _ => {}
        }
    }

    fn is_current(&self, metadata: &fs::Metadata) -> bool {
        self.offset == metadata.len()
            && self.len == metadata.len()
            && self.modified.is_some()
            && self.modified == metadata.modified().ok()
    }
}

const MAX_CACHED_SCANS: usize = 4096;

fn session_scans() -> &'static Mutex<HashMap<PathBuf, SessionScan>> {
    static SCANS: OnceLock<Mutex<HashMap<PathBuf, SessionScan>>> = OnceLock::new();
    SCANS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn cached_scan(path: &PathBuf) -> Option<SessionScan> {
    session_scans()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .get(path)
        .cloned()
}

/// Scans `path` from where the last scan stopped, or from the start when the file shrank. With
/// `until_title`, stops at the first `ai-title` record: the cached offset lets a later full scan
/// pick up from there. A last line without a newline is counted in the result but not cached,
/// since it may still be being written.
fn scan_session(path: &PathBuf, metadata: &fs::Metadata, until_title: bool) -> Option<SessionScan> {
    let cached = cached_scan(path);
    if let Some(scan) = &cached {
        if scan.is_current(metadata) || (until_title && scan.title.is_some()) {
            return cached;
        }
    }
    let mut scan = cached
        .filter(|scan| scan.offset <= metadata.len())
        .unwrap_or_default();

    let mut file = fs::File::open(path).ok()?;
    if scan.offset > 0 && file.seek(SeekFrom::Start(scan.offset)).is_err() {
        scan = SessionScan::default();
        file.seek(SeekFrom::Start(0)).ok()?;
    }
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut buf: Vec<u8> = Vec::with_capacity(8 * 1024);
    let mut partial: Option<SessionScan> = None;

    while let Ok(Some((consumed, complete))) = read_capped_line_counted(&mut reader, &mut buf) {
        if !complete {
            let mut with_tail = scan.clone();
            if let Ok(line) = std::str::from_utf8(&buf) {
                with_tail.read_line(line);
            }
            partial = Some(with_tail);
            break;
        }
        scan.offset += consumed;
        if !buf.is_empty() {
            if let Ok(line) = std::str::from_utf8(&buf) {
                scan.read_line(line);
            }
        }
        if until_title && scan.title.is_some() {
            break;
        }
    }

    if scan.offset == metadata.len() {
        scan.len = metadata.len();
        scan.modified = metadata.modified().ok();
    } else {
        scan.len = 0;
        scan.modified = None;
    }
    {
        let mut scans = session_scans().lock().unwrap_or_else(|p| p.into_inner());
        if scans.len() >= MAX_CACHED_SCANS && !scans.contains_key(path) {
            scans.clear();
        }
        scans.insert(path.clone(), scan.clone());
    }
    Some(partial.unwrap_or(scan))
}

fn parse_session_file(
    id: String,
    path: PathBuf,
    metadata: &fs::Metadata,
) -> Option<ClaudeSessionMeta> {
    let scan = scan_session(&path, metadata, false)?;
    Some(ClaudeSessionMeta {
        id,
        title: scan.title,
        first_user_prompt: scan.first_user_prompt,
        message_count: scan.message_count,
        modified_at_ms: file_modified_ms(metadata),
        size_bytes: metadata.len(),
    })
}

fn matching_project_dirs(root: &PathBuf, encoded: &str) -> Vec<PathBuf> {
    let direct = root.join(encoded);
    if direct.is_dir() {
        return vec![direct];
    }
    let target_lower = encoded.to_ascii_lowercase();
    let truncated_prefix = (target_lower.len() > CLAUDE_DIR_NAME_LIMIT)
        .then(|| format!("{}-", &target_lower[..CLAUDE_DIR_NAME_LIMIT]));
    let Ok(entries) = fs::read_dir(root) else {
        return Vec::new();
    };
    entries
        .filter_map(|entry| entry.ok())
        .filter_map(|entry| {
            let path = entry.path();
            if !path.is_dir() {
                return None;
            }
            let name = path.file_name()?.to_str()?.to_ascii_lowercase();
            let matches = match &truncated_prefix {
                Some(prefix) => name.starts_with(prefix),
                None => name == target_lower,
            };
            matches.then_some(path)
        })
        .collect()
}

fn is_session_file_stem(session_id: &str) -> bool {
    !session_id.is_empty()
        && session_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn claude_session_exists_inner(cwd: &str, session_id: &str) -> Result<bool, String> {
    if !is_session_file_stem(session_id) {
        return Ok(false);
    }
    let file_name = format!("{session_id}.jsonl");
    if project_dirs_for_cwd(cwd)?
        .iter()
        .any(|dir| dir.join(&file_name).is_file())
    {
        return Ok(true);
    }
    let Some(root) = claude_projects_dir() else {
        return Err("USERPROFILE/HOME nao definido".to_string());
    };
    let Ok(entries) = fs::read_dir(root) else {
        return Ok(false);
    };
    Ok(entries
        .filter_map(|entry| entry.ok())
        .any(|entry| entry.path().join(&file_name).is_file()))
}

#[tauri::command]
pub async fn claude_session_exists(cwd: String, session_id: String) -> Result<bool, String> {
    run_blocking("claude_session_exists", move || {
        claude_session_exists_inner(&cwd, &session_id)
    })
    .await
}

fn project_dirs_in(scope: &ProviderScope) -> Vec<PathBuf> {
    let encoded: BTreeSet<String> = scope.cwds().map(encode_cwd_for_claude).collect();
    let found = encoded
        .iter()
        .map(|name| matching_project_dirs(&scope.root, name));
    found.flatten().collect()
}

pub(crate) fn project_dirs_for_cwd(cwd: &str) -> Result<Vec<PathBuf>, String> {
    let cwd_trimmed = cwd.trim();
    if cwd_trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let Some(scope) = provider_scope(cwd_trimmed, &[".claude", "projects"]) else {
        if crate::system::wsl::wsl_target(cwd_trimmed).is_some() {
            return Ok(Vec::new());
        }
        return Err("USERPROFILE/HOME is not set".to_string());
    };
    Ok(project_dirs_in(&scope))
}

#[tauri::command]
pub async fn snapshot_claude_sessions(cwd: String) -> Result<Vec<ClaudeSessionSnapshot>, String> {
    run_blocking("snapshot_claude_sessions", move || {
        snapshot_claude_sessions_inner(cwd)
    })
    .await
}

fn snapshot_claude_sessions_inner(cwd: String) -> Result<Vec<ClaudeSessionSnapshot>, String> {
    let project_dirs = project_dirs_for_cwd(&cwd)?;

    let mut sessions: Vec<ClaudeSessionSnapshot> = Vec::new();
    let mut seen_ids: std::collections::HashSet<String> = std::collections::HashSet::new();

    for project_dir in project_dirs {
        let Ok(entries) = fs::read_dir(&project_dir) else {
            continue;
        };
        for entry in entries.filter_map(|entry| entry.ok()) {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(id) = path.file_stem().map(|s| s.to_string_lossy().to_string()) else {
                continue;
            };
            if !seen_ids.insert(id.clone()) {
                continue;
            }
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            sessions.push(ClaudeSessionSnapshot {
                id,
                modified_at_ms: file_modified_ms(&metadata),
                size_bytes: metadata.len(),
            });
        }
    }

    sessions.sort_by(|a, b| b.modified_at_ms.cmp(&a.modified_at_ms));
    Ok(sessions)
}

/// `async` + `spawn_blocking` for the same reason as `snapshot_claude_sessions`:
/// this walks every JSONL of the project, which on a busy machine is hundreds of
/// MB. Running it on Tauri's dispatch thread froze the whole window.
#[tauri::command]
pub async fn list_claude_sessions(cwd: String) -> Result<Vec<ClaudeSessionMeta>, String> {
    run_blocking("list_claude_sessions", move || {
        let started = std::time::Instant::now();
        let result = list_claude_sessions_inner(cwd);
        log_slow_scan(
            "list_claude_sessions",
            started,
            result.as_ref().map(Vec::len).unwrap_or(0),
        );
        result
    })
    .await
}

const SLOW_SCAN_MS: u128 = 250;

/// Session scans are the historical cause of UI freezes here; log the slow ones
/// so a regression shows up in app-events.log instead of only as a hang.
fn log_slow_scan(command: &str, started: std::time::Instant, files: usize) {
    let elapsed = started.elapsed().as_millis();
    if elapsed < SLOW_SCAN_MS {
        return;
    }
    let _ = crate::system::logging::record_app_event(
        "sessions.slow_scan".to_string(),
        format!("command={command} elapsed_ms={elapsed} files={files}"),
    );
}

fn list_claude_sessions_inner(cwd: String) -> Result<Vec<ClaudeSessionMeta>, String> {
    let project_dirs = project_dirs_for_cwd(&cwd)?;

    if project_dirs.is_empty() {
        return Ok(Vec::new());
    }

    let mut sessions: Vec<ClaudeSessionMeta> = Vec::new();
    let mut seen_ids: std::collections::HashSet<String> = std::collections::HashSet::new();

    for project_dir in project_dirs {
        let Ok(entries) = fs::read_dir(&project_dir) else {
            continue;
        };
        for entry in entries.filter_map(|entry| entry.ok()) {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("jsonl") {
                continue;
            }
            let Some(id) = path.file_stem().map(|s| s.to_string_lossy().to_string()) else {
                continue;
            };
            if !seen_ids.insert(id.clone()) {
                continue;
            }
            let Ok(metadata) = entry.metadata() else {
                continue;
            };
            if let Some(meta) = parse_session_file(id, path, &metadata) {
                sessions.push(meta);
            }
        }
    }

    sessions.sort_by(|a, b| b.modified_at_ms.cmp(&a.modified_at_ms));
    Ok(sessions)
}

/// Sidebar rows only need the title of the session they are attached to.
/// `list_claude_sessions` parses every JSONL of the project to answer that,
/// so this opens the single matching file instead.
#[tauri::command]
pub async fn get_claude_session_title(
    cwd: String,
    session_id: String,
) -> Result<Option<String>, String> {
    run_blocking("get_claude_session_title", move || {
        let started = std::time::Instant::now();
        let result = get_claude_session_title_inner(cwd, session_id);
        log_slow_scan("get_claude_session_title", started, 1);
        result
    })
    .await
}

fn get_claude_session_title_inner(
    cwd: String,
    session_id: String,
) -> Result<Option<String>, String> {
    if session_id.is_empty() || session_id.contains(['/', '\\', '.']) {
        return Ok(None);
    }
    for project_dir in project_dirs_for_cwd(&cwd)? {
        let path = project_dir.join(format!("{session_id}.jsonl"));
        let Ok(metadata) = fs::metadata(&path) else {
            continue;
        };
        let Some(scan) = scan_session(&path, &metadata, true) else {
            continue;
        };
        return Ok(scan.title.or(scan.first_user_prompt));
    }
    Ok(None)
}

#[cfg(test)]
mod tests;

#[cfg(test)]
mod scan_cache_tests;

#[cfg(test)]
mod encode_cwd_tests;

#[cfg(test)]
mod prompt_title_tests;
