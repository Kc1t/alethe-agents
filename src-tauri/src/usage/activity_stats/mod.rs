use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::LazyLock;

use chrono::{Days, NaiveDate};
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::system::paths::activity_stats_file_path;

mod store;

use store::{StatsStore, WRITE_DEBOUNCE};

/// The current profile's stats, kept in memory between the window's 30 s samples.
static STATS: LazyLock<StatsStore> = LazyLock::new(StatsStore::default);

#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSample {
    pub agent: String,
    pub project_id: Option<String>,
    pub terminal_id: Option<String>,
    pub state: String,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySample {
    pub date: String,
    pub duration_ms: u64,
    pub app_focused: bool,
    pub user_active: bool,
    pub active_project_id: Option<String>,
    pub active_terminal_id: Option<String>,
    #[serde(default)]
    pub agents: Vec<AgentSample>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TimeTotals {
    pub app_open_ms: u64,
    pub app_focused_ms: u64,
    pub user_active_ms: u64,
    pub user_idle_ms: u64,
    pub agent_wall_ms: u64,
    pub agent_sum_ms: u64,
    pub agent_background_ms: u64,
    pub parallel_ms: u64,
    pub peak_concurrent: u32,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentTotals {
    pub working_ms: u64,
    pub waiting_ms: u64,
    pub focused_ms: u64,
    pub background_ms: u64,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectTotals {
    pub focused_ms: u64,
    pub active_ms: u64,
    pub idle_ms: u64,
    pub agent_wall_ms: u64,
    pub agent_sum_ms: u64,
    pub agent_background_ms: u64,
    pub parallel_ms: u64,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DayStats {
    pub totals: TimeTotals,
    #[serde(default)]
    pub agents: BTreeMap<String, AgentTotals>,
    #[serde(default)]
    pub projects: BTreeMap<String, ProjectTotals>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ActivityStatsFile {
    pub version: u32,
    #[serde(default)]
    pub days: BTreeMap<String, DayStats>,
}

impl Default for ActivityStatsFile {
    fn default() -> Self {
        Self {
            version: 1,
            days: BTreeMap::new(),
        }
    }
}

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ActivitySummary {
    pub totals: TimeTotals,
    pub agents: BTreeMap<String, AgentTotals>,
    pub projects: BTreeMap<String, ProjectTotals>,
}

fn add_time_totals(target: &mut TimeTotals, value: &TimeTotals) {
    target.app_open_ms += value.app_open_ms;
    target.app_focused_ms += value.app_focused_ms;
    target.user_active_ms += value.user_active_ms;
    target.user_idle_ms += value.user_idle_ms;
    target.agent_wall_ms += value.agent_wall_ms;
    target.agent_sum_ms += value.agent_sum_ms;
    target.agent_background_ms += value.agent_background_ms;
    target.parallel_ms += value.parallel_ms;
    target.peak_concurrent = target.peak_concurrent.max(value.peak_concurrent);
}

fn add_agent_totals(target: &mut AgentTotals, value: &AgentTotals) {
    target.working_ms += value.working_ms;
    target.waiting_ms += value.waiting_ms;
    target.focused_ms += value.focused_ms;
    target.background_ms += value.background_ms;
}

fn add_project_totals(target: &mut ProjectTotals, value: &ProjectTotals) {
    target.focused_ms += value.focused_ms;
    target.active_ms += value.active_ms;
    target.idle_ms += value.idle_ms;
    target.agent_wall_ms += value.agent_wall_ms;
    target.agent_sum_ms += value.agent_sum_ms;
    target.agent_background_ms += value.agent_background_ms;
    target.parallel_ms += value.parallel_ms;
}

fn apply_sample(day: &mut DayStats, sample: &ActivitySample) {
    let duration = sample.duration_ms.min(15_000);
    if duration == 0 {
        return;
    }

    day.totals.app_open_ms += duration;
    if sample.app_focused {
        day.totals.app_focused_ms += duration;
        if sample.user_active {
            day.totals.user_active_ms += duration;
        } else {
            day.totals.user_idle_ms += duration;
        }
    }

    if let Some(project_id) = sample
        .active_project_id
        .as_ref()
        .filter(|_| sample.app_focused)
    {
        let project = day.projects.entry(project_id.clone()).or_default();
        project.focused_ms += duration;
        if sample.user_active {
            project.active_ms += duration;
        } else {
            project.idle_ms += duration;
        }
    }

    let working: Vec<&AgentSample> = sample
        .agents
        .iter()
        .filter(|a| a.state == "working")
        .collect();
    let working_count = working.len() as u32;
    if working_count > 0 {
        day.totals.agent_wall_ms += duration;
    }
    day.totals.agent_sum_ms += duration * working_count as u64;
    day.totals.peak_concurrent = day.totals.peak_concurrent.max(working_count);
    if working_count >= 2 {
        day.totals.parallel_ms += duration;
    }

    let has_background_work = working.iter().any(|agent| {
        !sample.app_focused || agent.project_id.as_deref() != sample.active_project_id.as_deref()
    });
    if has_background_work {
        day.totals.agent_background_ms += duration;
    }

    for agent in &sample.agents {
        let totals = day.agents.entry(agent.agent.clone()).or_default();
        if agent.state == "working" {
            totals.working_ms += duration;
            let is_focused = sample.app_focused
                && agent.terminal_id.as_ref() == sample.active_terminal_id.as_ref();
            if is_focused {
                totals.focused_ms += duration;
            } else {
                totals.background_ms += duration;
            }
        } else if agent.state == "waiting" {
            totals.waiting_ms += duration;
        }
    }

    let mut project_counts: BTreeMap<&str, u64> = BTreeMap::new();
    for agent in working {
        let project_id = agent.project_id.as_deref().unwrap_or("__unassigned__");
        *project_counts.entry(project_id).or_default() += 1;
    }
    for (project_id, count) in project_counts {
        let project = day.projects.entry(project_id.to_string()).or_default();
        project.agent_wall_ms += duration;
        project.agent_sum_ms += duration * count;
        if count >= 2 {
            project.parallel_ms += duration;
        }
        if !sample.app_focused || sample.active_project_id.as_deref() != Some(project_id) {
            project.agent_background_ms += duration;
        }
    }
}

fn read_stats(path: &Path) -> Result<ActivityStatsFile, String> {
    if !path.exists() {
        return Ok(ActivityStatsFile::default());
    }
    let raw = fs::read_to_string(path).map_err(|error| error.to_string())?;
    let parsed: ActivityStatsFile =
        serde_json::from_str(&raw).map_err(|error| error.to_string())?;
    if parsed.version != 1 {
        return Err(format!(
            "unsupported activity stats version: {}",
            parsed.version
        ));
    }
    Ok(parsed)
}

fn write_stats(path: &Path, stats: &ActivityStatsFile) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    let raw = serde_json::to_string(stats).map_err(|error| error.to_string())?;
    fs::write(&tmp, raw).map_err(|error| error.to_string())?;
    fs::rename(&tmp, path).map_err(|error| error.to_string())
}

/// Days of activity kept, counted back from the newest one recorded: a little over a year, so the
/// yearly view always has a full year. Older days were kept forever and the file only grew.
const MAX_STATS_DAYS: u64 = 400;

const DAY_FORMAT: &str = "%Y-%m-%d";

/// Drops days more than `MAX_STATS_DAYS` before the newest day. Counting from the newest day
/// rather than the clock keeps a wrong system date from emptying the file.
fn prune_old_days(stats: &mut ActivityStatsFile) {
    let Some(newest) = stats
        .days
        .keys()
        .next_back()
        .and_then(|day| NaiveDate::parse_from_str(day, DAY_FORMAT).ok())
    else {
        return;
    };
    let Some(oldest_kept) = newest.checked_sub_days(Days::new(MAX_STATS_DAYS)) else {
        return;
    };
    stats.days = stats
        .days
        .split_off(&oldest_kept.format(DAY_FORMAT).to_string());
}

fn apply_samples(stats: &mut ActivityStatsFile, samples: &[ActivitySample]) {
    for sample in samples {
        if sample.date.len() == 10 {
            apply_sample(stats.days.entry(sample.date.clone()).or_default(), sample);
        }
    }
}

#[tauri::command]
pub async fn record_activity_samples(
    app: AppHandle,
    samples: Vec<ActivitySample>,
) -> Result<(), String> {
    if samples.is_empty() {
        return Ok(());
    }
    let path = activity_stats_file_path(&app)?;
    tokio::task::spawn_blocking(move || record_activity_samples_inner(&path, &samples))
        .await
        .map_err(|e| e.to_string())?
}

fn record_activity_samples_inner(path: &Path, samples: &[ActivitySample]) -> Result<(), String> {
    if STATS.record(path, samples)? {
        std::thread::spawn(|| {
            std::thread::sleep(WRITE_DEBOUNCE);
            if let Err(error) = STATS.flush() {
                eprintln!("[activity_stats] write failed: {error}");
            }
        });
    }
    Ok(())
}

/// Writes samples still held in memory. Called on exit.
pub fn flush_pending() {
    if let Err(error) = STATS.flush() {
        eprintln!("[activity_stats] write on exit failed: {error}");
    }
}

#[tauri::command]
pub async fn get_activity_summary(
    app: AppHandle,
    dates: Vec<String>,
) -> Result<ActivitySummary, String> {
    // Resolve the path asynchronously, then run file aggregation off the Tauri thread.
    let path = activity_stats_file_path(&app)?;
    tokio::task::spawn_blocking(move || get_activity_summary_inner(path, dates))
        .await
        .map_err(|e| e.to_string())?
}

fn get_activity_summary_inner(
    path: PathBuf,
    dates: Vec<String>,
) -> Result<ActivitySummary, String> {
    let filter: BTreeSet<String> = dates.into_iter().collect();
    STATS.read(&path, |stats| summarize(stats, &filter))
}

fn summarize(stats: &ActivityStatsFile, filter: &BTreeSet<String>) -> ActivitySummary {
    let mut summary = ActivitySummary::default();
    for (date, day) in &stats.days {
        if !filter.is_empty() && !filter.contains(date) {
            continue;
        }
        add_time_totals(&mut summary.totals, &day.totals);
        for (key, value) in &day.agents {
            add_agent_totals(summary.agents.entry(key.clone()).or_default(), value);
        }
        for (key, value) in &day.projects {
            add_project_totals(summary.projects.entry(key.clone()).or_default(), value);
        }
    }
    summary
}

#[tauri::command]
pub fn clear_activity_stats(app: AppHandle) -> Result<(), String> {
    let path = activity_stats_file_path(&app)?;
    STATS.forget();
    if path.exists() {
        fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parallel_time_keeps_wall_clock_separate_from_agent_sum() {
        let mut day = DayStats::default();
        apply_sample(
            &mut day,
            &ActivitySample {
                date: "2026-06-20".into(),
                duration_ms: 5_000,
                app_focused: false,
                user_active: false,
                active_project_id: None,
                active_terminal_id: None,
                agents: vec![
                    AgentSample {
                        agent: "claude".into(),
                        project_id: Some("x".into()),
                        terminal_id: Some("a".into()),
                        state: "working".into(),
                    },
                    AgentSample {
                        agent: "codex".into(),
                        project_id: Some("y".into()),
                        terminal_id: Some("b".into()),
                        state: "working".into(),
                    },
                ],
            },
        );
        assert_eq!(day.totals.agent_wall_ms, 5_000);
        assert_eq!(day.totals.agent_sum_ms, 10_000);
        assert_eq!(day.totals.parallel_ms, 5_000);
        assert_eq!(day.totals.peak_concurrent, 2);
    }

    #[test]
    fn days_more_than_the_limit_before_the_newest_are_dropped() {
        let mut stats = ActivityStatsFile::default();
        for day in ["2025-01-01", "2025-11-17", "2025-11-18", "2026-12-23"] {
            stats.days.insert(day.to_string(), DayStats::default());
        }
        prune_old_days(&mut stats);
        let kept: Vec<&str> = stats.days.keys().map(String::as_str).collect();
        // 2026-12-23 minus 400 days is 2025-11-18.
        assert_eq!(kept, ["2025-11-18", "2026-12-23"]);
    }

    #[test]
    fn an_unreadable_newest_day_prunes_nothing() {
        let mut stats = ActivityStatsFile::default();
        for day in ["2020-01-01", "9999-99-99"] {
            stats.days.insert(day.to_string(), DayStats::default());
        }
        prune_old_days(&mut stats);
        assert_eq!(stats.days.len(), 2);
    }
}
