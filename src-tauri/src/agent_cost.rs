// Session cost per agent, polled by the frontend Token HUD through get_session_cost.

use serde::Serialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};

/// Anthropic pricing, checked against the current claude-api model table.
struct Pricing {
    input: f64,
    output: f64,
    cache_write_5m: f64,
    cache_write_1h: f64,
    cache_read: f64,
}

///

pub(crate) fn opencode_db_path() -> Option<PathBuf> {
    if let Some(path) = opencode_db_path_from_cli() {
        return Some(path);
    }
    opencode_db_path_fallback_guess()
}

fn opencode_db_path_from_cli() -> Option<PathBuf> {
    let binary = crate::cli_resolver::find_windows_cli_launcher("opencode")?;
    let mut cmd = std::process::Command::new(&binary);
    cmd.args(["db", "path"]);
    crate::git_control::hide_console(&mut cmd);
    let output = cmd.output().ok()?;
    if !output.status.success() {
        return None;
    }
    let raw = String::from_utf8_lossy(&output.stdout);
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let path = PathBuf::from(trimmed);
    if path.is_file() {
        Some(path)
    } else {
        None
    }
}

fn opencode_db_path_fallback_guess() -> Option<PathBuf> {
    #[cfg(target_os = "linux")]
    {
        dirs_next::data_local_dir().map(|d| d.join("opencode").join("opencode.db"))
    }
    #[cfg(not(target_os = "linux"))]
    {
        dirs_next::data_dir().map(|d| d.join("opencode").join("opencode.db"))
    }
}

///

fn pricing_for(model: &str) -> Option<Pricing> {
    let m = model.to_ascii_lowercase();

    // input, output -> derived: 5m=1.25x, 1h=2x, read=0.1x
    let base = if m.contains("opus") {
        (5.0, 25.0)
    } else if m.contains("sonnet") {
        (3.0, 15.0)
    } else if m.contains("haiku") {
        (1.0, 5.0)
    } else {
        return None;
    };
    let (input, output) = base;
    Some(Pricing {
        input,
        output,
        cache_write_5m: input * 1.25,
        cache_write_1h: input * 2.0,
        cache_read: input * 0.1,
    })
}

#[derive(Serialize, Default, Clone)]
pub struct ModelCost {
    pub model: String,
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write_5m: u64,
    pub cache_write_1h: u64,

    pub cost_usd: Option<f64>,
}

#[derive(Serialize, Default)]
pub struct SessionCost {
    pub session_id: String,
    pub agent: String,
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_write_5m: u64,
    pub cache_write_1h: u64,
    pub total_tokens: u64,

    pub cost_usd: Option<f64>,
    /// Dominant model (most output), so the HUD can show a label.
    pub model: Option<String>,
    pub by_model: Vec<ModelCost>,
}

impl ModelCost {
    fn compute_cost(&mut self) {
        if self.cost_usd.is_some() {
            return;
        }
        if let Some(p) = pricing_for(&self.model) {
            let cost = self.input as f64 / 1_000_000.0 * p.input
                + self.output as f64 / 1_000_000.0 * p.output
                + self.cache_read as f64 / 1_000_000.0 * p.cache_read
                + self.cache_write_5m as f64 / 1_000_000.0 * p.cache_write_5m
                + self.cache_write_1h as f64 / 1_000_000.0 * p.cache_write_1h;
            self.cost_usd = Some(cost);
        }
    }
}

const MAX_TRACKED_TRANSCRIPTS: usize = 256;

#[derive(Default)]
struct TranscriptTally<T> {
    offset: u64,
    totals: T,
}

type ClaudeTotals = HashMap<String, ModelCost>;

static CLAUDE_TALLIES: LazyLock<Mutex<HashMap<PathBuf, TranscriptTally<ClaudeTotals>>>> =
    LazyLock::new(Mutex::default);
static CODEX_TALLIES: LazyLock<Mutex<HashMap<PathBuf, TranscriptTally<ModelCost>>>> =
    LazyLock::new(Mutex::default);

