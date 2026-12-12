use crate::provider_common::run_blocking;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use crate::provider_common::{file_modified_ms, provider_home_dir, provider_scope};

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
    Some(cleaned.to_string())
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

pub(crate) fn project_dirs_for_cwd(cwd: &str) -> Result<Vec<PathBuf>, String> {
    let cwd_trimmed = cwd.trim();
    if cwd_trimmed.is_empty() {
        return Ok(Vec::new());
    }
    let Some(scope) = provider_scope(cwd_trimmed, &[".claude", "projects"]) else {
        if crate::wsl::wsl_target(cwd_trimmed).is_some() {
            return Ok(Vec::new());
        }
        return Err("USERPROFILE/HOME is not set".to_string());
    };
    let encoded = encode_cwd_for_claude(&scope.match_cwd);
    Ok(matching_project_dirs(&scope.root, &encoded))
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
        let entries = match fs::read_dir(&project_dir) {
            Ok(it) => it,
            Err(_) => continue,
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
    let _ = crate::logging::record_app_event(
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
        let entries = match fs::read_dir(&project_dir) {
            Ok(it) => it,
            Err(_) => continue,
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

#[derive(Serialize)]
pub struct ActivityDay {
    /// Data UTC no formato YYYY-MM-DD
    pub date: String,

    pub count: usize,
}

#[tauri::command]
pub async fn get_claude_activity(days: usize) -> Result<Vec<ActivityDay>, String> {
    tokio::task::spawn_blocking(move || get_claude_activity_inner(days))
        .await
        .map_err(|e| e.to_string())?
}

fn get_claude_activity_inner(days: usize) -> Result<Vec<ActivityDay>, String> {
    let days = days.clamp(1, 366);
    let Some(root) = claude_projects_dir() else {
        return Ok(empty_activity_window(days));
    };
    if !root.is_dir() {
        return Ok(empty_activity_window(days));
    }

    let now = SystemTime::now();
    let window_start = now
        .checked_sub(Duration::from_secs(days as u64 * 86_400))
        .unwrap_or(UNIX_EPOCH);

    let mut counts: HashMap<String, usize> = HashMap::new();

    let project_entries = match fs::read_dir(&root) {
        Ok(it) => it,
        Err(_) => return Ok(empty_activity_window(days)),
    };

    for project_entry in project_entries.filter_map(|e| e.ok()) {
        let project_path = project_entry.path();
        if !project_path.is_dir() {
            continue;
        }
        let session_entries = match fs::read_dir(&project_path) {
            Ok(it) => it,
            Err(_) => continue,
        };
        for entry in session_entries.filter_map(|e| e.ok()) {
            let path = entry.path();
            if path.extension().and_then(|s| s.to_str()) != Some("jsonl") {
                continue;
            }

            if let Ok(metadata) = entry.metadata() {
                if let Ok(modified) = metadata.modified() {
                    if modified < window_start {
                        continue;
                    }
                }
            }
            count_messages_per_day(&path, &mut counts);
        }
    }

    Ok(build_activity_window(days, &counts))
}

#[derive(Deserialize)]
struct ActivityRecord {
    #[serde(rename = "type", default)]
    entry_type: Option<String>,
    #[serde(default)]
    timestamp: Option<String>,
}

struct CachedDailyCounts {
    len: u64,
    modified: SystemTime,
    counts: HashMap<String, usize>,
}

fn daily_counts_cache() -> &'static Mutex<HashMap<PathBuf, CachedDailyCounts>> {
    static CACHE: OnceLock<Mutex<HashMap<PathBuf, CachedDailyCounts>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

fn count_messages_per_day(path: &PathBuf, counts: &mut HashMap<String, usize>) {
    let stamp = fs::metadata(path)
        .ok()
        .and_then(|metadata| Some((metadata.len(), metadata.modified().ok()?)));

    if let Some((len, modified)) = stamp {
        if let Ok(cache) = daily_counts_cache().lock() {
            if let Some(cached) = cache.get(path) {
                if cached.len == len && cached.modified == modified {
                    merge_daily_counts(counts, &cached.counts);
                    return;
                }
            }
        }
    }

    let Some(file_counts) = parse_daily_counts(path) else {
        return;
    };
    merge_daily_counts(counts, &file_counts);

    if let Some((len, modified)) = stamp {
        if let Ok(mut cache) = daily_counts_cache().lock() {
            cache.insert(
                path.clone(),
                CachedDailyCounts {
                    len,
                    modified,
                    counts: file_counts,
                },
            );
        }
    }
}

fn merge_daily_counts(counts: &mut HashMap<String, usize>, file_counts: &HashMap<String, usize>) {
    for (date, count) in file_counts {
        *counts.entry(date.clone()).or_insert(0) += count;
    }
}

fn parse_daily_counts(path: &PathBuf) -> Option<HashMap<String, usize>> {
    let file = fs::File::open(path).ok()?;
    let reader = BufReader::new(file);
    let mut counts = HashMap::new();
    for line in reader.lines().map_while(Result::ok) {
        if line.is_empty() {
            continue;
        }
        let Ok(record) = serde_json::from_str::<ActivityRecord>(&line) else {
            continue;
        };
        let entry_type = record.entry_type.as_deref().unwrap_or("");
        if entry_type != "user" && entry_type != "assistant" {
            continue;
        }
        let Some(timestamp) = record.timestamp.as_deref() else {
            continue;
        };
        // ISO8601: "2026-05-10T14:23:45.123Z" → the first 10 chars are the UTC date
        let Some(date) = timestamp.get(..10) else {
            continue;
        };

        if date.as_bytes().get(4) != Some(&b'-') || date.as_bytes().get(7) != Some(&b'-') {
            continue;
        }
        *counts.entry(date.to_string()).or_insert(0) += 1;
    }
    Some(counts)
}

#[tauri::command]
pub async fn get_multi_agent_activity(days: usize) -> Result<Vec<ActivityDay>, String> {
    tokio::task::spawn_blocking(move || get_multi_agent_activity_inner(days))
        .await
        .map_err(|e| e.to_string())?
}

fn get_multi_agent_activity_inner(days: usize) -> Result<Vec<ActivityDay>, String> {
    let days = days.clamp(1, 366);
    let now = SystemTime::now();
    let window_start = now
        .checked_sub(Duration::from_secs(days as u64 * 86_400))
        .unwrap_or(UNIX_EPOCH);
    let window_start_ms = window_start
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);

    let mut counts: HashMap<String, usize> = HashMap::new();

    if let Some(root) = claude_projects_dir() {
        if root.is_dir() {
            if let Ok(project_entries) = fs::read_dir(&root) {
                for project_entry in project_entries.filter_map(|e| e.ok()) {
                    let project_path = project_entry.path();
                    if !project_path.is_dir() {
                        continue;
                    }
                    let Ok(session_entries) = fs::read_dir(&project_path) else {
                        continue;
                    };
                    for entry in session_entries.filter_map(|e| e.ok()) {
                        let path = entry.path();
                        if path.extension().and_then(|s| s.to_str()) != Some("jsonl") {
                            continue;
                        }
                        if let Ok(metadata) = entry.metadata() {
                            if let Ok(modified) = metadata.modified() {
                                if modified < window_start {
                                    continue;
                                }
                            }
                        }
                        count_messages_per_day(&path, &mut counts);
                    }
                }
            }
        }
    }

    if let Some(root) = crate::codex_sessions::codex_sessions_dir() {
        if root.is_dir() {
            let mut files = Vec::new();
            crate::codex_sessions::collect_jsonl_files(&root, &mut files);
            for path in files {
                let Ok(metadata) = fs::metadata(&path) else {
                    continue;
                };
                let Ok(modified) = metadata.modified() else {
                    continue;
                };
                if modified < window_start {
                    continue;
                }
                if let Ok(secs) = modified.duration_since(UNIX_EPOCH) {
                    let (y, m, d) = epoch_secs_to_ymd(secs.as_secs() as i64);
                    let date = format!("{y:04}-{m:02}-{d:02}");
                    *counts.entry(date).or_insert(0) += 1;
                }
            }
        }
    }

    // OpenCode: per message, straight from opencode.db (same granularity as Claude).
    if let Some(db_path) = crate::agent_cost::opencode_db_path() {
        if db_path.is_file() {
            if let Ok(conn) = rusqlite::Connection::open_with_flags(
                &db_path,
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY
                    | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
            ) {
                if let Ok(mut stmt) =
                    conn.prepare("SELECT time_created FROM message WHERE time_created >= ?1")
                {
                    if let Ok(mut rows) = stmt.query(rusqlite::params![window_start_ms]) {
                        while let Ok(Some(row)) = rows.next() {
                            let created_ms: i64 = row.get(0).unwrap_or(0);
                            let (y, m, d) = epoch_secs_to_ymd(created_ms / 1000);
                            let date = format!("{y:04}-{m:02}-{d:02}");
                            *counts.entry(date).or_insert(0) += 1;
                        }
                    }
                }
            }
        }
    }

    Ok(build_activity_window(days, &counts))
}

fn build_activity_window(days: usize, counts: &HashMap<String, usize>) -> Vec<ActivityDay> {
    let mut out = Vec::with_capacity(days);
    let today = today_utc_ymd();
    for i in (0..days).rev() {
        let date = days_ago_ymd(&today, i);
        let count = counts.get(&date).copied().unwrap_or(0);
        out.push(ActivityDay { date, count });
    }
    out
}

fn empty_activity_window(days: usize) -> Vec<ActivityDay> {
    let today = today_utc_ymd();
    (0..days)
        .rev()
        .map(|i| ActivityDay {
            date: days_ago_ymd(&today, i),
            count: 0,
        })
        .collect()
}

fn today_utc_ymd() -> (i64, u32, u32) {
    let secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0);
    epoch_secs_to_ymd(secs)
}

fn days_ago_ymd(today: &(i64, u32, u32), days: usize) -> String {
    let epoch_days = ymd_to_epoch_days(today.0, today.1, today.2);
    let target = epoch_days - days as i64;
    let (y, m, d) = epoch_days_to_ymd(target);
    format!("{:04}-{:02}-{:02}", y, m, d)
}

/// Converts UNIX seconds to a UTC (year, month, day) with Howard Hinnant's algorithm.
fn epoch_secs_to_ymd(secs: i64) -> (i64, u32, u32) {
    let days = secs.div_euclid(86_400);
    epoch_days_to_ymd(days)
}

fn epoch_days_to_ymd(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as u64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365; // [0, 399]
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = if mp < 10 { mp + 3 } else { mp - 9 } as u32;
    let y = if m <= 2 { y + 1 } else { y };
    (y, m, d)
}

fn ymd_to_epoch_days(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = (y - era * 400) as u64; // [0, 399]
    let m = m as u64;
    let d = d as u64;
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1; // [0, 365]
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy; // [0, 146096]
    era * 146_097 + doe as i64 - 719_468
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn read_all(input: &str) -> Vec<String> {
        let mut reader = std::io::BufReader::new(Cursor::new(input.as_bytes().to_vec()));
        let mut buf = Vec::new();
        let mut lines = Vec::new();
        while read_capped_line(&mut reader, &mut buf).unwrap() {
            lines.push(String::from_utf8_lossy(&buf).to_string());
        }
        lines
    }

    #[test]
    fn capped_line_reader_splits_on_newlines() {
        assert_eq!(read_all("a\nbb\n"), vec!["a", "bb"]);
        assert_eq!(read_all("a\nbb"), vec!["a", "bb"]);
    }

    #[test]
    fn capped_line_reader_bounds_a_giant_line() {
        let giant = "x".repeat(MAX_LINE_BYTES * 3);
        let input = format!("{giant}\ntail\n");
        let lines = read_all(&input);
        assert_eq!(lines[0].len(), MAX_LINE_BYTES);
        assert_eq!(lines[1], "tail");
    }

    #[test]
    fn record_header_reads_only_the_top_level_type() {
        let line = r#"{"parentUuid":null,"type":"user","message":{"content":[{"type":"text","text":"oi"}]}}"#;
        let header = serde_json::from_str::<RecordHeader>(line).unwrap();
        assert_eq!(header.entry_type.as_deref(), Some("user"));
        assert_eq!(first_text_block(line).as_deref(), Some("oi"));
    }
}

#[cfg(test)]
mod scan_cache_tests {
    use super::{cached_scan, scan_session};
    use std::fs;
    use std::io::Write;
    use std::path::PathBuf;

    const USER: &str = r#"{"type":"user","message":{"content":"fix the build"}}"#;
    const ASSISTANT: &str = r#"{"type":"assistant","message":{"content":"done"}}"#;
    const TITLE: &str = r#"{"type":"ai-title","aiTitle":"Fix the build"}"#;

    fn transcript(name: &str, lines: &[&str]) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alethe-scan-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join(format!("{name}.jsonl"));
        let body: String = lines.iter().map(|line| format!("{line}\n")).collect();
        fs::write(&path, body).unwrap();
        path
    }

    fn append(path: &PathBuf, text: &str) {
        let mut file = fs::OpenOptions::new().append(true).open(path).unwrap();
        file.write_all(text.as_bytes()).unwrap();
    }

    fn scan(path: &PathBuf, until_title: bool) -> super::SessionScan {
        scan_session(path, &fs::metadata(path).unwrap(), until_title).unwrap()
    }

    #[test]
    fn a_grown_transcript_is_read_from_where_the_last_scan_stopped() {
        let path = transcript("grown", &[USER, ASSISTANT]);
        let first = scan(&path, false);
        assert_eq!(first.message_count, 2);
        assert_eq!(first.first_user_prompt.as_deref(), Some("fix the build"));
        assert_eq!(first.offset, fs::metadata(&path).unwrap().len());

        append(&path, &format!("{TITLE}\n{ASSISTANT}\n"));
        let second = scan(&path, false);
        assert_eq!(second.message_count, 3);
        assert_eq!(second.title.as_deref(), Some("Fix the build"));
        assert_eq!(second.offset, fs::metadata(&path).unwrap().len());
    }

    #[test]
    fn a_line_still_being_written_counts_but_is_read_again_later() {
        let path = transcript("partial", &[USER]);
        append(&path, ASSISTANT);
        let partial = scan(&path, false);
        assert_eq!(partial.message_count, 2);
        let cached = cached_scan(&path).unwrap();
        assert_eq!(cached.message_count, 1);
        assert!(cached.offset < fs::metadata(&path).unwrap().len());

        append(&path, "\n");
        let finished = scan(&path, false);
        assert_eq!(finished.message_count, 2);
        assert_eq!(finished.offset, fs::metadata(&path).unwrap().len());
    }

    #[test]
    fn a_title_lookup_stops_at_the_title_and_a_full_scan_picks_up_from_there() {
        let path = transcript("title-first", &[TITLE, USER, ASSISTANT, USER]);
        let title_only = scan(&path, true);
        assert_eq!(title_only.title.as_deref(), Some("Fix the build"));
        assert_eq!(title_only.message_count, 0);
        assert_eq!(title_only.offset, TITLE.len() as u64 + 1);

        let full = scan(&path, false);
        assert_eq!(full.message_count, 3);
        assert_eq!(full.title.as_deref(), Some("Fix the build"));
    }

    #[test]
    fn a_transcript_that_shrank_is_scanned_again_from_the_start() {
        let path = transcript("shrank", &[USER, ASSISTANT, ASSISTANT]);
        assert_eq!(scan(&path, false).message_count, 3);
        fs::write(&path, format!("{USER}\n")).unwrap();
        assert_eq!(scan(&path, false).message_count, 1);
    }
}

#[cfg(test)]
mod encode_cwd_tests {
    use super::{encode_cwd_for_claude, matching_project_dirs, CLAUDE_DIR_NAME_LIMIT};

    #[test]
    fn folds_spaces_underscores_and_punctuation() {
        assert_eq!(
            encode_cwd_for_claude(r"D:\kauam\Documents\Github\Projects\Alethe Game"),
            "D--kauam-Documents-Github-Projects-Alethe-Game"
        );
        assert_eq!(
            encode_cwd_for_claude(r"D:\kauam\Documents\Github\Verzel\app_cartao_avenida"),
            "D--kauam-Documents-Github-Verzel-app-cartao-avenida"
        );
        assert_eq!(encode_cwd_for_claude("/srv/a@b+c#(d)"), "-srv-a-b-c--d-");
    }

    #[test]
    fn folds_one_hyphen_per_utf16_unit() {
        assert_eq!(encode_cwd_for_claude(r"C:\Users\João"), "C--Users-Jo-o");
        assert_eq!(encode_cwd_for_claude("/tmp/a😀b"), "-tmp-a--b");
    }

    #[test]
    fn keeps_the_separator_of_a_drive_or_filesystem_root() {
        assert_eq!(encode_cwd_for_claude(r"D:\"), "D--");
        assert_eq!(encode_cwd_for_claude("/"), "-");
    }

    #[test]
    fn finds_the_hashed_directory_of_an_overlong_path() {
        let root = std::env::temp_dir().join(format!(
            "alethe-claude-dirs-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let encoded = format!("-home-{}", "a".repeat(CLAUDE_DIR_NAME_LIMIT + 40));
        let stored = root.join(format!("{}-1x2y3z", &encoded[..CLAUDE_DIR_NAME_LIMIT]));
        let sibling = root.join(format!("{}b-9z", &encoded[..CLAUDE_DIR_NAME_LIMIT - 1]));
        std::fs::create_dir_all(&stored).unwrap();
        std::fs::create_dir_all(&sibling).unwrap();

        let found = matching_project_dirs(&root, &encoded);

        let _ = std::fs::remove_dir_all(&root);
        assert_eq!(found, vec![stored]);
    }

    #[test]
    fn folds_the_dot_of_a_worktree_path() {
        assert_eq!(
            encode_cwd_for_claude("/home/user/repo/.alethe/worktrees/cl-a1b2c3"),
            "-home-user-repo--alethe-worktrees-cl-a1b2c3"
        );
    }

    #[test]
    fn a_path_without_a_dot_is_unaffected() {
        assert_eq!(encode_cwd_for_claude("/home/user/repo"), "-home-user-repo");
    }

    #[test]
    fn a_guest_path_encodes_the_way_the_distro_side_claude_wrote_it() {
        assert_eq!(
            encode_cwd_for_claude("/home/dev/projects/app"),
            "-home-dev-projects-app"
        );
    }

    #[test]
    fn trailing_separator_is_dropped() {
        assert_eq!(encode_cwd_for_claude("/tmp/x/"), "-tmp-x");
        assert_eq!(
            encode_cwd_for_claude(r"C:\Users\dev\Projeto Demanda Review"),
            "C--Users-dev-Projeto-Demanda-Review"
        );
        assert_eq!(
            encode_cwd_for_claude("/home/dev/my_app ção"),
            "-home-dev-my-app---o"
        );
    }
}

#[cfg(test)]
mod prompt_title_tests {
    use super::prompt_title;

    #[test]
    fn skips_wrapped_command_noise_and_keeps_real_prompts() {
        assert_eq!(
            prompt_title("<local-command-caveat>Caveat: The command below was run directly</local-command-caveat>"),
            None
        );
        assert_eq!(
            prompt_title("<local-command-stdout>ok</local-command-stdout>"),
            None
        );
        assert_eq!(
            prompt_title("<command-name>/usage</command-name>\n<command-message>usage</command-message>\n<command-args></command-args>"),
            Some("/usage".to_string())
        );
        assert_eq!(
            prompt_title("<command-name>/review</command-name><command-args>PR 12</command-args>"),
            Some("/review PR 12".to_string())
        );
        assert_eq!(
            prompt_title("<system-reminder>ctx</system-reminder>\nFix the login form"),
            Some("Fix the login form".to_string())
        );
        assert_eq!(prompt_title("  Fix it  "), Some("Fix it".to_string()));
    }
}
