use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;
use sysinfo::Pid;
use tauri::{AppHandle, Emitter, State};

use crate::agents::provider_common::now_ms;
use crate::pty::{self, PtySessions};
use crate::system::stats::MemoryStats;
pub(crate) mod process_parents;
use process_parents::{descendants, TreeSampler};
mod pressure;
mod private_memory;
use pressure::{eligible_candidates, may_suspend, pressure_level};
pub(crate) use private_memory::process_private_commit_bytes;

const SAMPLE_INTERVAL: Duration = Duration::from_secs(5);
const META_STALE_MS: u64 = 30_000;
const RESOURCE_LOG_INTERVAL_MS: u64 = 60_000;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResourcePolicy {
    pub mode: String,
    pub memory_budget_mb: f64,
    pub warning_threshold_mb: f64,
    pub recovery_target_mb: f64,
    pub hidden_agent_idle_minutes: u64,
    pub hidden_shell_idle_minutes: u64,
    pub spawn_grace_seconds: u64,
}

impl Default for ResourcePolicy {
    fn default() -> Self {
        Self {
            // Monitoring is safe by default. Terminating an existing PTY must
            // only happen after the user explicitly opts in from Preferences.
            mode: "manual".to_string(),
            memory_budget_mb: 1536.0,
            warning_threshold_mb: 1229.0,
            recovery_target_mb: 1152.0,
            hidden_agent_idle_minutes: 15,
            hidden_shell_idle_minutes: 30,
            spawn_grace_seconds: 120,
        }
    }
}

