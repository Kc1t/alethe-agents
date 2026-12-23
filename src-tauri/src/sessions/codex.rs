use crate::agents::provider_common::run_blocking;
use serde::de::IgnoredAny;
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};

use crate::agents::provider_common::{
    file_modified_ms, normalize_cwd, provider_home_dir, provider_scope, ProviderScope,
};
use crate::orchestrator_core::workspace::without_signature;
use crate::sessions::claude::{read_capped_line, truncate_chars};

#[derive(Serialize)]
pub struct CodexSessionSnapshot {
    pub id: String,
    pub cwd: String,
    pub modified_at_ms: u128,
    pub size_bytes: u64,
    pub source: Option<String>,
    pub started_at: Option<String>,
}

pub(crate) fn codex_sessions_dir() -> Option<PathBuf> {
    provider_home_dir(&[".codex", "sessions"])
}

pub(crate) fn collect_jsonl_files(dir: &Path, out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(|entry| entry.ok()) {
        let path = entry.path();
        if path.is_dir() {
            collect_jsonl_files(&path, out);
        } else if path.extension().and_then(|s| s.to_str()) == Some("jsonl") {
            out.push(path);
        }
    }
}

#[derive(Clone, Debug, PartialEq)]
pub(crate) struct CodexSessionMeta {
    pub id: String,
    pub cwd: String,
    pub source: Option<String>,
    /// A thread another session started, such as the reviewer of its approvals. It writes its file
    /// next to that of the session, in the same folder and second, but nobody talks to it.
    pub is_subagent: bool,
    pub started_at: Option<String>,
}

/// Only the fields read from a rollout's first line. That line carries the session's whole
/// instructions, so deserializing it into this instead of a `Value` tree skips building them.
#[derive(Deserialize)]
struct SessionMetaLine {
    #[serde(rename = "type")]
    kind: String,
    payload: Option<SessionMetaPayload>,
}

#[derive(Deserialize)]
struct SessionMetaPayload {
    id: Option<String>,
    cwd: Option<String>,
    source: Option<SessionSource>,
    originator: Option<String>,
    timestamp: Option<String>,
}

/// The program a person types in when Codex runs in a terminal.
const TERMINAL_ORIGINATOR: &str = "codex-tui";
const TERMINAL_SOURCE: &str = "cli";

#[derive(Deserialize)]
#[serde(untagged)]
enum SessionSource {
    /// Where a person started it, such as `cli`.
    Surface(String),
    Subagent {
        #[serde(rename = "subagent")]
        _thread: IgnoredAny,
    },
    Other(IgnoredAny),
}

fn parse_session_meta(first_line: &str) -> Option<CodexSessionMeta> {
    let line = serde_json::from_str::<SessionMetaLine>(first_line).ok()?;
    if line.kind != "session_meta" {
        return None;
    }
    let payload = line.payload?;
    let is_subagent = matches!(payload.source, Some(SessionSource::Subagent { .. }));
    Some(CodexSessionMeta {
        id: payload.id?,
        cwd: payload.cwd?,
        source: match payload.source {
            // Codex may hand a terminal's session to its background service, which signs it with
            // its own source (`vscode`). Only the originator still tells where it was started.
            Some(SessionSource::Surface(_))
                if payload.originator.as_deref() == Some(TERMINAL_ORIGINATOR) =>
            {
                Some(TERMINAL_SOURCE.to_string())
            }
            Some(SessionSource::Surface(name)) => Some(name),
            _ => None,
        },
        is_subagent,
        started_at: payload.timestamp,
    })
}

fn read_session_meta(path: &Path) -> Option<CodexSessionMeta> {
    let file = fs::File::open(path).ok()?;
    let mut reader = BufReader::new(file);
    let mut first_line = String::new();
    reader.read_line(&mut first_line).ok()?;
    if first_line.trim().is_empty() {
        return None;
    }
    parse_session_meta(&first_line)
}

const MAX_INDEXED_ROLLOUTS: usize = 4096;

/// Process-wide index of Codex rollouts: path to the session its first line describes. A rollout's
/// first line never changes once written, so each file is opened and parsed once per run instead of
/// on every launch check, title poll and cost refresh. The session watcher feeds new rollouts in.
#[derive(Default)]
struct CodexSessionIndex {
    by_path: BTreeMap<PathBuf, CodexSessionMeta>,
}