// Transcripts are append-only JSONL, so each poll only parses the lines written since the last one.
fn tally_transcript<T: Default + Clone>(
    tallies: &Mutex<HashMap<PathBuf, TranscriptTally<T>>>,
    path: &Path,
    apply: impl FnMut(&mut T, &str),
) -> T {
    let mut tally = tallies
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .remove(path)
        .unwrap_or_default();
    read_appended_lines(path, &mut tally, apply);
    let totals = tally.totals.clone();
    let mut tallies = tallies.lock().unwrap_or_else(PoisonError::into_inner);
    if tallies.len() >= MAX_TRACKED_TRANSCRIPTS {
        tallies.clear();
    }
    tallies.insert(path.to_path_buf(), tally);
    totals
}

fn read_appended_lines<T: Default>(
    path: &Path,
    tally: &mut TranscriptTally<T>,
    mut apply: impl FnMut(&mut T, &str),
) {
    let Ok(mut file) = fs::File::open(path) else {
        *tally = TranscriptTally::default();
        return;
    };
    let len = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    if len < tally.offset {
        *tally = TranscriptTally::default();
    }
    if file.seek(SeekFrom::Start(tally.offset)).is_err() {
        return;
    }
    let mut reader = BufReader::new(file);
    let mut line = String::new();
    loop {
        line.clear();
        let Ok(read) = reader.read_line(&mut line) else {
            return;
        };
        if read == 0 || !line.ends_with('\n') {
            return;
        }
        tally.offset += read as u64;
        let trimmed = line.trim_end();
        if !trimmed.is_empty() {
            apply(&mut tally.totals, trimmed);
        }
    }
}

fn parse_claude_cost(path: &Path) -> ClaudeTotals {
    tally_transcript(&CLAUDE_TALLIES, path, add_claude_line)
}

fn add_claude_line(by_model: &mut ClaudeTotals, line: &str) {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
        return;
    };
    let Some(message) = value.get("message") else {
        return;
    };
    let Some(usage) = message.get("usage") else {
        return;
    };
    let model = message
        .get("model")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown")
        .to_string();
    let entry = by_model.entry(model.clone()).or_insert_with(|| ModelCost {
        model,
        ..Default::default()
    });
    let u = |k: &str| usage.get(k).and_then(|v| v.as_u64()).unwrap_or(0);
    entry.input += u("input_tokens");
    entry.output += u("output_tokens");
    entry.cache_read += u("cache_read_input_tokens");
    // The 5m/1h breakdown comes in cache_creation; fall back to cache_creation_input_tokens as 5m.
    let cc = usage.get("cache_creation");
    let cc5 = cc
        .and_then(|c| c.get("ephemeral_5m_input_tokens"))
        .and_then(|v| v.as_u64());
    let cc1 = cc
        .and_then(|c| c.get("ephemeral_1h_input_tokens"))
        .and_then(|v| v.as_u64());
    match (cc5, cc1) {
        (Some(a), Some(b)) => {
            entry.cache_write_5m += a;
            entry.cache_write_1h += b;
        }
        _ => {
            entry.cache_write_5m += u("cache_creation_input_tokens");
        }
    }
}

fn parse_codex_cost(path: &Path) -> ModelCost {
    let mut cost = tally_transcript(&CODEX_TALLIES, path, add_codex_line);
    cost.model = "codex".to_string();
    cost
}

fn add_codex_line(cost: &mut ModelCost, line: &str) {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(line) else {
        return;
    };
    let payload = value.get("payload");
    let is_token_count =
        payload.and_then(|p| p.get("type")).and_then(|v| v.as_str()) == Some("token_count");
    if !is_token_count {
        return;
    }
    let Some(total) = payload
        .and_then(|p| p.get("info"))
        .and_then(|i| i.get("total_token_usage"))
    else {
        return;
    };
    let u = |k: &str| total.get(k).and_then(|v| v.as_u64()).unwrap_or(0);

    cost.input = u("input_tokens");
    cost.output = u("output_tokens");
    cost.cache_read = u("cached_input_tokens");
}

