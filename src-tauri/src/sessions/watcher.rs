// Best-effort: a missing session directory is retried, since the CLI creates it on first use.

use chrono::{Datelike, Days, NaiveDate};
use notify::{Config, EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashSet;
use std::path::{Component, Path, PathBuf};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

use crate::sessions::codex::{collect_jsonl_files, parse_codex_session};

const WATCH_RETRY: Duration = Duration::from_secs(30);
/// Codex files each rollout under `sessions/YYYY/MM/DD/`, named for the local day it started.
/// Day folders this many days before today (UTC) only hold rollouts from before the watcher
/// started, so they are neither listed at startup nor announced later. The margin covers the
/// gap between UTC and the local day Codex uses.
const SEED_MARGIN_DAYS: u64 = 2;

/// The first day whose rollout folder is still listed at startup.
fn seed_cutoff(now: SystemTime) -> NaiveDate {
    let days = now
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs() / 86_400);
    NaiveDate::from_ymd_opt(1970, 1, 1)
        .and_then(|epoch| epoch.checked_add_days(Days::new(days)))
        .and_then(|today| today.checked_sub_days(Days::new(SEED_MARGIN_DAYS)))
        .unwrap_or(NaiveDate::MIN)
}

/// Whether `dir`, a folder under the sessions `root`, is a year, month or day folder dated
/// wholly before `cutoff`. Folders outside the `YYYY/MM/DD` layout never are.
fn predates(root: &Path, dir: &Path, cutoff: NaiveDate) -> bool {
    let Ok(relative) = dir.strip_prefix(root) else {
        return false;
    };
    let mut parts = relative.components().take(3).map(|part| match part {
        Component::Normal(name) => name.to_str().and_then(|name| name.parse::<u32>().ok()),
        _ => None,
    });
    let Some(Some(year)) = parts.next() else {
        return false;
    };
    let Ok(year) = i32::try_from(year) else {
        return false;
    };
    let month = match parts.next() {
        None => return year < cutoff.year(),
        Some(None) => return false,
        Some(Some(month)) => month,
    };
    let day = match parts.next() {
        None => return (year, month) < (cutoff.year(), cutoff.month()),
        Some(None) => return false,
        Some(Some(day)) => day,
    };
    NaiveDate::from_ymd_opt(year, month, day).is_some_and(|date| date < cutoff)
}

/// The rollouts already on disk at startup, skipping the day folders that predate `cutoff`, so
/// a long history is neither walked nor held in memory.
fn known_rollouts(root: &Path, cutoff: NaiveDate) -> HashSet<PathBuf> {
    let mut known = Vec::new();
    collect_recent_rollouts(root, root, cutoff, &mut known);
    known.into_iter().collect()
}

fn collect_recent_rollouts(root: &Path, dir: &Path, cutoff: NaiveDate, out: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(|entry| entry.ok()) {
        let path = entry.path();
        if path.is_dir() {
            if !predates(root, &path, cutoff) {
                collect_recent_rollouts(root, &path, cutoff, out);
            }
        } else if path.extension().and_then(|s| s.to_str()) == Some("jsonl") {
            out.push(path);
        }
    }
}

fn watch_dir(watcher: &mut RecommendedWatcher, dir: &Option<PathBuf>) -> bool {
    dir.as_ref()
        .is_some_and(|p| p.is_dir() && watcher.watch(p, RecursiveMode::Recursive).is_ok())
}

fn announce_codex_rollout(app: &AppHandle, announced: &mut HashSet<PathBuf>, path: &Path) {
    if announced.contains(path) {
        return;
    }
    // The first line can still be half written; the next modify event retries it.
    let Some(session) = std::fs::metadata(path)
        .ok()
        .and_then(|metadata| parse_codex_session(path, &metadata))
    else {
        return;
    };
    announced.insert(path.to_path_buf());
    let _ = app.emit(
        "session://new",
        serde_json::json!({
            "agent": "codex",
            "session": {
                "id": session.id,
                "cwd": session.cwd,
                "source": session.source,
                "started_at": session.started_at,
            }
        }),
    );
}