impl CodexSessionIndex {
    // Rollout paths sort by start time (`<year>/<month>/<day>/rollout-<timestamp>-<id>`).
    fn insert(&mut self, path: &Path, meta: CodexSessionMeta) {
        self.by_path.insert(path.to_path_buf(), meta);
        if self.by_path.len() > MAX_INDEXED_ROLLOUTS {
            self.by_path.pop_first();
        }
    }

    fn path_of(&self, session_id: &str) -> Option<PathBuf> {
        self.by_path
            .iter()
            .rev()
            .find(|(_, meta)| meta.id == session_id)
            .map(|(path, _)| path.clone())
    }

    fn remove(&mut self, path: &Path) {
        self.by_path.remove(path);
    }

    /// Drops the rollouts under `root` that a full walk of it no longer found.
    fn retain_under(&mut self, root: &Path, present: &HashSet<&Path>) {
        self.by_path
            .retain(|path, _| !path.starts_with(root) || present.contains(path.as_path()));
    }
}

static CODEX_SESSION_INDEX: LazyLock<Mutex<CodexSessionIndex>> = LazyLock::new(Mutex::default);

fn session_index() -> std::sync::MutexGuard<'static, CodexSessionIndex> {
    CODEX_SESSION_INDEX
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
}

/// The session a rollout belongs to, from the index or, the first time, from its first line. A
/// file whose first line is still being written is not remembered, so the next call retries it.
pub(crate) fn session_meta(path: &Path) -> Option<CodexSessionMeta> {
    if let Some(meta) = session_index().by_path.get(path) {
        return Some(meta.clone());
    }
    let meta = read_session_meta(path)?;
    session_index().insert(path, meta.clone());
    Some(meta)
}

/// Like `session_meta`, but only for what a person can see and continue.
pub(crate) fn conversation_meta(path: &Path) -> Option<CodexSessionMeta> {
    session_meta(path).filter(|meta| !meta.is_subagent)
}

fn snapshot_from(meta: CodexSessionMeta, metadata: &fs::Metadata) -> CodexSessionSnapshot {
    CodexSessionSnapshot {
        id: meta.id,
        cwd: meta.cwd,
        modified_at_ms: file_modified_ms(metadata),
        size_bytes: metadata.len(),
        source: meta.source,
        started_at: meta.started_at,
    }
}

pub(crate) fn parse_codex_session(
    path: &Path,
    metadata: &fs::Metadata,
) -> Option<CodexSessionSnapshot> {
    conversation_meta(path).map(|meta| snapshot_from(meta, metadata))
}

#[tauri::command]
pub async fn snapshot_codex_sessions(cwd: String) -> Result<Vec<CodexSessionSnapshot>, String> {
    run_blocking("snapshot_codex_sessions", move || {
        snapshot_codex_sessions_inner(cwd)
    })
    .await
}

fn snapshot_codex_sessions_inner(cwd: String) -> Result<Vec<CodexSessionSnapshot>, String> {
    if normalize_cwd(&cwd).is_empty() {
        return Ok(Vec::new());
    }

    let Some(scope) = provider_scope(&cwd, &[".codex", "sessions"]) else {
        if crate::system::wsl::wsl_target(&cwd).is_some() {
            return Ok(Vec::new());
        }
        return Err("USERPROFILE/HOME is not set".to_string());
    };
    Ok(conversations_in(&scope))
}

fn conversations_in(scope: &ProviderScope) -> Vec<CodexSessionSnapshot> {
    let target_cwds = scope.match_keys();
    if !scope.root.is_dir() {
        return Vec::new();
    }

    let mut files = Vec::new();
    collect_jsonl_files(&scope.root, &mut files);
    {
        let present: HashSet<&Path> = files.iter().map(PathBuf::as_path).collect();
        session_index().retain_under(&scope.root, &present);
    }

    let mut sessions = Vec::new();
    let mut seen_ids = HashSet::new();
    for path in files {
        let Some(meta) = conversation_meta(&path) else {
            continue;
        };
        if !target_cwds.contains(&scope.normalize(&meta.cwd)) || !seen_ids.insert(meta.id.clone()) {
            continue;
        }
        let Ok(metadata) = fs::metadata(&path) else {
            continue;
        };
        sessions.push(snapshot_from(meta, &metadata));
    }

    sessions.sort_by(|a, b| b.modified_at_ms.cmp(&a.modified_at_ms));
    sessions
}