static CODEX_SESSION_PATHS: LazyLock<Mutex<HashMap<String, PathBuf>>> =
    LazyLock::new(Mutex::default);

fn find_codex_session_path(session_id: &str) -> Option<PathBuf> {
    let known = CODEX_SESSION_PATHS
        .lock()
        .unwrap_or_else(PoisonError::into_inner)
        .get(session_id)
        .cloned();
    if let Some(path) = known.filter(|path| path.is_file()) {
        return Some(path);
    }
    let path = scan_codex_session_path(session_id)?;
    let mut paths = CODEX_SESSION_PATHS
        .lock()
        .unwrap_or_else(PoisonError::into_inner);
    if paths.len() >= MAX_TRACKED_TRANSCRIPTS {
        paths.clear();
    }
    paths.insert(session_id.to_string(), path.clone());
    Some(path)
}

fn scan_codex_session_path(session_id: &str) -> Option<PathBuf> {
    let root = crate::codex_sessions::codex_sessions_dir()?;
    if !root.is_dir() {
        return None;
    }
    let mut files = Vec::new();
    crate::codex_sessions::collect_jsonl_files(&root, &mut files);
    files.into_iter().find(|path| {
        crate::codex_sessions::session_meta_id(path).is_some_and(|id| id == session_id)
    })
}

#[tauri::command]
pub async fn get_session_cost(
    agent: String,
    cwd: String,
    session_id: String,
) -> Result<SessionCost, String> {
    tokio::task::spawn_blocking(move || get_session_cost_inner(agent, cwd, session_id))
        .await
        .map_err(|e| e.to_string())?
}

fn get_session_cost_inner(
    agent: String,
    cwd: String,
    session_id: String,
) -> Result<SessionCost, String> {
    let by_model: Vec<ModelCost> = match agent.as_str() {
        "codex" => {
            let Some(path) = find_codex_session_path(&session_id) else {
                return Err(format!("codex session {session_id} not found"));
            };
            vec![parse_codex_cost(&path)]
        }
        "claude" => {
            let dirs = crate::claude_sessions::project_dirs_for_cwd(&cwd)?;
            let mut path: Option<PathBuf> = None;
            for dir in dirs {
                let candidate = dir.join(format!("{session_id}.jsonl"));
                if candidate.is_file() {
                    path = Some(candidate);
                    break;
                }
            }
            let Some(path) = path else {
                return Err(format!("claude session {session_id} not found"));
            };
            parse_claude_cost(&path).into_values().collect()
        }
        "opencode" => {
            let db_path =
                opencode_db_path().ok_or_else(|| "OpenCode database path not found".to_string())?;
            if !db_path.is_file() {
                return Err(format!("OpenCode database not found at: {db_path:?}"));
            }

            let conn = rusqlite::Connection::open_with_flags(
                &db_path,
                rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY
                    | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
            )
            .map_err(|e| format!("failed to open OpenCode database: {e}"))?;

            let mut stmt = conn
                .prepare(
                    "SELECT model, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write, cost FROM session WHERE id = ?1",
                )
                .map_err(|e| format!("failed to prepare query: {e}"))?;

            let mut rows = stmt
                .query(rusqlite::params![session_id])
                .map_err(|e| format!("failed to run query: {e}"))?;

            let mut result_by_model = Vec::new();
            if let Some(row) = rows
                .next()
                .map_err(|e| format!("failed to read row: {e}"))?
            {
                let model_raw: String = row.get(0).unwrap_or_default();
                let tokens_input: u64 = row.get(1).unwrap_or(0);
                let tokens_output: u64 = row.get(2).unwrap_or(0);
                let tokens_cache_read: u64 = row.get(3).unwrap_or(0);
                let tokens_cache_write: u64 = row.get(4).unwrap_or(0);
                let cost: f64 = row.get(5).unwrap_or(0.0);

                let model_name =
                    if let Ok(v) = serde_json::from_str::<serde_json::Value>(&model_raw) {
                        v.get("id")
                            .and_then(|id| id.as_str())
                            .unwrap_or(&model_raw)
                            .to_string()
                    } else {
                        model_raw
                    };

                result_by_model.push(ModelCost {
                    model: model_name,
                    input: tokens_input,
                    output: tokens_output,
                    cache_read: tokens_cache_read,
                    cache_write_5m: tokens_cache_write,
                    cost_usd: Some(cost),
                    ..Default::default()
                });
            }
            result_by_model
        }
        other => return Err(format!("agent has no supported cost source: {other}")),
    };

    Ok(aggregate(agent, session_id, by_model))
}