pub fn start_watcher(app: AppHandle) {
    std::thread::spawn(move || {
        let (tx, rx) = channel();
        let mut watcher = match RecommendedWatcher::new(tx, Config::default()) {
            Ok(w) => w,
            Err(e) => {
                eprintln!("[session_watcher] failed to create watcher: {e}");
                return;
            }
        };

        let codex = crate::sessions::codex::codex_sessions_dir();
        if codex.is_none() {
            eprintln!("[session_watcher] no session directory to watch");
            return;
        }

        let cutoff = seed_cutoff(SystemTime::now());
        let mut announced_codex: HashSet<PathBuf> = HashSet::new();
        let mut watching_codex = watch_dir(&mut watcher, &codex);
        if let (true, Some(dir)) = (watching_codex, &codex) {
            announced_codex = known_rollouts(dir, cutoff);
        }
        eprintln!("[session_watcher] watching sessions");

        let mut next_retry = Instant::now() + WATCH_RETRY;
        loop {
            if Instant::now() >= next_retry {
                next_retry = Instant::now() + WATCH_RETRY;
                if !watching_codex && watch_dir(&mut watcher, &codex) {
                    watching_codex = true;
                    // Rollouts written before the watch attached were all created this run.
                    let mut created = Vec::new();
                    if let Some(dir) = &codex {
                        collect_jsonl_files(dir, &mut created);
                    }
                    for path in created {
                        announce_codex_rollout(&app, &mut announced_codex, &path);
                    }
                }
            }
            let received = if watching_codex {
                rx.recv().map_err(|_| RecvTimeoutError::Disconnected)
            } else {
                rx.recv_timeout(next_retry.saturating_duration_since(Instant::now()))
            };
            let event = match received {
                Ok(Ok(event)) => event,
                Ok(Err(_)) | Err(RecvTimeoutError::Timeout) => continue,
                Err(RecvTimeoutError::Disconnected) => return,
            };
            if !matches!(event.kind, EventKind::Create(_) | EventKind::Modify(_)) {
                continue;
            }
            for path in event.paths {
                if path.extension().and_then(|s| s.to_str()) != Some("jsonl") {
                    continue;
                }
                let Some(root) = codex.as_ref().filter(|c| path.starts_with(c)) else {
                    continue;
                };
                // A write to a rollout in an old day folder is a resumed session, not a new one.
                if path.parent().is_some_and(|dir| predates(root, dir, cutoff)) {
                    continue;
                }
                announce_codex_rollout(&app, &mut announced_codex, &path);
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn day(year: i32, month: u32, day: u32) -> NaiveDate {
        NaiveDate::from_ymd_opt(year, month, day).unwrap()
    }

    #[test]
    fn the_cutoff_is_two_days_before_the_utc_day() {
        // 2026-12-12T03:00:00Z
        let now = UNIX_EPOCH + Duration::from_secs(1_797_044_400);
        assert_eq!(seed_cutoff(now), day(2026, 12, 10));
    }

    #[test]
    fn only_dated_folders_wholly_before_the_cutoff_predate_it() {
        let root = Path::new("/sessions");
        let cutoff = day(2026, 12, 10);
        assert!(predates(root, &root.join("2025"), cutoff));
        assert!(predates(root, &root.join("2026/11"), cutoff));
        assert!(predates(root, &root.join("2026/12/09"), cutoff));
        assert!(!predates(root, &root.join("2026"), cutoff));
        assert!(!predates(root, &root.join("2026/12"), cutoff));
        assert!(!predates(root, &root.join("2026/12/10"), cutoff));
        assert!(!predates(root, &root.join("2027/01/01"), cutoff));
        assert!(!predates(root, root, cutoff));
        assert!(!predates(root, &root.join("imported"), cutoff));
        assert!(!predates(root, &root.join("2025/notes"), cutoff));
        assert!(!predates(
            Path::new("/elsewhere"),
            &root.join("2025"),
            cutoff
        ));
    }

    #[test]
    fn startup_lists_recent_and_undated_rollouts_only() {
        let root = std::env::temp_dir().join(format!(
            "alethe-session-watcher-{}-{:?}",
            std::process::id(),
            std::thread::current().id()
        ));
        let _ = fs::remove_dir_all(&root);
        let rollout = |relative: &str| {
            let path = root.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(&path, "{}\n").unwrap();
            path
        };
        let old = rollout("2024/03/05/rollout-old.jsonl");
        let last_month = rollout("2026/11/30/rollout-last-month.jsonl");
        let recent = rollout("2026/12/11/rollout-recent.jsonl");
        let undated = rollout("imported/rollout-undated.jsonl");

        let known = known_rollouts(&root, day(2026, 12, 10));
        let _ = fs::remove_dir_all(&root);

        assert!(known.contains(&recent));
        assert!(known.contains(&undated));
        assert!(!known.contains(&old));
        assert!(!known.contains(&last_month));
        assert_eq!(known.len(), 2);
    }
}