fn is_rollout_of(path: &Path, session_id: &str) -> bool {
    path.file_name()
        .and_then(|n| n.to_str())
        .and_then(|n| n.strip_suffix(".jsonl"))
        .is_some_and(|stem| stem.ends_with(session_id))
}

/// Codex has no equivalent of Claude's generated `ai-title`, and its session
/// files are laid out under `sessions/<year>/<month>/<day>/`, not per-project
/// like Claude's, so the id can't be turned into a path directly. The index is
/// asked first; otherwise the file name carries the session id as its trailing
/// UUID (`rollout-<timestamp>-<id>.jsonl`), so a name match avoids opening every
/// file. Only a rollout named some other way falls back to reading first lines.
pub(crate) fn find_codex_session_file(session_id: &str) -> Option<PathBuf> {
    if session_id.is_empty() {
        return None;
    }
    let known = session_index().path_of(session_id);
    if let Some(path) = known {
        if path.is_file() {
            return Some(path);
        }
        session_index().remove(&path);
    }
    let root = codex_sessions_dir()?;
    if !root.is_dir() {
        return None;
    }
    let mut files = Vec::new();
    collect_jsonl_files(&root, &mut files);
    if let Some(path) = files.iter().find(|path| is_rollout_of(path, session_id)) {
        // Indexes it by the way, when its first line is complete.
        let _ = session_meta(path);
        return Some(path.clone());
    }
    files
        .into_iter()
        .find(|path| session_meta(path).is_some_and(|meta| meta.id == session_id))
}

const AGENTS_INSTRUCTIONS_HEADER: &str = "# AGENTS.md instructions";

/// Only the first genuine user turn: the file also carries the framework's
/// own injected messages (permissions/collaboration-mode/environment-context
/// blocks and the AGENTS.md instructions), which are also `role: "user"`, so
/// those are skipped in favor of the first line that isn't.
fn codex_first_user_text(line: &str) -> Option<String> {
    let value = serde_json::from_str::<serde_json::Value>(line).ok()?;
    if value.get("type").and_then(|v| v.as_str()) != Some("response_item") {
        return None;
    }
    let payload = value.get("payload")?;
    if payload.get("type").and_then(|v| v.as_str()) != Some("message")
        || payload.get("role").and_then(|v| v.as_str()) != Some("user")
    {
        return None;
    }
    payload
        .get("content")?
        .as_array()?
        .iter()
        .find_map(|block| {
            let text = block.get("text").and_then(|v| v.as_str())?.trim();
            if text.is_empty()
                || text.starts_with('<')
                || text.starts_with(AGENTS_INSTRUCTIONS_HEADER)
            {
                None
            } else {
                Some(without_signature(text).to_string())
            }
        })
}

const MAX_TITLE_SCAN_LINES: usize = 200;

fn get_codex_session_title_inner(session_id: String) -> Result<Option<String>, String> {
    if session_id.is_empty() || session_id.contains(['/', '\\']) {
        return Ok(None);
    }
    let Some(path) = find_codex_session_file(&session_id) else {
        return Ok(None);
    };
    let Ok(file) = fs::File::open(&path) else {
        return Ok(None);
    };
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut buf: Vec<u8> = Vec::with_capacity(8 * 1024);
    let mut scanned = 0usize;
    while read_capped_line(&mut reader, &mut buf).unwrap_or(false) {
        scanned += 1;
        if scanned > MAX_TITLE_SCAN_LINES {
            break;
        }
        if buf.is_empty() {
            continue;
        }
        let Ok(line) = std::str::from_utf8(&buf) else {
            continue;
        };
        if let Some(text) = codex_first_user_text(line) {
            return Ok(Some(truncate_chars(&text, 240)));
        }
    }
    Ok(None)
}

/// Mirrors `get_claude_session_title`: a pane header only needs the title of
/// the one session it is attached to.
#[tauri::command]
pub async fn get_codex_session_title(session_id: String) -> Result<Option<String>, String> {
    run_blocking("get_codex_session_title", move || {
        get_codex_session_title_inner(session_id)
    })
    .await
}

#[cfg(test)]
mod session_meta_tests {
    use super::parse_session_meta;

