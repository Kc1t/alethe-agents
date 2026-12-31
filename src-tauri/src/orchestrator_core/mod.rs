//! Delegation core: queue, workers and the MCP tool surface.
//!
//! Deliberately free of Tauri and of anything else in this crate. The app layer supplies a
//! launcher and an optional observer; everything else here is plain `std` + `serde_json` (and
//! `libc` on Unix, to stop a worker with everything it started), which
//! is what lets `tests/orchestrator.rs` compile this file directly instead of linking the GUI
//! stack a Rust test binary cannot load.

use std::collections::{HashMap, VecDeque};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::PathBuf;
use std::process::{Child, ChildStdin, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, RecvTimeoutError};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

mod shells;
pub use shells::{Shell, ShellHost, ShellOwner, SHELL_EXITED, SHELL_RUNNING, SHELL_STOPPED};

mod rules;
pub use rules::{default_rule_sets, find_set, rules_block, unknown_set_error, RuleSet, GENERAL_ID};

mod activity;

mod playbooks;

mod retention;

mod settings;
pub use settings::*;

mod launch;
pub use launch::*;

mod backend;
use backend::*;

mod worktree;
use worktree::*;

mod text;
use text::*;

mod status;
use status::*;

mod job;
use job::*;

mod process;
use process::*;

mod routing;
use routing::*;

mod headroom;
use headroom::*;

mod turned_off;
pub use turned_off::*;

mod rpc;
use rpc::*;

mod antigravity;
mod cli_exit;
use cli_exit::LastWords;
mod config;
mod control;
mod feed;
mod free_models;
pub use free_models::*;
mod messages;
mod opencode;
mod running_model;
use opencode::opencode_error;
pub use running_model::MODEL_FILE_ENV;
mod shell_control;
mod store;
mod worker;

mod instructions;
use instructions::*;

mod tool_list;
pub use tool_list::*;

mod dispatch;
use dispatch::*;

mod delegate;
use delegate::*;

mod mcp;
pub use mcp::*;

#[cfg(test)]
mod lifecycle_tests;
#[cfg(test)]
mod restart_tests;
#[cfg(test)]
mod routing_tests;
#[cfg(test)]
mod tests;

const DEFAULT_MAX_CONCURRENT: usize = 4;
/// Claude Code drops an MCP call somewhere past 45 seconds, and a check still blocked by then
/// answers into a closed connection. Returning first and letting the planner call again is safe.
const MAX_WAIT_MS: u64 = 45_000;
const REPLY_LIMIT: usize = 16_000;
const DEFAULT_OUTPUT_LINES: usize = 40;
const MAX_OUTPUT_LINES: usize = 200;
/// Enough scrollback to hold `MAX_OUTPUT_LINES` of ordinary output.
const OUTPUT_BYTES: usize = 64 * 1024;
/// The quietest the jobs feed gets while workers stream. A change after a quiet spell goes out at
/// once; changes that follow it within this window share one snapshot.
const SNAPSHOT_EVERY: Duration = Duration::from_millis(200);

pub const STATUS_QUEUED: &str = "queued";
pub const STATUS_RUNNING: &str = "running";
pub const STATUS_DONE: &str = "done";
pub const STATUS_FAILED: &str = "failed";
pub const STATUS_CANCELLED: &str = "cancelled";
pub const STATUS_RELEASED: &str = "released";
/// Its process died with the app, but Codex keeps the thread on disk, so the worker can be brought
/// back with everything it had read still in context.
pub const STATUS_INTERRUPTED: &str = "interrupted";
/// Holding its slot, but stopped on a question only a person can answer.
pub const STATUS_BLOCKED: &str = "blocked";

pub type Observer = Arc<dyn Fn(Value) + Send + Sync>;

const PLANNER_ENV: &str = "ALETHE_PLANNER";

const DEFAULT_JOB_TIMEOUT_MS: u64 = 900_000;

const SANDBOX_READ_ONLY: &str = "read-only";

/// How long a Codex model list is reused; a Codex update shows up after this.
const CODEX_MODELS_TTL: Duration = Duration::from_secs(10 * 60);

/// What a role decides. Passing any of these next to a role is refused.
const ROLE_FIELDS: [&str; 5] = ["agent", "model", "effort", "readOnly", "timeoutSeconds"];

/// Finished workers stay alive so the lead can follow up on what they just did, but each one holds
/// a process, so only the most recent few are kept and older ones are let go.
const PARKED_LIMIT: usize = 4;

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as u64)
        .unwrap_or_default()
}