impl ResourcePolicy {
    fn normalized(mut self) -> Self {
        self.mode = if self.mode == "manual" {
            "manual".to_string()
        } else {
            "smart-lru".to_string()
        };
        self.memory_budget_mb = self.memory_budget_mb.clamp(768.0, 8192.0);
        self.warning_threshold_mb = self
            .warning_threshold_mb
            .clamp(512.0, self.memory_budget_mb - 64.0);
        self.recovery_target_mb = self
            .recovery_target_mb
            .clamp(384.0, self.warning_threshold_mb - 64.0);
        self.hidden_agent_idle_minutes = self.hidden_agent_idle_minutes.clamp(5, 240);
        self.hidden_shell_idle_minutes = self.hidden_shell_idle_minutes.clamp(5, 480);
        self.spawn_grace_seconds = self.spawn_grace_seconds.clamp(30, 900);
        self
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyRuntimeMeta {
    pub id: String,
    pub kind: String,
    pub status: String,
    pub visible: bool,
    pub focused: bool,
    pub protected: bool,
    pub last_io_at_ms: u64,
    pub spawned_at_ms: u64,
    pub last_used_at_ms: u64,
    pub reported_at_ms: u64,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeProcess {
    pub pid: u32,
    pub parent_pid: Option<u32>,
    pub name: String,
    pub working_set_mb: f64,
    pub private_commit_mb: f64,
    pub cpu_percent: f32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtyResourceStats {
    pub id: String,
    pub root_pid: Option<u32>,
    pub command: Option<String>,
    pub cwd: Option<String>,
    pub process_count: usize,
    pub working_set_mb: f64,
    pub private_commit_mb: f64,
    pub effective_memory_mb: f64,
    pub processes: Vec<RuntimeProcess>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PressureState {
    pub level: &'static str,
    pub spawn_blocked: bool,
    pub automatic: bool,
    pub candidate_count: usize,
    pub last_suspended_id: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RuntimeSnapshot {
    pub sampled_at_ms: u64,
    pub memory: MemoryStats,
    pub private_commit_mb: f64,
    pub effective_total_mb: f64,
    pub ptys: Vec<PtyResourceStats>,
    pub pressure: PressureState,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct ResourcePressurePayload {
    level: &'static str,
    total_mb: f64,
    budget_mb: f64,
    spawn_blocked: bool,
    candidate_count: usize,
    suspended_id: Option<String>,
}

struct ResourceState {
    policy: ResourcePolicy,
    metas: HashMap<String, PtyRuntimeMeta>,
    latest: Option<RuntimeSnapshot>,
    last_level: &'static str,
    last_log_at_ms: u64,
}

pub struct ResourceSupervisor {
    state: Mutex<ResourceState>,
    sampler: Mutex<TreeSampler>,
}

impl Default for ResourceSupervisor {
    fn default() -> Self {
        Self {
            state: Mutex::new(ResourceState {
                policy: ResourcePolicy::default(),
                metas: HashMap::new(),
                latest: None,
                last_level: "normal",
                last_log_at_ms: 0,
            }),
            sampler: Mutex::new(TreeSampler::default()),
        }
    }
}

impl ResourceSupervisor {
    fn collect(&self, sessions: &PtySessions) -> RuntimeSnapshot {
        let roots = sessions
            .lock()
            .ok()
            .map(|sessions| {
                sessions
                    .iter()
                    .map(|(id, session)| {
                        (
                            id.clone(),
                            // try_lock: taken while the global session lock is held, and that
                            // lock is what every keystroke goes through.
                            session
                                .child
                                .try_lock()
                                .ok()
                                .and_then(|child| child.process_id()),
                            session.command.clone(),
                            session.cwd.clone(),
                        )
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        let app_pid = std::process::id();
        let mut sampler = self.sampler.lock().unwrap_or_else(|p| p.into_inner());
        let pty_roots = roots.iter().filter_map(|(_, pid, _, _)| *pid);
        let children = sampler.refresh(std::iter::once(app_pid).chain(pty_roots));
        let system = sampler.system();
        let app_tree = descendants(app_pid, &children);
        let mut app_bytes = 0_u64;
        let mut webview_bytes = 0_u64;
        let mut pty_bytes = 0_u64;
        let mut private_total = 0_u64;
        // Private memory costs an OpenProcess + GetProcessMemoryInfo on Windows and a read of
        // /proc/<pid>/smaps_rollup on Linux, and every PTY process is also in the app tree, so
        // each PID is measured once per sample and reused below.
        let mut private_by_pid = HashMap::<u32, u64>::with_capacity(app_tree.len());
        for pid in &app_tree {
            let Some(process) = system.process(Pid::from_u32(*pid)) else {
                continue;
            };
            let working = process.memory();
            let private = process_private_commit_bytes(*pid, working);
            private_by_pid.insert(*pid, private);
            private_total += private;
            let name = process.name().to_string_lossy().to_ascii_lowercase();
            if *pid == app_pid || name.contains("alethe") {
                app_bytes += private;
            } else if name.contains("msedgewebview2") || name.contains("webkit") {
                webview_bytes += private;
            } else {
                pty_bytes += private;
            }
        }

        let to_mb = |bytes: u64| bytes as f64 / 1024.0 / 1024.0;
        let memory = MemoryStats {
            total_mb: to_mb(app_bytes + webview_bytes + pty_bytes),
            app_mb: to_mb(app_bytes),
            webview_mb: to_mb(webview_bytes),
            ptys_mb: to_mb(pty_bytes),
            process_count: app_tree.len(),
            system_total_mb: to_mb(system.total_memory()),
            system_available_mb: crate::system::stats::system_available_mb(
                system,
                to_mb(system.total_memory()),
            ),
        };
        crate::system::stats::publish_memory_stats(&memory);

        let mut ptys = roots
            .into_iter()
            .map(|(id, root_pid, command, cwd)| {
                let tree = root_pid
                    .map(|pid| descendants(pid, &children))
                    .unwrap_or_default();
                let mut working = 0_u64;
                let mut private = 0_u64;
                let mut processes = tree
                    .iter()
                    .filter_map(|pid| {
                        let process = system.process(Pid::from_u32(*pid))?;
                        let process_working = process.memory();
                        let process_private = private_by_pid
                            .get(pid)
                            .copied()
                            .unwrap_or_else(|| process_private_commit_bytes(*pid, process_working));
                        working += process_working;
                        private += process_private;
                        Some(RuntimeProcess {
                            pid: *pid,
                            parent_pid: process.parent().map(|parent| parent.as_u32()),
                            name: process.name().to_string_lossy().to_string(),
                            working_set_mb: to_mb(process_working),
                            private_commit_mb: to_mb(process_private),
                            cpu_percent: process.cpu_usage(),
                        })
                    })
                    .collect::<Vec<_>>();
                processes.sort_by(|a, b| b.effective_memory().total_cmp(&a.effective_memory()));
                PtyResourceStats {
                    id,
                    root_pid,
                    command,
                    cwd,
                    process_count: tree.len(),
                    working_set_mb: to_mb(working),
                    private_commit_mb: to_mb(private),
                    effective_memory_mb: to_mb(working.max(private)),
                    processes: processes.into_iter().take(12).collect(),
                }
            })
            .collect::<Vec<_>>();
        ptys.sort_by(|a, b| b.effective_memory_mb.total_cmp(&a.effective_memory_mb));

        let private_commit_mb = to_mb(private_total);
        RuntimeSnapshot {
            sampled_at_ms: now_ms(),
            effective_total_mb: memory.total_mb.max(private_commit_mb),
            private_commit_mb,
            memory,
            ptys,
            pressure: PressureState {
                level: "normal",
                spawn_blocked: false,
                automatic: false,
                candidate_count: 0,
                last_suspended_id: None,
            },
        }
    }
}

impl RuntimeProcess {
    fn effective_memory(&self) -> f64 {
        self.working_set_mb.max(self.private_commit_mb)
    }
}

fn run_cycle(app: &AppHandle, sessions: &PtySessions, supervisor: &ResourceSupervisor) {
    let mut snapshot = supervisor.collect(sessions);
    crate::process::resource_manager::on_sample(app, &snapshot.memory);
    let now = snapshot.sampled_at_ms;
    let (policy, metas, previous_level, last_log_at_ms) = {
        let state = supervisor.state.lock().unwrap_or_else(|p| p.into_inner());
        (
            state.policy.clone(),
            state.metas.clone(),
            state.last_level,
            state.last_log_at_ms,
        )
    };
    let candidates = eligible_candidates(&snapshot, &metas, &policy, now);
    let level = pressure_level(&snapshot.memory, previous_level);
    // Suspending is not a pause: the process tree is killed and nothing ever brings it back, so a
    // terminal loses its running agent until it is started again by hand. Doing that to someone who
    // never asked for it is why manual mode has to be honoured even under critical pressure — the
    // warning is what manual mode offers instead.
    let suspended_id = if may_suspend(level, &policy) {
        candidates.first().and_then(|id| {
            match pty::suspend_session_with_reason(app, sessions, id, "memory-pressure") {
                Ok(true) => Some(id.clone()),
                _ => None,
            }
        })
    } else {
        None
    };
    snapshot.pressure = PressureState {
        level,
        spawn_blocked: false,
        automatic: suspended_id.is_some(),
        candidate_count: candidates.len(),
        last_suspended_id: suspended_id.clone(),
    };

    let should_log = previous_level != level
        || suspended_id.is_some()
        || now.saturating_sub(last_log_at_ms) >= RESOURCE_LOG_INTERVAL_MS;
    {
        let mut state = supervisor.state.lock().unwrap_or_else(|p| p.into_inner());
        state.last_level = level;
        if let Some(id) = &suspended_id {
            state.metas.remove(id);
        }
        if should_log {
            state.last_log_at_ms = now;
        }
        state.latest = Some(snapshot.clone());
    }

    if should_log {
        crate::system::logging::record_resource_snapshot(
            app,
            level,
            &snapshot,
            candidates.len(),
            if suspended_id.is_some() {
                "emergency-suspend"
            } else {
                "none"
            },
        );
    }

    if previous_level != level || suspended_id.is_some() {
        let _ = app.emit(
            "resource://pressure",
            ResourcePressurePayload {
                level,
                total_mb: snapshot.effective_total_mb,
                budget_mb: policy.memory_budget_mb,
                spawn_blocked: false,
                candidate_count: candidates.len(),
                suspended_id,
            },
        );
    }
}

pub fn start(
    app: AppHandle,
    sessions: PtySessions,
    supervisor: std::sync::Arc<ResourceSupervisor>,
) {
    std::thread::spawn(move || loop {
        run_cycle(&app, &sessions, &supervisor);
        std::thread::sleep(SAMPLE_INTERVAL);
    });
}

#[tauri::command(async)]
pub fn set_resource_policy(
    supervisor: State<'_, std::sync::Arc<ResourceSupervisor>>,
    policy: ResourcePolicy,
) {
    let mut state = supervisor.state.lock().unwrap_or_else(|p| p.into_inner());
    state.policy = policy.normalized();
}

// Off the main thread like `set_pty_visible`; its stamp drops a report older than a newer change.
#[tauri::command(async)]
pub fn update_pty_runtime_meta(
    sessions: State<'_, PtySessions>,
    supervisor: State<'_, std::sync::Arc<ResourceSupervisor>>,
    metas: Vec<PtyRuntimeMeta>,
    stamp: Option<crate::pty::gate::VisibilityStamp>,
) {
    // Visibility is reconciled from this report instead of relying only on set_pty_visible.
    // That call is a no-op when it lands while the session is still spawning or restarting, and
    // an output stream left switched off stays off — the pane accepts keystrokes and renders
    // nothing until it is restarted. Re-asserting the flag every tick heals that within a sample.
    let mut flipped = Vec::new();
    if let Ok(sessions) = sessions.lock() {
        for meta in &metas {
            if let Some(session) = sessions.get(&meta.id) {
                if session.set_visible(meta.visible, stamp) == Some(!meta.visible) {
                    flipped.push(meta);
                }
            }
        }
    }
    // A silenced pane is indistinguishable from a frozen one, so every flip is recorded: it is the
    // only trace left when a terminal stops showing output. Written after the session lock is
    // released, since every keystroke takes that lock and the log write is file I/O.
    for meta in flipped {
        let _ = crate::system::logging::record_app_event(
            "pty.visibility".to_string(),
            format!(
                "id={} visible={} focused={} status={}",
                meta.id, meta.visible, meta.focused, meta.status
            ),
        );
    }

    let mut state = supervisor.state.lock().unwrap_or_else(|p| p.into_inner());
    let ids = metas
        .iter()
        .map(|meta| meta.id.clone())
        .collect::<HashSet<_>>();
    state.metas.retain(|id, _| ids.contains(id));
    for meta in metas {
        state.metas.insert(meta.id.clone(), meta);
    }
}

#[tauri::command(async)]
pub fn get_runtime_snapshot(
    sessions: State<'_, PtySessions>,
    supervisor: State<'_, std::sync::Arc<ResourceSupervisor>>,
) -> RuntimeSnapshot {
    if let Some(snapshot) = supervisor
        .state
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .latest
        .clone()
    {
        return snapshot;
    }
    supervisor.collect(sessions.inner())
}

#[cfg(test)]
mod tests;