    #[test]
    fn reads_the_launch_surface_and_start_time_of_an_interactive_session() {
        let line = r#"{"timestamp":"2026-10-07T12:00:01.000Z","type":"session_meta","payload":{"id":"abc","timestamp":"2026-10-07T12:00:00.000Z","cwd":"D:\\repo","originator":"codex-tui","source":"cli"}}"#;
        let meta = parse_session_meta(line).expect("session_meta line");

        assert_eq!(meta.id, "abc");
        assert_eq!(meta.cwd, r"D:\repo");
        assert_eq!(meta.source.as_deref(), Some("cli"));
        assert!(!meta.is_subagent);
        assert_eq!(meta.started_at.as_deref(), Some("2026-10-07T12:00:00.000Z"));
    }

    #[test]
    fn a_terminal_session_run_by_the_codex_service_still_comes_from_the_terminal() {
        let source_of = |originator: &str| {
            let line = format!(
                r#"{{"type":"session_meta","payload":{{"id":"abc","cwd":"/work/shop","originator":"{originator}","source":"vscode"}}}}"#
            );
            parse_session_meta(&line).expect("session_meta line").source
        };

        assert_eq!(source_of("codex-tui").as_deref(), Some("cli"));
        assert_eq!(source_of("codex_vscode").as_deref(), Some("vscode"));
        assert_eq!(source_of("alethe-orchestrator").as_deref(), Some("vscode"));
    }

    #[test]
    fn a_subagent_thread_has_no_launch_surface() {
        let line = r#"{"type":"session_meta","payload":{"id":"abc","cwd":"D:\\repo","originator":"codex-tui","source":{"subagent":{"thread_spawn":{}}}}}"#;
        let meta = parse_session_meta(line).expect("session_meta line");

        assert_eq!(meta.source, None);
        assert!(meta.is_subagent);
        assert_eq!(meta.started_at, None);
    }