/// The agent session that called the tools. Alethe writes one MCP config per terminal, so the
/// request carries the terminal's own id and the app can say which session a run belongs to.
#[derive(Clone)]
pub struct Planner {
    pub id: String,
    pub label: String,
    pub agent: String,
    pub cwd: Option<String>,
    /// The person opened this session to orchestrate, so it is not asked about again.
    pub orchestrate: bool,
}

struct Job {
    id: String,
    planner_id: Option<String>,
    agent: String,
    run_id: String,
    run_label: Option<String>,
    spec: String,
    /// The rule set this job was delegated with, resolved to its real name. `None` means the
    /// general set only.
    rules_name: Option<String>,
    playbook: Option<Value>,
    cwd: String,
    status: String,
    thread_id: Option<String>,
    active_turn_id: Option<String>,
    reply: String,
    /// The worker's last finished message. `reply` is the live stream, which opens with narration
    /// and only reaches the conclusion at the end, so the two are not the same thing.
    report: String,
    plan: Vec<String>,
    diff: Option<String>,
    tokens: Option<Value>,
    cost_usd: Option<f64>,
    /// Live only, like `diff` — never persisted.
    quota: Option<Value>,
    outcome: Option<String>,
    started_at: Option<u64>,
    ended_at: Option<u64>,
    worktree: Option<String>,
    timeout_ms: Option<u64>,
    approval_policy: String,
    sandbox: String,
    web_search: bool,
    /// The role it was delegated under, if any; what the role set is in the fields below.
    role: Option<String>,
    /// The model the planner asked for; None runs the CLI's own default.
    model: Option<String>,
    /// The model that is answering, by name. Known for OpenCode only.
    running_model: Option<String>,
    /// Codex reasoning effort (`model_reasoning_effort`); None keeps the CLI's own setting.
    effort: Option<String>,
    /// The request the worker is stopped on, kept with the rpc id it must be answered with.
    pending: Option<Value>,
    child: Option<Arc<Mutex<Child>>>,
    stdin: Option<Arc<Mutex<ChildStdin>>>,
    inbox: VecDeque<String>,
    /// Why this worker ran on the agent it ran on, recorded only when one side was actually
    /// running out — so the board stays quiet when the choice carried no signal.
    routing: Option<Value>,
    /// Set while an interrupt this side requested is still in flight, so the `result` it aborts is
    /// not reported to the planner as a finished turn.
    awaiting_steer: bool,
    /// Counts the processes started for this job. One that was stopped closes late, and must not
    /// speak for the one that took its place.
    run: u64,
    next_request_id: i64,
    /// The worker that took this one's task over after it ended without finishing. The board
    /// leaves a superseded worker out, so a task shows only the worker that currently has it.
    superseded_by: Option<String>,
    // Bumped per budgeted turn; a watchdog armed for an older turn stays quiet.
    turn: u64,
    turn_request_id: Option<i64>,
}

/// Kept until the planner acknowledges its `seq`: a response the client never received would
/// otherwise take the delivery down with it.
struct Delivery {
    seq: u64,
    kind: String,
    job_id: String,
    planner_id: Option<String>,
    outcome: Option<String>,
    text: String,
    /// Handed out at least once and not acknowledged since.
    sent: bool,
}

impl Delivery {
    fn to_value(&self) -> Value {
        json!({
            "seq": self.seq,
            "type": self.kind,
            "jobId": self.job_id,
            "outcome": self.outcome,
            "text": self.text,
            "repeat": self.sent,
        })
    }
}

#[derive(Default)]
struct Inner {
    jobs: HashMap<String, Job>,
    order: Vec<String>,
    queue: VecDeque<String>,
    deliveries: VecDeque<Delivery>,
    seq: u64,
    max_concurrent: usize,
    /// The budget a worker gets when the call names none; None lets it run without a limit.
    default_timeout_ms: Option<u64>,
    roles: Vec<Role>,
    /// Codex plugins turned off in worker threads.
    worker_disabled_plugins: Vec<String>,
    /// Kind/effort/quota rules that pick a role when the call leaves the choice to Alethe.
    routing: RoutingSettings,
    /// What the person tells every planner, read when a planner connects.
    planner_instructions: String,
    /// What a planner does before it starts workers on its own.
    start: StartMode,
    /// What the person does not let planners call.
    turned_off: TurnedOff,
    playbooks: playbooks::Loaded,
    job_counter: u64,
    run_counter: u64,
    planners: HashMap<String, Planner>,
    planner_seen: HashMap<String, u64>,
    shells: Vec<Shell>,
    shell_counter: u64,
}

