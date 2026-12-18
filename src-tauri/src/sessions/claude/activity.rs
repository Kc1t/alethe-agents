//! Messages per day across the agents' session stores, for the activity heatmap.

use std::collections::HashMap;
use std::fs;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;

use super::claude_projects_dir;
use super::daily_counts::count_messages_per_day;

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

    if let Some(root) = crate::sessions::codex::codex_sessions_dir() {
        if root.is_dir() {
            let mut files = Vec::new();
            crate::sessions::codex::collect_jsonl_files(&root, &mut files);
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
    if let Some(db_path) = crate::usage::agent_cost::opencode_db_path() {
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