    #[test]
    fn rejects_a_line_that_is_not_session_meta() {
        assert!(parse_session_meta(r#"{"type":"event_msg","payload":{}}"#).is_none());
        assert!(parse_session_meta(r#"{"type":"session_meta","payl"#).is_none());
    }
}

#[cfg(test)]
mod conversation_tests {
    use super::conversations_in;
    use crate::agents::provider_common::provider_scope_from;
    use std::fs;

    #[test]
    fn the_reviewer_of_a_session_is_not_a_conversation_of_the_folder() {
        let home = std::env::temp_dir().join(format!("alethe-codex-{}", nanoid::nanoid!(8)));
        let day = home.join("sessions/2026/12/22");
        fs::create_dir_all(&day).expect("a temporary folder");
        for (id, source) in [
            ("main", r#""cli""#),
            ("review", r#"{"subagent":{"other":"guardian"}}"#),
        ] {
            let line = format!(
                r#"{{"type":"session_meta","payload":{{"id":"{id}","timestamp":"2026-12-22T10:00:00.000Z","cwd":"/work/shop","parent_thread_id":null,"source":{source}}}}}"#
            );
            let file = day.join(format!("rollout-2026-12-22T10-00-00-{id}.jsonl"));
            fs::write(file, format!("{line}\n")).expect("a rollout");
        }

        let scope = provider_scope_from("/work/shop", Some(&home), None, None, &["sessions"]);
        let found = conversations_in(&scope.expect("a scope"));
        let ids: Vec<&str> = found.iter().map(|session| session.id.as_str()).collect();
        assert_eq!(ids, ["main"]);
        let _ = fs::remove_dir_all(&home);
    }
}

#[cfg(test)]
mod index_tests {
    use super::{is_rollout_of, CodexSessionIndex, CodexSessionMeta, MAX_INDEXED_ROLLOUTS};
    use std::collections::HashSet;
    use std::path::{Path, PathBuf};

    fn meta(id: &str) -> CodexSessionMeta {
        CodexSessionMeta {
            id: id.to_string(),
            cwd: "/repo".to_string(),
            source: Some("cli".to_string()),
            is_subagent: false,
            started_at: None,
        }
    }

    #[test]
    fn a_rollout_is_named_after_its_session() {
        let path = Path::new("/s/2026/12/12/rollout-2026-12-12T04-00-00-019b-abc.jsonl");
        assert!(is_rollout_of(path, "019b-abc"));
        assert!(!is_rollout_of(path, "019b-abd"));
        assert!(!is_rollout_of(Path::new("/s/019b-abc.json"), "019b-abc"));
    }

    #[test]
    fn finds_a_session_by_id_and_forgets_it_with_its_file() {
        let mut index = CodexSessionIndex::default();
        let path = PathBuf::from("/s/a/rollout-1-abc.jsonl");
        index.insert(&path, meta("abc"));
        assert_eq!(index.path_of("abc"), Some(path.clone()));

        index.remove(&path);
        assert_eq!(index.path_of("abc"), None);
        assert!(index.by_path.is_empty());
    }

    #[test]
    fn a_walk_drops_only_the_missing_rollouts_under_its_root() {
        let mut index = CodexSessionIndex::default();
        let kept = PathBuf::from("/s/a/rollout-1-kept.jsonl");
        let deleted = PathBuf::from("/s/a/rollout-2-deleted.jsonl");
        let elsewhere = PathBuf::from("/wsl/s/rollout-3-other.jsonl");
        index.insert(&kept, meta("kept"));
        index.insert(&deleted, meta("deleted"));
        index.insert(&elsewhere, meta("other"));

        let present: HashSet<&Path> = [kept.as_path()].into_iter().collect();
        index.retain_under(Path::new("/s"), &present);

        assert!(index.by_path.contains_key(&kept));
        assert!(!index.by_path.contains_key(&deleted));
        assert!(index.by_path.contains_key(&elsewhere));
        assert_eq!(index.path_of("deleted"), None);
    }

    #[test]
    fn a_resumed_session_keeps_the_newest_rollout_when_an_older_one_is_removed() {
        let mut index = CodexSessionIndex::default();
        let old = PathBuf::from("/s/a/rollout-1-abc.jsonl");
        let new = PathBuf::from("/s/b/rollout-2-abc.jsonl");
        index.insert(&new, meta("abc"));
        index.insert(&old, meta("abc"));
        assert_eq!(index.path_of("abc"), Some(new.clone()));
        index.remove(&old);
        assert_eq!(index.path_of("abc"), Some(new));
    }

    #[test]
    fn a_full_index_drops_its_oldest_rollout() {
        let mut index = CodexSessionIndex::default();
        let rollout = |n: usize| PathBuf::from(format!("/s/rollout-{n:05}-id{n}.jsonl"));
        for n in 0..=MAX_INDEXED_ROLLOUTS {
            index.insert(&rollout(n), meta(&format!("id{n}")));
        }
        assert_eq!(index.by_path.len(), MAX_INDEXED_ROLLOUTS);
        assert_eq!(index.path_of("id0"), None);
        assert_eq!(
            index.path_of(&format!("id{MAX_INDEXED_ROLLOUTS}")),
            Some(rollout(MAX_INDEXED_ROLLOUTS))
        );
    }
}

#[cfg(test)]
mod title_tests {
    use super::codex_first_user_text;

    #[test]
    fn skips_injected_environment_context_and_finds_the_real_prompt() {
        let env_context = r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"<environment_context>\n  <cwd>C:\\Users\\kauam</cwd>\n</environment_context>"}]}}"#;
        let real_prompt = r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"oi"}]}}"#;
        assert_eq!(codex_first_user_text(env_context), None);
        assert_eq!(codex_first_user_text(real_prompt).as_deref(), Some("oi"));
        let signed =
            real_prompt.replace("oi", r"oi\n\n[Sent through Alethe by an agent in a chat.]");
        assert_eq!(codex_first_user_text(&signed).as_deref(), Some("oi"));
    }

    #[test]
    fn skips_injected_agents_md_instructions() {
        let agents_md = r##"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# AGENTS.md instructions for D:\\repo\n\n<INSTRUCTIONS>\nUse pnpm.\n</INSTRUCTIONS>"}]}}"##;
        assert_eq!(codex_first_user_text(agents_md), None);
    }

    #[test]
    fn ignores_developer_and_assistant_records() {
        let developer = r#"{"type":"response_item","payload":{"type":"message","role":"developer","content":[{"type":"input_text","text":"some instructions"}]}}"#;
        let assistant = r#"{"type":"response_item","payload":{"type":"message","role":"assistant","content":[{"type":"output_text","text":"hi there"}]}}"#;
        let other_record = r#"{"type":"event_msg","payload":{"type":"task_started"}}"#;
        assert_eq!(codex_first_user_text(developer), None);
        assert_eq!(codex_first_user_text(assistant), None);
        assert_eq!(codex_first_user_text(other_record), None);
    }
}