#[tauri::command]
pub async fn get_transcript_cost(
    path: String,
    agent: Option<String>,
) -> Result<SessionCost, String> {
    tokio::task::spawn_blocking(move || get_transcript_cost_inner(path, agent))
        .await
        .map_err(|e| e.to_string())?
}

fn get_transcript_cost_inner(path: String, agent: Option<String>) -> Result<SessionCost, String> {
    let pb = PathBuf::from(&path);
    if !pb.is_file() {
        return Err(format!("transcript not found: {path}"));
    }
    let agent = agent.unwrap_or_else(|| "claude".to_string());
    let by_model: Vec<ModelCost> = match agent.as_str() {
        "claude" => parse_claude_cost(&pb).into_values().collect(),
        "codex" => vec![parse_codex_cost(&pb)],
        other => return Err(format!("unsupported agent transcript cost: {other}")),
    };
    Ok(aggregate(agent, path, by_model))
}

/// Totals the per-model costs and picks the dominant model by output.
fn aggregate(agent: String, session_id: String, mut by_model: Vec<ModelCost>) -> SessionCost {
    for mc in &mut by_model {
        mc.compute_cost();
    }

    let mut total = SessionCost {
        session_id,
        agent,
        ..Default::default()
    };
    let mut any_cost = false;
    let mut dominant: Option<(u64, String)> = None;
    for mc in &by_model {
        total.input += mc.input;
        total.output += mc.output;
        total.cache_read += mc.cache_read;
        total.cache_write_5m += mc.cache_write_5m;
        total.cache_write_1h += mc.cache_write_1h;
        if let Some(c) = mc.cost_usd {
            any_cost = true;
            total.cost_usd = Some(total.cost_usd.unwrap_or(0.0) + c);
        }
        let by_output = dominant
            .as_ref()
            .map(|(o, _)| mc.output > *o)
            .unwrap_or(true);
        if by_output {
            dominant = Some((mc.output, mc.model.clone()));
        }
    }
    if !any_cost {
        total.cost_usd = None;
    }
    total.total_tokens =
        total.input + total.output + total.cache_read + total.cache_write_5m + total.cache_write_1h;
    total.model = dominant.map(|(_, m)| m);
    total.by_model = by_model;
    total
}

#[derive(Serialize)]
pub struct ModelRate {
    pub family: String,
    pub input: f64,
    pub output: f64,
    pub cache_write_5m: f64,
    pub cache_write_1h: f64,
    pub cache_read: f64,
}

#[tauri::command]
pub fn get_model_pricing() -> Vec<ModelRate> {
    ["opus", "sonnet", "haiku"]
        .iter()
        .filter_map(|family| {
            pricing_for(family).map(|p| ModelRate {
                family: (*family).to_string(),
                input: p.input,
                output: p.output,
                cache_write_5m: p.cache_write_5m,
                cache_write_1h: p.cache_write_1h,
                cache_read: p.cache_read,
            })
        })
        .collect()
}

#[derive(Serialize, Default)]
pub struct OpenCodeUsageSummary {
    pub cost_usd: f64,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub session_count: u32,
    pub by_model: Vec<ModelCost>,
}

#[tauri::command]
pub async fn get_opencode_usage_summary(hours: u32) -> Result<OpenCodeUsageSummary, String> {
    tokio::task::spawn_blocking(move || get_opencode_usage_summary_inner(hours))
        .await
        .map_err(|e| e.to_string())?
}