const DELIVERY_DONE: &str = "worker_done";
const DELIVERY_BLOCKED: &str = "worker_blocked";

// A planner unseen this long, with no workers or shells left, is dropped from the store.
const PLANNER_STALE_MS: u64 = 24 * 60 * 60 * 1000;

// `None` is a caller that names no planner (the standalone binary, the app itself): it sees all.
fn visible_to(planner: Option<&str>, owner: Option<&str>) -> bool {
    planner.is_none() || owner == planner
}

/// Tells the snapshot thread that the jobs changed. Its lock is never held while the core lock is
/// taken, so `notify` may mark a change from under the core lock without risking a deadlock.
#[derive(Default)]
struct SnapshotPump {
    state: Mutex<PumpState>,
    wake: Condvar,
}

#[derive(Default)]
struct PumpState {
    started: bool,
    changed: bool,
}

impl SnapshotPump {
    fn mark_changed(&self) {
        let mut state = guard(&self.state);
        if state.started && !state.changed {
            state.changed = true;
            self.wake.notify_one();
        }
    }

    fn wait_for_change(&self) {
        let mut state = guard(&self.state);
        while !state.changed {
            state = self
                .wake
                .wait(state)
                .unwrap_or_else(std::sync::PoisonError::into_inner);
        }
    }

    fn take_change(&self) {
        guard(&self.state).changed = false;
    }
}

#[derive(Clone)]
pub struct Core {
    inner: Arc<Mutex<Inner>>,
    signal: Arc<Condvar>,
    /// One launcher per worker backend (`"codex"`, `"claude"`, ...), keyed by `Launcher::kind`, so
    /// more than one CLI can serve as a worker at the same time.
    launchers: Arc<Mutex<HashMap<String, Launcher>>>,
    /// Per-agent remaining-limit snapshot, pushed in by the app layer. The core never polls for it:
    /// the usage commands live in the full crate and this module is deliberately Tauri-free.
    fitness: Arc<Mutex<HashMap<String, Value>>>,
    observer: Arc<Mutex<Option<Observer>>>,
    snapshots: Arc<SnapshotPump>,
    store: Arc<Mutex<Option<PathBuf>>>,
    /// Runs shells for planners. Set by the desktop app; the standalone binary has none.
    shell_host: Arc<Mutex<Option<Arc<dyn ShellHost>>>>,
    /// Reports the free models of OpenCode. Set by the desktop app.
    free_models: Arc<Mutex<Option<FreeModelsSource>>>,
    /// The person's sets, injected by the app. Empty until then, which means "use ours".
    rule_sets: Arc<Mutex<Vec<RuleSet>>>,
    /// Distinguishes "the app never spoke" from "the person removed them all".
    rules_injected: Arc<AtomicBool>,
    /// The last model list Codex gave, and when; see `list_codex_models`.
    codex_models: Arc<Mutex<Option<(Instant, Value)>>>,
    /// Whether each CLI has the flag that gives a worker its own server; see `own_server_arg`.
    own_server: Arc<Mutex<HashMap<Backend, bool>>>,
    activity: Arc<activity::Hub>,
}

impl Default for Core {
    fn default() -> Self {
        Self {
            inner: Arc::new(Mutex::new(Inner {
                max_concurrent: DEFAULT_MAX_CONCURRENT,
                default_timeout_ms: Some(DEFAULT_JOB_TIMEOUT_MS),
                ..Inner::default()
            })),
            signal: Arc::new(Condvar::new()),
            launchers: Arc::new(Mutex::new(HashMap::new())),
            fitness: Arc::new(Mutex::new(HashMap::new())),
            observer: Arc::new(Mutex::new(None)),
            snapshots: Arc::default(),
            store: Arc::new(Mutex::new(None)),
            shell_host: Arc::new(Mutex::new(None)),
            free_models: Arc::new(Mutex::new(None)),
            rule_sets: Arc::new(Mutex::new(Vec::new())),
            rules_injected: Arc::new(AtomicBool::new(false)),
            codex_models: Arc::new(Mutex::new(None)),
            own_server: Arc::default(),
            activity: Arc::default(),
        }
    }
}

fn guard<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    match mutex.lock() {
        Ok(value) => value,
        Err(poisoned) => poisoned.into_inner(),
    }
}