fn get_opencode_usage_summary_inner(hours: u32) -> Result<OpenCodeUsageSummary, String> {
    let db_path =
        opencode_db_path().ok_or_else(|| "OpenCode database path not found".to_string())?;
    if !db_path.is_file() {
        return Ok(OpenCodeUsageSummary::default());
    }

    let conn = rusqlite::Connection::open_with_flags(
        &db_path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .map_err(|e| format!("failed to open OpenCode database: {e}"))?;

    let now_ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0);
    let since_ms = now_ms - (hours as i64) * 3_600_000;

    let mut stmt = conn
        .prepare(
            "SELECT model, cost, tokens_input, tokens_output, tokens_cache_read, tokens_cache_write \
             FROM session WHERE time_updated >= ?1",
        )
        .map_err(|e| format!("failed to prepare query: {e}"))?;

    let mut rows = stmt
        .query(rusqlite::params![since_ms])
        .map_err(|e| format!("failed to run query: {e}"))?;

    let mut by_model: std::collections::HashMap<String, ModelCost> =
        std::collections::HashMap::new();
    let mut session_count = 0u32;
    while let Some(row) = rows
        .next()
        .map_err(|e| format!("failed to read row: {e}"))?
    {
        let model_raw: String = row.get(0).unwrap_or_default();
        let cost: f64 = row.get(1).unwrap_or(0.0);
        let tokens_input: u64 = row.get(2).unwrap_or(0);
        let tokens_output: u64 = row.get(3).unwrap_or(0);
        let tokens_cache_read: u64 = row.get(4).unwrap_or(0);
        let tokens_cache_write: u64 = row.get(5).unwrap_or(0);

        let model_name = if let Ok(v) = serde_json::from_str::<serde_json::Value>(&model_raw) {
            v.get("id")
                .and_then(|id| id.as_str())
                .unwrap_or(&model_raw)
                .to_string()
        } else {
            model_raw
        };
        if model_name.is_empty() {
            continue;
        }

        session_count += 1;
        let entry = by_model
            .entry(model_name.clone())
            .or_insert_with(|| ModelCost {
                model: model_name,
                cost_usd: Some(0.0),
                ..Default::default()
            });
        entry.input += tokens_input;
        entry.output += tokens_output;
        entry.cache_read += tokens_cache_read;
        entry.cache_write_5m += tokens_cache_write;
        entry.cost_usd = Some(entry.cost_usd.unwrap_or(0.0) + cost);
    }

    let mut by_model: Vec<ModelCost> = by_model.into_values().collect();
    by_model.sort_by(|a, b| {
        b.cost_usd
            .partial_cmp(&a.cost_usd)
            .unwrap_or(std::cmp::Ordering::Equal)
    });

    let cost_usd = by_model.iter().filter_map(|m| m.cost_usd).sum();
    let input_tokens = by_model.iter().map(|m| m.input).sum();
    let output_tokens = by_model.iter().map(|m| m.output).sum();

    Ok(OpenCodeUsageSummary {
        cost_usd,
        input_tokens,
        output_tokens,
        session_count,
        by_model,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_transcript(name: &str) -> PathBuf {
        std::env::temp_dir().join(format!("alethe-cost-{name}-{}.jsonl", nanoid::nanoid!(8)))
    }

    fn claude_usage_line(model: &str, input: u64, output: u64) -> String {
        format!(
            "{{\"message\":{{\"model\":\"{model}\",\"usage\":{{\"input_tokens\":{input},\"output_tokens\":{output}}}}}}}\n"
        )
    }

    #[test]
    fn claude_cost_counts_appended_lines_once_across_polls() {
        let path = temp_transcript("claude-append");
        fs::write(&path, claude_usage_line("claude-opus-4-8", 10, 5)).unwrap();
        assert_eq!(parse_claude_cost(&path)["claude-opus-4-8"].input, 10);

        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        std::io::Write::write_all(
            &mut file,
            claude_usage_line("claude-opus-4-8", 7, 3).as_bytes(),
        )
        .unwrap();
        drop(file);
        let first = parse_claude_cost(&path);
        let second = parse_claude_cost(&path);
        fs::remove_file(&path).unwrap();

        assert_eq!(first["claude-opus-4-8"].input, 17);
        assert_eq!(second["claude-opus-4-8"].input, 17);
        assert_eq!(second["claude-opus-4-8"].output, 8);
    }

    #[test]
    fn claude_cost_waits_for_a_partial_line_to_finish() {
        let path = temp_transcript("claude-partial");
        let line = claude_usage_line("claude-sonnet-4-6", 4, 2);
        let (head, tail) = line.split_at(20);
        fs::write(&path, head).unwrap();
        assert!(parse_claude_cost(&path).is_empty());

        fs::write(&path, format!("{head}{tail}")).unwrap();
        let totals = parse_claude_cost(&path);
        fs::remove_file(&path).unwrap();

        assert_eq!(totals["claude-sonnet-4-6"].input, 4);
    }

    #[test]
    fn claude_cost_restarts_when_the_transcript_shrinks() {
        let path = temp_transcript("claude-shrink");
        let two = format!(
            "{}{}",
            claude_usage_line("claude-opus-4-8", 10, 1),
            claude_usage_line("claude-opus-4-8", 10, 1)
        );
        fs::write(&path, two).unwrap();
        assert_eq!(parse_claude_cost(&path)["claude-opus-4-8"].input, 20);

        fs::write(&path, claude_usage_line("claude-opus-4-8", 3, 1)).unwrap();
        let totals = parse_claude_cost(&path);
        fs::remove_file(&path).unwrap();

        assert_eq!(totals["claude-opus-4-8"].input, 3);
    }

    #[test]
    fn codex_cost_keeps_the_latest_total_and_labels_missing_files() {
        let path = temp_transcript("codex");
        let token_count = |input: u64| {
            format!(
                "{{\"payload\":{{\"type\":\"token_count\",\"info\":{{\"total_token_usage\":{{\"input_tokens\":{input},\"output_tokens\":1}}}}}}}}\n"
            )
        };
        fs::write(&path, token_count(5)).unwrap();
        assert_eq!(parse_codex_cost(&path).input, 5);
        let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
        std::io::Write::write_all(&mut file, token_count(9).as_bytes()).unwrap();
        drop(file);
        let cost = parse_codex_cost(&path);
        fs::remove_file(&path).unwrap();

        assert_eq!(cost.input, 9);
        assert_eq!(cost.model, "codex");
        assert_eq!(parse_codex_cost(&path).model, "codex");
        assert_eq!(parse_codex_cost(&path).input, 0);
    }

    #[test]
    fn pricing_for_still_resolves_claude_families_after_opencode_table_removal() {
        assert!(pricing_for("claude-opus-4-8").is_some());
        assert!(pricing_for("claude-sonnet-4-6").is_some());
        assert!(pricing_for("claude-haiku-4-5").is_some());

        assert!(pricing_for("deepseek-v4-flash-free").is_none());
    }

    #[test]
    fn compute_cost_never_overwrites_a_pre_set_cost_from_the_opencode_db() {
        // Mirrors the opencode branch of get_session_cost_inner, which presets the cost.
        let mut mc = ModelCost {
            model: "deepseek-v4-flash".to_string(),
            input: 1000,
            output: 500,
            cost_usd: Some(0.0123),
            ..Default::default()
        };
        mc.compute_cost();
        assert_eq!(mc.cost_usd, Some(0.0123));
    }

    #[test]
    fn compute_cost_fills_in_claude_pricing_when_none_was_set() {
        let mut mc = ModelCost {
            model: "claude-opus-4-8".to_string(),
            input: 1_000_000,
            output: 0,
            ..Default::default()
        };
        mc.compute_cost();
        assert_eq!(mc.cost_usd, Some(5.0));
    }
}
