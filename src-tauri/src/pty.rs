use portable_pty::{native_pty_system, MasterPty, PtySize};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

use crate::cli_resolver::{command_builder_for_terminal, find_windows_cli_launcher};
use crate::diagnostics::append_spawn_log;
use crate::paths::{scrollback_dir, scrollback_path};
use crate::process_tree;
use crate::provider_common::now_ms;

pub const SCROLLBACK_CAP_BYTES: usize = 4 * 1024 * 1024;
pub const SCROLLBACK_FLUSH_INTERVAL_MS: u128 = 250;

// Compact the scrollback file once it grows to twice the cap.
pub const SCROLLBACK_COMPACT_BYTES: u64 = SCROLLBACK_CAP_BYTES as u64 * 2;

pub const PTY_ACTIVITY_EMIT_INTERVAL_MS: u128 = 450;
const TEARDOWN_NORMAL: u8 = 0;
const TEARDOWN_KILLED: u8 = 1;
const TEARDOWN_SUSPENDED: u8 = 2;
const TEARDOWN_RESTARTED: u8 = 3;
const TEARDOWN_SHUTDOWN: u8 = 4;
const CHILD_EXIT_POLL_MS: u64 = 150;
const CHILD_EXIT_GRACE_MS: u128 = 500;

fn watcher_should_close(child_exited: bool, elapsed_since_exit_ms: u128) -> bool {
    child_exited && elapsed_since_exit_ms >= CHILD_EXIT_GRACE_MS
}

fn exit_reason(teardown: u8) -> &'static str {
    match teardown {
        TEARDOWN_KILLED => "killed",
        TEARDOWN_SUSPENDED => "suspended",
        TEARDOWN_RESTARTED => "restarted",
        TEARDOWN_SHUTDOWN => "shutdown",
        _ => "exited",
    }
}

fn block_until_child_exits(child: &Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>) {
    let pid = child.lock().ok().and_then(|child| child.process_id());
    if let Some(pid) = pid {
        wait_for_process_exit(pid);
    }
}

// Safe against PID reuse: portable-pty keeps the child's handle open while the session holds it.
#[cfg(windows)]
fn wait_for_process_exit(pid: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{
        OpenProcess, WaitForSingleObject, INFINITE, PROCESS_SYNCHRONIZE,
    };
    unsafe {
        let process = OpenProcess(PROCESS_SYNCHRONIZE, 0, pid);
        if process.is_null() {
            return;
        }
        WaitForSingleObject(process, INFINITE);
        CloseHandle(process);
    }
}

#[cfg(not(windows))]
fn wait_for_process_exit(_pid: u32) {}

fn child_has_exited(child: &Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>) -> bool {
    match child.lock() {
        Ok(mut child) => child
            .try_wait()
            .map(|status| status.is_some())
            .unwrap_or(true),
        Err(_) => true,
    }
}

const SPAWN_MIN_AVAILABLE_MB: f64 = 400.0;
const SPAWN_MEMORY_WAIT_POLL_MS: u64 = 1_000;

const SPAWN_MEMORY_WAIT_MAX_MS: u128 = 45_000;

#[derive(Clone, Serialize)]
pub struct PtySpawnMemoryWaitPayload {
    pub available_mb: f64,
    pub waited_ms: u128,
    pub threshold_mb: f64,
}

fn wait_for_spawnable_memory(app: &AppHandle, id: &str) -> u128 {
    let started = Instant::now();
    loop {
        let available_mb = crate::stats::memory_stats_cached().system_available_mb;
        if available_mb >= SPAWN_MIN_AVAILABLE_MB {
            return started.elapsed().as_millis();
        }
        let waited_ms = started.elapsed().as_millis();
        let _ = app.emit(
            &format!("pty://spawn-wait/{id}"),
            PtySpawnMemoryWaitPayload {
                available_mb,
                waited_ms,
                threshold_mb: SPAWN_MIN_AVAILABLE_MB,
            },
        );
        if waited_ms >= SPAWN_MEMORY_WAIT_MAX_MS {
            return waited_ms;
        }
        thread::sleep(Duration::from_millis(SPAWN_MEMORY_WAIT_POLL_MS));
    }
}

fn prepare_memory_for_boot(app: &AppHandle, id: &str) -> u128 {
    wait_for_spawnable_memory(app, id)
}

pub struct ScrollbackBuffer {
    pub data: VecDeque<u8>,
    pub last_flush: Instant,
    pub dirty: bool,

    pub pending: Vec<u8>,

    /// Scrollback file, resolved once at spawn and again only after a profile switch. Resolving
    /// it reads the profiles index, which is too costly to do on every flush.
    path: Option<PathBuf>,
    path_generation: u64,
}

impl ScrollbackBuffer {
    pub fn new(initial: VecDeque<u8>) -> Self {
        Self {
            data: initial,
            last_flush: Instant::now(),
            dirty: false,
            pending: Vec::new(),
            path: None,
            path_generation: 0,
        }
    }
}

/// The scrollback file for `id`, cached in `buffer` until the active profile changes. The folder
/// is created when the path is resolved, so the writer does not have to on every append.
fn scrollback_target(
    app: &AppHandle,
    id: &str,
    buffer: &mut ScrollbackBuffer,
) -> Result<PathBuf, String> {
    let generation = crate::paths::profile_generation();
    if let Some(path) = &buffer.path {
        if buffer.path_generation == generation {
            return Ok(path.clone());
        }
    }
    let path = scrollback_path(app, id)?;
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    buffer.path = Some(path.clone());
    buffer.path_generation = generation;
    Ok(path)
}

fn env_preview(value: &str, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

fn valid_utf8_prefix_len(buf: &[u8]) -> usize {
    match std::str::from_utf8(buf) {
        Ok(s) => s.len(),
        Err(error) => error.valid_up_to(),
    }
}

/// `from_utf8_lossy` seguinte.
pub(crate) fn align_to_char_boundary(slice: &[u8], start: usize) -> usize {
    let mut start = start.min(slice.len());
    while start < slice.len() && (slice[start] & 0xC0) == 0x80 {
        start += 1;
    }
    start
}

fn pty_debug_enabled() -> bool {
    std::env::var("ALETHE_PTY_DEBUG").as_deref() == Ok("1")
}

/// The most a `pty://activity` event carries. A hidden pane is not drawn: its listeners (the
/// completion monitor, the resume-error check) only look at recent output, and the screen is
/// rebuilt from the replay or the scrollback when the pane is shown again.
const ACTIVITY_TAIL_BYTES: usize = 8 * 1024;

/// Appends `text` to the pending activity payload and keeps only its last `cap` bytes, cut at a
/// character boundary.
fn push_activity_tail(pending: &mut String, text: &str, cap: usize) {
    if text.len() >= cap {
        pending.clear();
        let start = align_to_char_boundary(text.as_bytes(), text.len() - cap);
        pending.push_str(&text[start..]);
        return;
    }
    pending.push_str(text);
    if pending.len() > cap {
        let start = align_to_char_boundary(pending.as_bytes(), pending.len() - cap);
        pending.drain(..start);
    }
}

/// Window used to coalesce PTY output into one event, and the most one event carries.
const PTY_BATCH_WINDOW: Duration = Duration::from_millis(16);
const PTY_BATCH_MAX_BYTES: usize = 64 * 1024;

/// Whether the output stream is in a burst. Only then is the batching window worth its latency: a
/// lone chunk (a keystroke echo, a prompt) is emitted at once. A burst is more output already
/// queued, or output arriving within one window of the previous emit.
fn pty_stream_is_busy(more_queued: bool, since_last_emit: Option<Duration>) -> bool {
    more_queued || since_last_emit.is_some_and(|elapsed| elapsed < PTY_BATCH_WINDOW)
}

fn activity_emit_due(last_activity_emit: Option<Instant>, interval_ms: u128) -> bool {
    match last_activity_emit {
        None => true,
        Some(last) => last.elapsed().as_millis() >= interval_ms,
    }
}

pub struct PtySession {
    pub pty_id: String,

    pub master: Arc<Mutex<Box<dyn MasterPty + Send>>>,

    pub writer: Arc<Mutex<Box<dyn Write + Send>>>,
    pub child: Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
    pub scrollback: Arc<Mutex<ScrollbackBuffer>>,

    pub reader_done: Arc<(Mutex<Option<bool>>, Condvar)>,
    // Teardown reason: kill/restart skip the final flush.
    pub teardown: Arc<AtomicU8>,
    pub command: Option<String>,
    pub cwd: Option<String>,
    pub read_active: Arc<(std::sync::Mutex<bool>, std::sync::Condvar)>,

    pub visible: Arc<AtomicBool>,
    pub hidden_output: Arc<Mutex<HiddenOutput>>,

    // Serializes the boot and resize OpenCode redraw nudges so two redraws never overlap.
    pub opencode_nudge_lock: Arc<AtomicU64>,
}

const OPENCODE_NUDGE_COOLDOWN_MS: u64 = 400;
const HIDDEN_OUTPUT_CAP: usize = 1024 * 1024;

#[derive(Default)]
pub struct HiddenOutput {
    text: String,
    complete: bool,
}

impl HiddenOutput {
    fn record(&mut self, text: &str) {
        if !self.complete {
            return;
        }
        if self.text.len() + text.len() > HIDDEN_OUTPUT_CAP {
            self.text.clear();
            self.complete = false;
            return;
        }
        self.text.push_str(text);
    }
}

fn set_output_visible(visible: &AtomicBool, hidden: &Mutex<HiddenOutput>, next: bool) -> bool {
    let mut hidden = hidden.lock().unwrap_or_else(|p| p.into_inner());
    let was = visible.swap(next, Ordering::SeqCst);
    if was != next {
        hidden.text.clear();
        hidden.complete = !next;
    }
    was
}

fn resume_hidden_output(visible: &AtomicBool, hidden: &Mutex<HiddenOutput>) -> Option<String> {
    let mut hidden = hidden.lock().unwrap_or_else(|p| p.into_inner());
    let was = visible.swap(true, Ordering::SeqCst);
    let text = std::mem::take(&mut hidden.text);
    let complete = !was && hidden.complete;
    hidden.complete = false;
    complete.then_some(text)
}

impl PtySession {
    pub fn set_visible(&self, visible: bool) -> bool {
        set_output_visible(&self.visible, &self.hidden_output, visible)
    }

    pub fn resume_output(&self) -> Option<String> {
        resume_hidden_output(&self.visible, &self.hidden_output)
    }
}

/// relaxar.
fn try_claim_opencode_nudge(lock: &AtomicU64) -> bool {
    let now = now_ms();
    let last = lock.load(Ordering::SeqCst);
    if now.saturating_sub(last) < OPENCODE_NUDGE_COOLDOWN_MS {
        return false;
    }
    lock.compare_exchange(last, now, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
}

pub type PtySessions = Arc<Mutex<HashMap<String, PtySession>>>;

#[cfg(windows)]
static PTY_JOB_HANDLE: OnceLock<isize> = OnceLock::new();

static SPAWN_COORDINATOR: OnceLock<(Mutex<HashSet<String>>, Condvar)> = OnceLock::new();

struct SpawnReservation {
    id: String,
}

impl Drop for SpawnReservation {
    fn drop(&mut self) {
        let (spawning, ready) =
            SPAWN_COORDINATOR.get_or_init(|| (Mutex::new(HashSet::new()), Condvar::new()));
        if let Ok(mut ids) = spawning.lock() {
            ids.remove(&self.id);
            ready.notify_all();
        }
    }
}

fn reserve_spawn(sessions: &PtySessions, id: &str) -> Result<Option<SpawnReservation>, String> {
    let (spawning, ready) =
        SPAWN_COORDINATOR.get_or_init(|| (Mutex::new(HashSet::new()), Condvar::new()));
    let mut ids = spawning
        .lock()
        .map_err(|_| "PTY spawn coordinator lock poisoned".to_string())?;

    loop {
        let already_spawned = sessions
            .lock()
            .map_err(|_| "PTY sessions lock poisoned".to_string())?
            .contains_key(id);
        if already_spawned {
            return Ok(None);
        }
        if ids.insert(id.to_string()) {
            return Ok(Some(SpawnReservation { id: id.to_string() }));
        }
        ids = ready
            .wait(ids)
            .map_err(|_| "PTY spawn coordinator wait poisoned".to_string())?;
    }
}

#[derive(Serialize)]
pub struct SpawnPtyResponse {
    pub id: String,
}

#[derive(Clone, Serialize)]
pub struct PtyExitPayload {
    pub code: Option<i32>,
    pub reason: &'static str,
}

#[derive(Clone, Serialize)]
pub struct PtySuspendedPayload {
    pub id: String,
    pub reason: &'static str,
}

#[derive(Serialize)]
pub struct PtyProcessSnapshot {
    pub id: String,
    pub pid: Option<u32>,
    pub command: Option<String>,
    pub cwd: Option<String>,
    pub process_name: Option<String>,
    pub cmdline: Option<String>,
    pub memory_mb: f64,
    pub alive: bool,
}

#[tauri::command]
pub fn pty_exists(sessions: State<'_, PtySessions>, id: String) -> Result<bool, String> {
    let sessions = sessions
        .lock()
        .map_err(|_| "PTY sessions lock poisoned".to_string())?;
    Ok(sessions.contains_key(&id))
}

#[tauri::command]
pub async fn spawn_pty(
    app: AppHandle,
    sessions: State<'_, PtySessions>,
    remote: State<'_, Arc<crate::remote::RemoteHub>>,
    cols: u16,
    rows: u16,
    id: Option<String>,
    command: Option<String>,
    cwd: Option<String>,
    extra_args: Option<Vec<String>>,
    run_as_admin: Option<bool>,
    // Absolute launcher path that overrides auto-detection.
    launcher_override: Option<String>,

    // Applied only to this PTY, never to the global environment or other terminals.
    env: Option<std::collections::HashMap<String, String>>,
    // Set only by orchestrator shells: the line the shell runs and exits with.
    command_line: Option<String>,
    // Env var names that receive the remote 9router key, read here from the OS keychain.
    router9_key_env: Option<Vec<String>>,
) -> Result<SpawnPtyResponse, String> {
    let agent_launch =
        command.as_deref().is_some_and(|c| !c.trim().is_empty()) && command_line.is_none();
    let router9_env =
        crate::router9_remote::key_env(&app, router9_key_env.as_deref(), agent_launch)?;
    // Runs off the async runtime so it never stalls other IPC commands.
    let sessions: PtySessions = Arc::clone(sessions.inner());
    let remote_hub = Arc::clone(remote.inner());
    tokio::task::spawn_blocking(move || {
        let extras: Vec<String> = extra_args.unwrap_or_default();
        let spawn_started = Instant::now();
        let id = id.unwrap_or_else(|| nanoid::nanoid!());
        let requested_command = command.clone();

        let Some(_spawn_reservation) = reserve_spawn(&sessions, &id)? else {
            return Ok(SpawnPtyResponse { id });
        };

        // `prepare_memory_for_boot`).
        let memory_wait_ms = prepare_memory_for_boot(&app, &id);

        let scrollback = Arc::new(Mutex::new(ScrollbackBuffer::new(load_scrollback(
            &app, &id,
        )?)));
        if let Ok(mut buffer) = scrollback.lock() {
            let _ = scrollback_target(&app, &id, &mut buffer);
        }
        let teardown = Arc::new(AtomicU8::new(TEARDOWN_NORMAL));
        let pty_system = native_pty_system();
        let pair = pty_system
            .openpty(PtySize {
                rows: rows.max(1),
                cols: cols.max(1),
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| error.to_string())?;

        let resolve_started = Instant::now();
        let wsl_target = if cfg!(windows) {
            cwd.as_deref().and_then(crate::wsl::wsl_target)
        } else {
            None
        };
        let mut resolved_launcher: Option<String> = None;
        if run_as_admin.unwrap_or(false) && wsl_target.is_some() {
            return Err("Administrator shell mode is not available inside WSL".to_string());
        }
        let mut command = if let Some(target) = wsl_target.as_ref() {
            crate::wsl::command_builder_for_wsl(
                target,
                requested_command.as_deref(),
                &extras,
                env.as_ref(),
            )
        } else {
            resolved_launcher = if let Some(override_path) = launcher_override
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .map(PathBuf::from)
                .filter(|p| p.is_file())
            {
                Some(override_path.to_string_lossy().to_string())
            } else {
                requested_command
                    .as_deref()
                    .and_then(|raw| {
                        let trimmed = raw.trim();
                        if trimmed.is_empty() {
                            return None;
                        }
                        find_windows_cli_launcher(trimmed)
                    })
                    .map(|path| path.to_string_lossy().to_string())
            };
            let mut command = command_builder_for_terminal(
                requested_command.as_deref(),
                resolved_launcher.as_deref(),
                &extras,
                command_line.as_deref(),
                run_as_admin.unwrap_or(false),
            )?;
            if let Some(extra_env) = env.as_ref() {
                for (key, value) in extra_env {
                    command.env(key, value);
                }
            }
            for (key, value) in &router9_env {
                command.env(key, value);
            }
            command
        };
        let resolve_ms = resolve_started.elapsed().as_millis();
        let builder_ms = spawn_started.elapsed().as_millis();
        let effective_path_preview = command
            .get_env("Path")
            .or_else(|| command.get_env("PATH"))
            .map(|value| env_preview(&value.to_string_lossy(), 240))
            .unwrap_or_else(|| "<none>".to_string());
        let cwd_warning = if let Some(cwd_value) = cwd.as_deref().filter(|cwd| !cwd.is_empty()) {
            if PathBuf::from(cwd_value).is_dir() {
                command.cwd(crate::worktrees::git_arg(Path::new(cwd_value)));
                None
            } else {
                Some(format!(
                    "\r\nWarning: cwd not found, using default directory: {cwd_value}\r\n"
                ))
            }
        } else {
            None
        };
        let child = pair
            .slave
            .spawn_command(command)
            .map_err(|error| error.to_string())?;
        let shell_spawn_ms = spawn_started.elapsed().as_millis();
        let child = Arc::new(Mutex::new(child));
        let child_pid = child.lock().ok().and_then(|child| child.process_id());
        if let Some(pid) = child_pid {
            process_tree::register_pty_root(&id, pid);
        }
        let mut reader = pair
            .master
            .try_clone_reader()
            .map_err(|error| error.to_string())?;
        let writer = Arc::new(Mutex::new(
            pair.master
                .take_writer()
                .map_err(|error| error.to_string())?,
        ));
        let opencode_nudge_lock = Arc::new(AtomicU64::new(0));
        // Boot nudge: Ctrl+L once OpenCode has switched the TTY to raw/alt-screen mode.
        let is_opencode = requested_command.as_deref() == Some("opencode");
        let boot_nudge_writer = Arc::clone(&writer);
        let boot_nudge_lock = Arc::clone(&opencode_nudge_lock);
        let debug_app = app.clone();
        let debug_id = id.clone();
        let event_name = format!("pty://data/{id}");
        let activity_event_name = format!("pty://activity/{id}");
        let exit_event_name = format!("pty://exit/{id}");
        let event_app = app.clone();
        let scrollback_app = app.clone();
        let scrollback_id = id.clone();
        let thread_scrollback = Arc::clone(&scrollback);
        let thread_teardown = Arc::clone(&teardown);
        let reader_done = Arc::new((Mutex::new(None), Condvar::new()));
        let thread_reader_done = Arc::clone(&reader_done);
        let thread_child = Arc::clone(&child);
        let thread_sessions = sessions.clone();
        let initial_warning = cwd_warning.clone();
        let read_active = Arc::new((std::sync::Mutex::new(true), std::sync::Condvar::new()));
        let thread_read_active = Arc::clone(&read_active);
        let visible = Arc::new(AtomicBool::new(true));
        let thread_visible = Arc::clone(&visible);
        let hidden_output = Arc::new(Mutex::new(HiddenOutput::default()));
        let thread_hidden_output = Arc::clone(&hidden_output);
        let remote_pty_id = id.clone();

        // Output is batched: one IPC event and one scrollback push per batch.
        let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(1024);
        let watch_child_exit = wsl_target.is_some();
        let child_gone = Arc::new(tokio::sync::Notify::new());
        if watch_child_exit {
            let watch_child = Arc::clone(&child);
            let watch_signal = Arc::clone(&child_gone);
            thread::spawn(move || {
                block_until_child_exits(&watch_child);
                let mut exited_at: Option<Instant> = None;
                loop {
                    if exited_at.is_none() && child_has_exited(&watch_child) {
                        exited_at = Some(Instant::now());
                    }
                    let elapsed = exited_at
                        .map(|at| at.elapsed().as_millis())
                        .unwrap_or_default();
                    if watcher_should_close(exited_at.is_some(), elapsed) {
                        watch_signal.notify_one();
                        return;
                    }
                    thread::sleep(Duration::from_millis(CHILD_EXIT_POLL_MS));
                }
            });
        }

        tauri::async_runtime::spawn(async move {
        tokio::task::spawn_blocking(move || {
            let mut buffer = [0_u8; 32 * 1024];
            loop {
                {
                    let (lock, cvar) = &*thread_read_active;
                    let mut active = lock.lock().unwrap();
                    while !*active {
                        active = cvar.wait(active).unwrap();
                    }
                }

                match reader.read(&mut buffer) {
                    Ok(0) => break,
                    Ok(count) => {
                        if tx.blocking_send(buffer[..count].to_vec()).is_err() {
                            break;
                        }
                    }
                    Err(_) => break,
                }
            }
        });

        let mut carry: Vec<u8> = Vec::new();
        let mut batch: Vec<u8> = Vec::new();
        let mut last_activity_emit: Option<Instant> = None;
        let mut activity_pending = String::new();

        // The throttle accumulates into `activity_pending` instead of dropping output.
        let mut emit_data_or_activity = |text: &str| {
            remote_hub.publish(&remote_pty_id, || {
                serde_json::json!({ "type": "pty_output", "ptyId": &remote_pty_id, "text": text })
            });
            {
                let mut hidden = thread_hidden_output.lock().unwrap_or_else(|p| p.into_inner());
                if thread_visible.load(Ordering::SeqCst) {
                    if !activity_pending.is_empty() {
                        activity_pending.clear();
                    }
                    let _ = event_app.emit(&event_name, text);
                    return;
                }
                hidden.record(text);
            }
            push_activity_tail(&mut activity_pending, text, ACTIVITY_TAIL_BYTES);
            if activity_emit_due(last_activity_emit, PTY_ACTIVITY_EMIT_INTERVAL_MS) {
                let _ = event_app.emit(&activity_event_name, activity_pending.as_str());
                activity_pending.clear();
                last_activity_emit = Some(Instant::now());
            }
        };

        if let Some(warning) = initial_warning {
            let _ = event_app.emit(&event_name, &warning);
            let _ = push_scrollback(
                &scrollback_app,
                &scrollback_id,
                &thread_scrollback,
                warning.as_bytes(),
            );
        }

        let mut sent_boot_nudge = false;
        let mut last_emit: Option<Instant> = None;

        loop {
            let received = tokio::select! {
                biased;
                chunk = rx.recv() => chunk,
                _ = child_gone.notified() => {
                    let _ = append_spawn_log(
                        &debug_app,
                        &format!(
                            "pty {debug_id}: closed by the child watcher (the pty master never reached EOF)"
                        ),
                    );
                    None
                }
            };
            let Some(first) = received else { break };
            batch.extend_from_slice(&first);

            if is_opencode && !sent_boot_nudge {
                sent_boot_nudge = true;
                if pty_debug_enabled() {
                    let _ = append_spawn_log(
                        &debug_app,
                        &format!(
                            "[pty-debug] {debug_id}: primeiro batch real recebido ({} bytes)",
                            first.len()
                        ),
                    );
                }
                let nudge_writer = Arc::clone(&boot_nudge_writer);
                let nudge_lock = Arc::clone(&boot_nudge_lock);
                let nudge_debug_app = debug_app.clone();
                let nudge_debug_id = debug_id.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(150)).await;
                    let claimed = try_claim_opencode_nudge(&nudge_lock);
                    if pty_debug_enabled() {
                        let _ = append_spawn_log(
                            &nudge_debug_app,
                            &format!(
                                "[pty-debug] {nudge_debug_id}: nudge de boot {} (150ms após 1º batch)",
                                if claimed { "ENVIADO" } else { "pulado (perdeu a trava)" }
                            ),
                        );
                    }
                    if claimed {
                        if let Ok(mut writer) = nudge_writer.lock() {
                            let _ = writer.write_all(&[12]);
                            let _ = writer.flush();
                        }
                    }
                });
            }

            let batch_started = Instant::now();
            // Take what is already queued without waiting. An empty or closed channel ends the
            // drain; a closed one is seen by the next `recv`.
            let mut more_queued = false;
            while batch.len() < PTY_BATCH_MAX_BYTES {
                match rx.try_recv() {
                    Ok(chunk) => {
                        batch.extend_from_slice(&chunk);
                        more_queued = true;
                    }
                    Err(_) => break,
                }
            }
            if pty_stream_is_busy(more_queued, last_emit.map(|at| at.elapsed())) {
                while batch.len() < PTY_BATCH_MAX_BYTES {
                    let remaining = PTY_BATCH_WINDOW.saturating_sub(batch_started.elapsed());
                    if remaining.is_zero() {
                        break;
                    }
                    match tokio::time::timeout(remaining, rx.recv()).await {
                        Ok(Some(chunk)) => batch.extend_from_slice(&chunk),
                        // None = channel closed; the accumulated batch is still emitted.
                        Ok(None) => break,
                        // The window elapsed.
                        Err(_) => break,
                    }
                }
            }

            let count = batch.len();
            let _ = push_scrollback(&scrollback_app, &scrollback_id, &thread_scrollback, &batch);

            if carry.is_empty() {
                let valid = valid_utf8_prefix_len(&batch);
                if valid > 0 {
                    let text = unsafe { std::str::from_utf8_unchecked(&batch[..valid]) };
                    emit_data_or_activity(text);
                }
                if valid < count {
                    carry.extend_from_slice(&batch[valid..]);
                }
            } else {
                carry.extend_from_slice(&batch);
                let valid = valid_utf8_prefix_len(&carry);
                if valid > 0 {
                    let text = unsafe { std::str::from_utf8_unchecked(&carry[..valid]) };
                    emit_data_or_activity(text);
                    carry.drain(..valid);
                }
            }

            if carry.len() > 3 {
                let lossy = String::from_utf8_lossy(&carry).into_owned();
                emit_data_or_activity(lossy.as_str());
                carry.clear();
            }

            batch.clear();
            last_emit = Some(Instant::now());
        }

        // Flush any remaining tail at the end of the stream.
        if !carry.is_empty() {
            let lossy = String::from_utf8_lossy(&carry).into_owned();
            let _ = event_app.emit(&event_name, lossy.as_str());
            remote_hub.publish(&scrollback_id, || {
                serde_json::json!({ "type": "pty_output", "ptyId": &scrollback_id, "text": lossy })
            });
        }

        //
        let teardown_reason = thread_teardown.load(Ordering::SeqCst);
        let persisted = if teardown_reason == TEARDOWN_KILLED
            || teardown_reason == TEARDOWN_RESTARTED
        {
            if let Ok(mut buffer) = thread_scrollback.lock() {
                buffer.data = VecDeque::new();
                buffer.pending.clear();
                buffer.dirty = false;
            }
            true
        } else {
            let flushed = flush_scrollback(&scrollback_app, &scrollback_id, &thread_scrollback)
                .and_then(|_| {
                    if teardown_reason == TEARDOWN_SUSPENDED {
                        wait_for_scrollback_writer()
                    } else {
                        Ok(())
                    }
                })
                .is_ok();
            if flushed {
                if let Ok(mut buffer) = thread_scrollback.lock() {
                    buffer.data = VecDeque::new();
                    buffer.dirty = false;
                }
            }
            flushed
        };

        let (done_lock, done_ready) = &*thread_reader_done;
        if let Ok(mut done) = done_lock.lock() {
            *done = Some(persisted);
            done_ready.notify_all();
        }

        let code = thread_child
            .lock()
            .ok()
            .and_then(|mut child| child.wait().ok())
            .map(|status| status.exit_code() as i32);
        let reason = exit_reason(teardown_reason);
        let _ = event_app.emit(&exit_event_name, PtyExitPayload { code, reason });
        remote_hub.publish(&scrollback_id, || {
            serde_json::json!({ "type": "pty_exit", "ptyId": &scrollback_id, "reason": reason })
        });

        if let Some(pid) = child_pid {
            if let Ok(mut sessions) = thread_sessions.lock() {
                let should_remove = sessions
                    .get(&scrollback_id)
                    .and_then(|session| session.child.lock().ok()?.process_id())
                    .map(|current_pid| current_pid == pid)
                    .unwrap_or(false);
                if should_remove {
                    sessions.remove(&scrollback_id);
                }
            }
        }
    });

        let _ = append_spawn_log(
            &app,
            &format!(
                "spawn id={id} command={:?} launcher={:?} wsl_distro={:?} memory_wait_ms={memory_wait_ms} resolve_ms={resolve_ms} builder_ms={builder_ms} shell_spawn_ms={shell_spawn_ms} total_ms={} path_preview={effective_path_preview:?}",
                requested_command,
                resolved_launcher,
                wsl_target.as_ref().map(|target| target.distro.as_str()),
                spawn_started.elapsed().as_millis()
            ),
        );

        let child_for_watch = Arc::clone(&child);
        let session = PtySession {
            pty_id: id.clone(),
            master: Arc::new(Mutex::new(pair.master)),
            writer,
            child,
            scrollback,
            reader_done,
            teardown,
            command: requested_command,
            cwd,
            read_active,
            visible,
            hidden_output,
            opencode_nudge_lock,
        };

        sessions
            .lock()
            .map_err(|_| "PTY sessions lock poisoned".to_string())?
            .insert(id.clone(), session);

        // A PTY that runs a one-shot line (an installer, an orchestrator shell) is supposed to end
        // with its command — but nothing here would notice. Teardown is only ever started by the
        // app (kill, restart, suspend), and the reader does not reach EOF on its own while this
        // process still holds the master's writer open, so a child that exits by itself leaves the
        // session registered forever and `pty://exit` is never emitted: an install that finished
        // sits on "installing" until the app is restarted. Watching the child closes that gap.
        // Interactive shells keep the old behaviour, since they end only when the app says so.
        if command_line.is_some() {
            let watch_sessions = Arc::clone(&sessions);
            let watch_child = Arc::clone(&child_for_watch);
            let watch_id = id.clone();
            thread::spawn(move || {
                block_until_child_exits(&watch_child);
                loop {
                    thread::sleep(Duration::from_millis(250));
                    let exited = watch_child
                        .lock()
                        .ok()
                        .and_then(|mut child| child.try_wait().ok())
                        .flatten()
                        .is_some();
                    if !exited {
                        // Someone else (kill, restart) already took the session: stop watching.
                        let known = watch_sessions
                            .lock()
                            .map(|sessions| sessions.contains_key(&watch_id))
                            .unwrap_or(false);
                        if !known {
                            break;
                        }
                        continue;
                    }
                    // Dropping the session releases the master and its writer, which ends the reader and
                    // runs the ordinary teardown: the exit is emitted with its code and reason.
                    let session = watch_sessions
                        .lock()
                        .ok()
                        .and_then(|mut sessions| sessions.remove(&watch_id));
                    if let Some(session) = session {
                        terminate_session(session);
                    }
                    break;
                }
            });
        }

        Ok(SpawnPtyResponse { id })
    })
    .await
    .map_err(|error| format!("spawn_pty: blocking task failed: {error}"))?
}

/// Reads the pid, releases the lock, and only then kills the tree.
/// `kill_process_tree` runs `taskkill` and waits for it, which under load takes anywhere from
/// hundreds of milliseconds to seconds. Holding the child lock across that stalls the snapshot
/// path, which takes the global session lock before this one — and `write_pty` starts by taking
/// that same global lock, so a single slow kill stops every terminal in the app from accepting a
/// keystroke while output, which never touches the lock, keeps arriving.
fn kill_tree_without_holding_child(
    child: &Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
    tree_already_killed: bool,
) {
    // Scoped so the guard is visibly dropped before the kill, not merely at the end of a line.
    let pid = { child.lock().ok().and_then(|child| child.process_id()) };
    if let Some(pid) = pid.filter(|_| !tree_already_killed) {
        kill_process_tree(pid);
    }
    if let Ok(mut child) = child.lock() {
        let _ = child.kill();
    }
}

#[cfg(windows)]
pub(crate) fn kill_process_tree(pid: u32) {
    process_tree::kill_tree_by_root(pid);
}

/// The `kill(2)` target for the process group led by `pid`. 0 and 1 are refused: as
/// group ids they mean "our own group" and "every process we may signal".
#[cfg(not(windows))]
fn process_group_target(pid: u32) -> Option<i32> {
    i32::try_from(pid)
        .ok()
        .filter(|&pid| pid > 1)
        .map(|pid| -pid)
}

#[cfg(not(windows))]
pub(crate) fn kill_process_tree(pid: u32) {
    // portable-pty calls setsid() on Linux, so the shell owns its own process
    // group. Sending a signal to the negative PID targets the entire group.
    // kill(2) directly, not the `kill` binary: procps reads `kill -TERM -<pid>` as an
    // unknown option and keeps only its first digit, so a PID starting with 1 became
    // `kill(-1)` and signalled every process of the user (#222).
    let Some(group) = process_group_target(pid) else {
        return;
    };
    unsafe { libc::kill(group, libc::SIGTERM) };
    // Give well-behaved processes a moment to exit cleanly, then escalate.
    std::thread::sleep(std::time::Duration::from_millis(200));
    unsafe { libc::kill(group, libc::SIGKILL) };
}

#[tauri::command]
pub async fn restart_pty(
    app: AppHandle,
    sessions: State<'_, PtySessions>,
    remote: State<'_, Arc<crate::remote::RemoteHub>>,
    id: String,
    command: Option<String>,
    cwd: Option<String>,
    extra_args: Option<Vec<String>>,
    run_as_admin: Option<bool>,
    launcher_override: Option<String>,
    env: Option<HashMap<String, String>>,
    command_line: Option<String>,
) -> Result<SpawnPtyResponse, String> {
    let kill_sessions: PtySessions = Arc::clone(sessions.inner());
    let kill_app = app.clone();
    let kill_id = id.clone();
    tokio::task::spawn_blocking(move || {
        let session = {
            let mut sessions = kill_sessions
                .lock()
                .map_err(|_| "PTY sessions lock poisoned".to_string())?;
            sessions.remove(&kill_id)
        };
        if let Some(session) = session {
            session.teardown.store(TEARDOWN_RESTARTED, Ordering::SeqCst);
            let tree_killed = killed_by_job(process_tree::kill_pty_tree(&kill_id));
            kill_tree_without_holding_child(&session.child, tree_killed);
        }
        delete_scrollback(&kill_app, &kill_id)
    })
    .await
    .map_err(|error| format!("restart_pty: blocking task failed: {error}"))??;

    spawn_pty(
        app,
        sessions,
        remote,
        80,
        24,
        Some(id),
        command,
        cwd,
        extra_args,
        run_as_admin,
        launcher_override,
        env,
        command_line,
        None,
    )
    .await
}

#[tauri::command]
pub async fn attach_pty(
    app: AppHandle,
    sessions: State<'_, PtySessions>,
    id: String,
    max_bytes: Option<usize>,
) -> Result<String, String> {
    // Runs off the async runtime like `spawn_pty`; reading a large scrollback is slow.
    let sessions: PtySessions = Arc::clone(sessions.inner());
    tokio::task::spawn_blocking(move || {
        let max_bytes = max_bytes.unwrap_or(512 * 1024).max(16 * 1024);

        // Only the Arc is taken under the sessions lock: copying the tail there would hold up
        // write_pty and every other PTY command while panes restore.
        let scrollback = {
            let sessions = sessions
                .lock()
                .map_err(|_| "PTY sessions lock poisoned".to_string())?;
            sessions
                .get(&id)
                .map(|session| Arc::clone(&session.scrollback))
        };
        if let Some(scrollback) = scrollback {
            let tail = {
                let buffer = scrollback
                    .lock()
                    .map_err(|_| "PTY scrollback lock poisoned".to_string())?;
                deque_tail(&buffer.data, max_bytes)
            };
            if !tail.is_empty() {
                return Ok(lossy_from_char_boundary(&tail));
            }
        }

        // Either way the disk holds the truth (empty or the final scrollback).
        let bytes = read_file_tail(&scrollback_path(&app, &id)?, max_bytes)?;
        Ok(lossy_from_char_boundary(&bytes))
    })
    .await
    .map_err(|error| format!("attach_pty: blocking task failed: {error}"))?
}

#[tauri::command]
pub async fn clear_pty_scrollback(
    app: AppHandle,
    sessions: State<'_, PtySessions>,
    id: String,
) -> Result<(), String> {
    let scrollback = {
        let sessions = sessions
            .lock()
            .map_err(|_| "PTY sessions lock poisoned".to_string())?;
        sessions
            .get(&id)
            .map(|session| Arc::clone(&session.scrollback))
    };
    let Some(scrollback) = scrollback else {
        return Ok(());
    };

    tokio::task::spawn_blocking(move || {
        let mut buffer = scrollback
            .lock()
            .map_err(|_| "PTY scrollback lock poisoned".to_string())?;
        reset_scrollback_buffer(&mut buffer);
        let path = scrollback_target(&app, &id, &mut buffer)?;
        scrollback_writer()
            .send(ScrollbackWrite::Overwrite {
                path,
                bytes: Vec::new(),
            })
            .map_err(|_| "scrollback writer unavailable".to_string())?;
        drop(buffer);
        wait_for_scrollback_writer()
    })
    .await
    .map_err(|error| format!("clear_pty_scrollback task failed: {error}"))?
}

fn reset_scrollback_buffer(buffer: &mut ScrollbackBuffer) {
    buffer.data.clear();
    buffer.pending.clear();
    buffer.dirty = false;
    buffer.last_flush = Instant::now();
}

#[tauri::command]
pub async fn write_pty(
    sessions: State<'_, PtySessions>,
    id: String,
    data: String,
) -> Result<(), String> {
    // Holding the sessions lock on the async runtime would stall every other PTY command.
    let sessions: PtySessions = Arc::clone(sessions.inner());
    tokio::task::spawn_blocking(move || {
        let writer = {
            let sessions = sessions
                .lock()
                .map_err(|_| "PTY sessions lock poisoned".to_string())?;
            let session = sessions
                .get(&id)
                .ok_or_else(|| format!("PTY not found: {id}"))?;
            Arc::clone(&session.writer)
        };
        let mut writer = writer
            .lock()
            .map_err(|_| "PTY writer lock poisoned".to_string())?;
        writer
            .write_all(data.as_bytes())
            .map_err(|error| error.to_string())?;
        writer.flush().map_err(|error| error.to_string())
    })
    .await
    .map_err(|error| format!("write_pty: blocking task failed: {error}"))?
}

/// Gives the pty `cols`x`rows` unless it already has that size, and says whether it resized.
///
/// ConPTY repaints the whole viewport on every resize, the same size included, while the program
/// in it hears nothing. The panes force a resize on many events (tab switch, inspector, resume),
/// and each repaint of a tall Claude Code reply wrote its earlier lines over the newer ones (#303).
/// The pty's own size is compared, not the pane's last one, so a size another viewer set (remote
/// control) is still corrected.
fn apply_pty_size(master: &dyn MasterPty, cols: u16, rows: u16) -> Result<bool, String> {
    let wanted = PtySize {
        rows: rows.max(1),
        cols: cols.max(1),
        pixel_width: 0,
        pixel_height: 0,
    };
    if master
        .get_size()
        .is_ok_and(|current| current.rows == wanted.rows && current.cols == wanted.cols)
    {
        return Ok(false);
    }
    master.resize(wanted).map_err(|error| error.to_string())?;
    Ok(true)
}

#[tauri::command]
pub async fn resize_pty(
    app: AppHandle,
    sessions: State<'_, PtySessions>,
    remote: State<'_, Arc<crate::remote::RemoteHub>>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let sessions: PtySessions = Arc::clone(sessions.inner());
    let remote_hub = Arc::clone(remote.inner());
    tokio::task::spawn_blocking(move || {
        if pty_debug_enabled() {
            let _ = append_spawn_log(&app, &format!("[pty-debug] {id}: resize_pty {cols}x{rows}"));
        }
        let (master, writer, is_opencode, nudge_lock) = {
            let sessions = sessions
                .lock()
                .map_err(|_| "PTY sessions lock poisoned".to_string())?;
            let session = sessions
                .get(&id)
                .ok_or_else(|| format!("PTY not found: {id}"))?;
            (
                Arc::clone(&session.master),
                Arc::clone(&session.writer),
                session.command.as_deref() == Some("opencode"),
                Arc::clone(&session.opencode_nudge_lock),
            )
        };

        let resized = {
            let master = master
                .lock()
                .map_err(|_| "PTY master lock poisoned".to_string())?;
            apply_pty_size(&**master, cols, rows)?
        };
        // Nothing changed: no repaint, so neither remote viewers nor OpenCode's nudge need to hear.
        if !resized {
            return Ok(());
        }

        remote_hub.publish(&id, || {
            serde_json::json!({
                "type": "pty_resize",
                "ptyId": &id,
                "cols": cols.max(1),
                "rows": rows.max(1),
            })
        });

        // Delay the OpenCode Ctrl+L past SIGWINCH handling; the claim dedupes it with the boot nudge.
        if is_opencode {
            std::thread::sleep(std::time::Duration::from_millis(50));
            let claimed = try_claim_opencode_nudge(&nudge_lock);
            if pty_debug_enabled() {
                let _ = append_spawn_log(
                    &app,
                    &format!(
                        "[pty-debug] {id}: nudge de resize {} (50ms após master.resize)",
                        if claimed {
                            "ENVIADO"
                        } else {
                            "pulado (perdeu a trava)"
                        }
                    ),
                );
            }
            if claimed {
                if let Ok(mut writer) = writer.lock() {
                    let _ = writer.write_all(&[12]);
                    let _ = writer.flush();
                }
            }
        }

        Ok(())
    })
    .await
    .map_err(|error| format!("resize_pty: blocking task failed: {error}"))?
}

fn killed_by_job(result: Result<process_tree::KilledTree, String>) -> bool {
    result.is_ok_and(|killed| killed.by_job)
}

fn terminate_session(session: PtySession) {
    let tree_killed = killed_by_job(process_tree::kill_pty_tree(&session.pty_id));
    process_tree::unregister_pty(&session.pty_id);
    {
        let (lock, cvar) = &*session.read_active;
        if let Ok(mut active) = lock.lock() {
            *active = true;
            cvar.notify_all();
        }
    }
    kill_tree_without_holding_child(&session.child, tree_killed);
}

#[tauri::command]
pub async fn kill_pty(
    app: AppHandle,
    sessions: State<'_, PtySessions>,
    id: String,
) -> Result<(), String> {
    let sessions: PtySessions = Arc::clone(sessions.inner());
    tokio::task::spawn_blocking(move || {
        let session = {
            let mut sessions = sessions
                .lock()
                .map_err(|_| "PTY sessions lock poisoned".to_string())?;
            sessions.remove(&id)
        };

        if let Some(session) = session {
            session.teardown.store(TEARDOWN_KILLED, Ordering::SeqCst);
            terminate_session(session);
        }

        delete_scrollback(&app, &id)
    })
    .await
    .map_err(|error| format!("kill_pty: blocking task failed: {error}"))?
}

/// Removes several PTYs from shared state in one IPC call and tears their process trees down in
/// parallel. Group standby must not fire dozens of independent best-effort requests and then erase
/// the only IDs that could retry them.
#[tauri::command]
pub async fn kill_ptys(
    app: AppHandle,
    sessions: State<'_, PtySessions>,
    ids: Vec<String>,
) -> Result<Vec<String>, String> {
    let sessions: PtySessions = Arc::clone(sessions.inner());
    tokio::task::spawn_blocking(move || {
        let unique_ids = ids.into_iter().collect::<std::collections::HashSet<_>>();
        let drained = {
            let mut sessions = sessions
                .lock()
                .map_err(|_| "PTY sessions lock poisoned".to_string())?;
            unique_ids
                .iter()
                .filter_map(|id| sessions.remove(id).map(|session| (id.clone(), session)))
                .collect::<Vec<_>>()
        };

        let (done, finished) = std::sync::mpsc::channel::<String>();
        for (id, session) in drained {
            session.teardown.store(TEARDOWN_KILLED, Ordering::SeqCst);
            let done = done.clone();
            let _ = std::thread::Builder::new()
                .name("alethe-pty-batch-kill".to_string())
                .spawn(move || {
                    terminate_session(session);
                    let _ = done.send(id);
                });
        }
        drop(done);

        let deadline = Instant::now() + Duration::from_secs(8);
        let mut completed = Vec::new();
        while completed.len() < unique_ids.len() {
            let remaining = deadline.saturating_duration_since(Instant::now());
            if remaining.is_zero() {
                break;
            }
            match finished.recv_timeout(remaining) {
                Ok(id) => completed.push(id),
                Err(_) => break,
            }
        }
        for id in &unique_ids {
            let _ = delete_scrollback(&app, id);
        }
        Ok(completed)
    })
    .await
    .map_err(|error| format!("kill_ptys: batch task failed: {error}"))?
}

///

pub fn suspend_session(app: &AppHandle, sessions: &PtySessions, id: &str) -> Result<bool, String> {
    suspend_session_with_reason(app, sessions, id, "user-request")
}

pub fn suspend_session_with_reason(
    app: &AppHandle,
    sessions: &PtySessions,
    id: &str,
    reason: &'static str,
) -> Result<bool, String> {
    let session = {
        let mut sessions = sessions
            .lock()
            .map_err(|_| "PTY sessions lock poisoned".to_string())?;
        sessions.remove(id)
    };
    let Some(session) = session else {
        return Ok(false);
    };

    session.teardown.store(TEARDOWN_SUSPENDED, Ordering::SeqCst);
    let tree_killed = killed_by_job(process_tree::kill_pty_tree(&session.pty_id));
    kill_tree_without_holding_child(&session.child, tree_killed);
    {
        let (lock, cvar) = &*session.read_active;
        if let Ok(mut active) = lock.lock() {
            *active = true;
            cvar.notify_all();
        }
    }
    // Close the pseudoconsole BEFORE waiting on the barrier. On Windows ConPTY,
    // killing the child does not close the output pipe — the blocking reader
    // stays in read() until the master (HPCON) is dropped. Holding the session
    // across the wait would deadlock the reader against its own flush barrier.
    let reader_done = Arc::clone(&session.reader_done);
    drop(session);

    let (done_lock, done_ready) = &*reader_done;
    let done = done_lock
        .lock()
        .map_err(|_| "PTY reader barrier lock poisoned".to_string())?;
    let (done, timeout) = done_ready
        .wait_timeout_while(done, Duration::from_secs(5), |status| status.is_none())
        .map_err(|_| "PTY reader barrier lock poisoned".to_string())?;
    if timeout.timed_out() && done.is_none() {
        return Err("PTY reader flush barrier timed out".to_string());
    }
    if *done != Some(true) {
        return Err("PTY reader failed to persist scrollback".to_string());
    }
    let _ = app.emit(
        "resource://pty-suspended",
        PtySuspendedPayload {
            id: id.to_string(),
            reason,
        },
    );
    let _ = append_spawn_log(app, &format!("suspend id={id} reason={reason}"));
    if let Ok(mut sessions) = sessions.lock() {
        sessions.remove(id);
    }
    Ok(true)
}

#[tauri::command]
pub async fn suspend_pty(
    app: AppHandle,
    sessions: State<'_, PtySessions>,
    id: String,
) -> Result<bool, String> {
    let sessions: PtySessions = Arc::clone(sessions.inner());
    tokio::task::spawn_blocking(move || suspend_session(&app, &sessions, &id))
        .await
        .map_err(|error| format!("suspend_pty: blocking task failed: {error}"))?
}

#[tauri::command]
pub async fn get_pty_cwd(
    sessions: State<'_, PtySessions>,
    id: String,
) -> Result<Option<String>, String> {
    let sessions: PtySessions = Arc::clone(sessions.inner());
    let result = tokio::task::spawn_blocking(move || {
        use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
        let sessions = sessions.lock().ok()?;
        let session = sessions.get(&id)?;
        let pid_u32 = session.child.lock().ok()?.process_id()?;
        drop(sessions);

        let mut sys = System::new();
        let pid = Pid::from_u32(pid_u32);
        sys.refresh_processes_specifics(
            ProcessesToUpdate::Some(&[pid]),
            ProcessRefreshKind::new().with_cwd(sysinfo::UpdateKind::Always),
        );
        let cwd = sys.process(pid)?.cwd()?.to_string_lossy().to_string();
        Some(cwd)
    })
    .await
    .unwrap_or(None);
    Ok(result)
}

#[tauri::command]
pub fn set_pty_read_state(
    sessions: State<'_, PtySessions>,
    id: String,
    active: bool,
) -> Result<(), String> {
    let sessions = sessions
        .lock()
        .map_err(|_| "PTY sessions lock poisoned".to_string())?;
    if let Some(session) = sessions.get(&id) {
        let (lock, cvar) = &*session.read_active;
        if let Ok(mut read_active) = lock.lock() {
            *read_active = active;
            if active {
                cvar.notify_all();
            }
        }
    }
    Ok(())
}

#[tauri::command]
/// Returns whether the flag was applied. `false` means the session was not there to receive it —
/// the caller must not assume the stream is now on, because output gating stays as it was.
pub fn set_pty_visible(
    sessions: State<'_, PtySessions>,
    id: String,
    visible: bool,
) -> Result<bool, String> {
    let sessions = sessions
        .lock()
        .map_err(|_| "PTY sessions lock poisoned".to_string())?;
    match sessions.get(&id) {
        Some(session) => {
            session.set_visible(visible);
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command]
pub fn resume_pty_output(
    sessions: State<'_, PtySessions>,
    id: String,
) -> Result<Option<String>, String> {
    let sessions = sessions
        .lock()
        .map_err(|_| "PTY sessions lock poisoned".to_string())?;
    Ok(sessions.get(&id).and_then(PtySession::resume_output))
}

#[tauri::command]
pub async fn set_pty_priority(
    _sessions: State<'_, PtySessions>,
    _id: String,
    _active: bool,
) -> Result<(), String> {
    let _sessions: PtySessions = Arc::clone(_sessions.inner());
    tokio::task::spawn_blocking(move || {
        #[cfg(windows)]
        unsafe {
            let sessions = _sessions
                .lock()
                .map_err(|_| "PTY sessions lock poisoned".to_string())?;
            if let Some(session) = sessions.get(&_id) {
                if let Ok(child) = session.child.lock() {
                    if let Some(pid) = child.process_id() {
                        use windows_sys::Win32::Foundation::CloseHandle;
                        use windows_sys::Win32::System::Threading::{
                            OpenProcess, SetPriorityClass, IDLE_PRIORITY_CLASS,
                            NORMAL_PRIORITY_CLASS, PROCESS_SET_INFORMATION,
                        };

                        let handle = OpenProcess(PROCESS_SET_INFORMATION, 0, pid);
                        if !handle.is_null() {
                            let priority = if _active {
                                NORMAL_PRIORITY_CLASS
                            } else {
                                IDLE_PRIORITY_CLASS
                            };
                            let _ = SetPriorityClass(handle, priority);
                            let _ = CloseHandle(handle);
                        }
                    }
                }
            }
        }
        Ok(())
    })
    .await
    .map_err(|error| format!("set_pty_priority: blocking task failed: {error}"))?
}

#[tauri::command]
pub async fn list_pty_processes(
    sessions: State<'_, PtySessions>,
) -> Result<Vec<PtyProcessSnapshot>, String> {
    // Runs off the async runtime; returns an empty list if the blocking task fails.
    let sessions: PtySessions = Arc::clone(sessions.inner());
    let result: Vec<PtyProcessSnapshot> = tokio::task::spawn_blocking(move || {
        use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

        let raw = {
            let Ok(sessions) = sessions.lock() else {
                return Vec::new();
            };
            sessions
                .iter()
                .map(|(id, session)| {
                    // try_lock, not lock: this snapshot is telemetry and it runs while holding
                    // the global session lock, which every keystroke needs. Waiting here for a
                    // busy child would stop the whole app from accepting input to report a pid.
                    let pid = session
                        .child
                        .try_lock()
                        .ok()
                        .and_then(|child| child.process_id());
                    (
                        id.clone(),
                        pid,
                        session.command.clone(),
                        session.cwd.clone(),
                    )
                })
                .collect::<Vec<_>>()
        };

        let pids = raw
            .iter()
            .filter_map(|(_, pid, _, _)| pid.map(Pid::from_u32))
            .collect::<Vec<_>>();
        let mut sys = System::new();
        if !pids.is_empty() {
            sys.refresh_processes_specifics(
                ProcessesToUpdate::Some(&pids),
                ProcessRefreshKind::new()
                    .with_memory()
                    .with_cmd(sysinfo::UpdateKind::OnlyIfNotSet),
            );
        }

        raw.into_iter()
            .map(|(id, pid, command, cwd)| {
                let process = pid.and_then(|pid| sys.process(Pid::from_u32(pid)));
                let memory_mb = process
                    .map(|process| process.memory() as f64 / 1024.0 / 1024.0)
                    .unwrap_or(0.0);
                let process_name =
                    process.map(|process| process.name().to_string_lossy().to_string());
                let cmdline = process.map(|process| {
                    process
                        .cmd()
                        .iter()
                        .map(|part| part.to_string_lossy())
                        .collect::<Vec<_>>()
                        .join(" ")
                });
                PtyProcessSnapshot {
                    id,
                    pid,
                    command,
                    cwd,
                    process_name,
                    cmdline,
                    memory_mb,
                    alive: process.is_some(),
                }
            })
            .collect()
    })
    .await
    .unwrap_or_default();
    Ok(result)
}

pub fn load_scrollback(app: &AppHandle, id: &str) -> Result<VecDeque<u8>, String> {
    let path = scrollback_path(app, id)?;
    Ok(read_file_tail(&path, SCROLLBACK_CAP_BYTES)?.into())
}

/// The last `max_bytes` of `path`, read from a seek instead of loading the whole file (it can
/// reach twice the cap before compaction). A missing file reads as empty.
fn read_file_tail(path: &Path, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let len = file.metadata().map_err(|error| error.to_string())?.len();
    let start = len.saturating_sub(max_bytes as u64);
    file.seek(SeekFrom::Start(start))
        .map_err(|error| error.to_string())?;
    let mut bytes = Vec::with_capacity((len - start) as usize);
    file.read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    Ok(bytes)
}

/// Copies the last `max_bytes` of the in-memory scrollback through `as_slices`, without
/// `make_contiguous`, which moves the whole ring while the PTY's reader waits on the lock.
fn deque_tail(data: &VecDeque<u8>, max_bytes: usize) -> Vec<u8> {
    let skip = data.len().saturating_sub(max_bytes);
    let (front, back) = data.as_slices();
    let mut tail = Vec::with_capacity(data.len() - skip);
    if skip < front.len() {
        tail.extend_from_slice(&front[skip..]);
        tail.extend_from_slice(back);
    } else {
        tail.extend_from_slice(&back[skip - front.len()..]);
    }
    tail
}

/// Decodes a tail cut at an arbitrary byte, dropping a split character at its start.
fn lossy_from_char_boundary(bytes: &[u8]) -> String {
    let start = align_to_char_boundary(bytes, 0);
    String::from_utf8_lossy(&bytes[start..]).into_owned()
}

enum ScrollbackWrite {
    Append {
        path: PathBuf,
        bytes: Vec<u8>,
    },

    Overwrite {
        path: PathBuf,
        bytes: Vec<u8>,
    },

    /// Drops queued appends and the open file of a scrollback that is about to be deleted.
    Forget {
        path: PathBuf,
    },

    Barrier(std::sync::mpsc::Sender<()>),
}

/// Bound of the writer's queue. Appends that do not fit stay in the PTY's pending buffer and go
/// with its next flush, so a slow disk holds memory per PTY instead of in an unbounded queue.
const SCROLLBACK_QUEUE_LEN: usize = 256;
/// Most messages taken from the queue in one pass; appends to one file within it are merged.
const SCROLLBACK_WRITE_BATCH: usize = 512;
/// Most scrollback files kept open at once; the least recently written one is closed past it.
const MAX_OPEN_SCROLLBACKS: usize = 64;

/// Runs `write` and, only when the folder is missing (deleted while the PTY was running), creates
/// it and tries once more. The folder is normally created once, when the path is resolved.
fn with_scrollback_dir<T>(
    path: &Path,
    write: impl Fn() -> std::io::Result<T>,
) -> std::io::Result<T> {
    match write() {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            write()
        }
        other => other,
    }
}

fn scrollback_tmp_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".tmp");
    path.with_file_name(name)
}

/// Writes `bytes` to a temporary file beside `path` and renames it over `path`, so a crash or a
/// full disk mid-write leaves the previous scrollback instead of a truncated one.
fn write_scrollback_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = scrollback_tmp_path(path);
    let result = with_scrollback_dir(path, || {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()
    })
    .and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

struct OpenScrollback {
    file: fs::File,
    len: u64,
    last_used: u64,
}

/// The writer thread's state: one open append handle per scrollback file instead of reopening the
/// file for every flush.
#[derive(Default)]
struct ScrollbackFiles {
    open: HashMap<PathBuf, OpenScrollback>,
    clock: u64,
}

impl ScrollbackFiles {
    fn append(&mut self, path: &Path, bytes: &[u8]) {
        self.clock += 1;
        if !self.open.contains_key(path) {
            let open = || fs::OpenOptions::new().create(true).append(true).open(path);
            let Ok(file) = with_scrollback_dir(path, open) else {
                return;
            };
            let len = file.metadata().map(|m| m.len()).unwrap_or(0);
            self.evict_if_full();
            self.open.insert(
                path.to_path_buf(),
                OpenScrollback {
                    file,
                    len,
                    last_used: 0,
                },
            );
        }
        let Some(entry) = self.open.get_mut(path) else {
            return;
        };
        entry.last_used = self.clock;
        if entry.file.write_all(bytes).is_err() {
            // Reopened on the next append, in case the file or its folder went away.
            self.open.remove(path);
            return;
        }
        entry.len += bytes.len() as u64;
        if entry.len > SCROLLBACK_COMPACT_BYTES {
            self.open.remove(path);
            compact_scrollback(path);
        }
    }

    fn overwrite(&mut self, path: &Path, bytes: &[u8]) {
        self.open.remove(path);
        let _ = write_scrollback_atomically(path, bytes);
    }

    fn close(&mut self, path: &Path) {
        self.open.remove(path);
    }

    fn evict_if_full(&mut self) {
        if self.open.len() < MAX_OPEN_SCROLLBACKS {
            return;
        }
        let oldest = self
            .open
            .iter()
            .min_by_key(|(_, entry)| entry.last_used)
            .map(|(path, _)| path.clone());
        if let Some(path) = oldest {
            self.open.remove(&path);
        }
    }

    /// Applies one pass of queued writes. Appends to the same file are merged into one write,
    /// and appends queued before an overwrite or a forget of their file are dropped, since the
    /// file ends up replaced or deleted anyway.
    fn apply(&mut self, batch: Vec<ScrollbackWrite>) {
        let mut appends: Vec<(PathBuf, Vec<u8>)> = Vec::new();
        for write in batch {
            match write {
                ScrollbackWrite::Append { path, bytes } => {
                    match appends.iter_mut().find(|(queued, _)| *queued == path) {
                        Some((_, queued)) => queued.extend_from_slice(&bytes),
                        None => appends.push((path, bytes)),
                    }
                }
                ScrollbackWrite::Overwrite { path, bytes } => {
                    appends.retain(|(queued, _)| *queued != path);
                    self.overwrite(&path, &bytes);
                }
                ScrollbackWrite::Forget { path } => {
                    appends.retain(|(queued, _)| *queued != path);
                    self.close(&path);
                }
                ScrollbackWrite::Barrier(done) => {
                    self.flush_appends(&mut appends);
                    let _ = done.send(());
                }
            }
        }
        self.flush_appends(&mut appends);
    }

    fn flush_appends(&mut self, appends: &mut Vec<(PathBuf, Vec<u8>)>) {
        for (path, bytes) in appends.drain(..) {
            self.append(&path, &bytes);
        }
    }
}

/// Keeps the last `SCROLLBACK_CAP_BYTES` of a file that grew past the compaction size, reading
/// only that tail and replacing the file atomically.
fn compact_scrollback(path: &Path) {
    let Ok(len) = fs::metadata(path).map(|m| m.len()) else {
        return;
    };
    if len <= SCROLLBACK_CAP_BYTES as u64 {
        return;
    }
    if let Ok(tail) = read_file_tail(path, SCROLLBACK_CAP_BYTES) {
        let _ = write_scrollback_atomically(path, &tail);
    }
}

fn scrollback_writer() -> &'static std::sync::mpsc::SyncSender<ScrollbackWrite> {
    static WRITER: std::sync::OnceLock<std::sync::mpsc::SyncSender<ScrollbackWrite>> =
        std::sync::OnceLock::new();
    WRITER.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::sync_channel::<ScrollbackWrite>(SCROLLBACK_QUEUE_LEN);
        thread::spawn(move || {
            let mut files = ScrollbackFiles::default();
            while let Ok(first) = rx.recv() {
                let mut batch = vec![first];
                while batch.len() < SCROLLBACK_WRITE_BATCH {
                    match rx.try_recv() {
                        Ok(write) => batch.push(write),
                        Err(_) => break,
                    }
                }
                files.apply(batch);
            }
        });
        tx
    })
}

pub(crate) fn wait_for_scrollback_writer() -> Result<(), String> {
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    scrollback_writer()
        .send(ScrollbackWrite::Barrier(done_tx))
        .map_err(|_| "scrollback writer unavailable".to_string())?;
    done_rx
        .recv_timeout(std::time::Duration::from_secs(3))
        .map_err(|_| "scrollback writer barrier timed out".to_string())
}

pub fn push_scrollback(
    app: &AppHandle,
    id: &str,
    scrollback: &Arc<Mutex<ScrollbackBuffer>>,
    data: &[u8],
) -> Result<(), String> {
    let mut buffer = scrollback
        .lock()
        .map_err(|_| "PTY scrollback lock poisoned".to_string())?;
    buffer.data.extend(data);

    if buffer.data.len() > SCROLLBACK_CAP_BYTES {
        let excess = buffer.data.len() - SCROLLBACK_CAP_BYTES;
        buffer.data.drain(..excess);
    }

    buffer.pending.extend_from_slice(data);
    buffer.dirty = true;

    if buffer.last_flush.elapsed().as_millis() < SCROLLBACK_FLUSH_INTERVAL_MS {
        return Ok(());
    }

    if buffer.data.capacity() > SCROLLBACK_CAP_BYTES * 2 {
        buffer.data.shrink_to(SCROLLBACK_CAP_BYTES);
    }
    let bytes = std::mem::take(&mut buffer.pending);
    buffer.last_flush = Instant::now();
    buffer.dirty = false;

    if bytes.is_empty() {
        return Ok(());
    }

    let path = scrollback_target(app, id, &mut buffer)?;
    // Never blocks the output loop: on a full queue the bytes stay pending for the next flush.
    if let Err(std::sync::mpsc::TrySendError::Full(ScrollbackWrite::Append { bytes, .. })) =
        scrollback_writer().try_send(ScrollbackWrite::Append { path, bytes })
    {
        buffer.pending = bytes;
        buffer.dirty = true;
    }
    Ok(())
}

pub fn flush_scrollback(
    app: &AppHandle,
    id: &str,
    scrollback: &Arc<Mutex<ScrollbackBuffer>>,
) -> Result<(), String> {
    let mut buffer = scrollback
        .lock()
        .map_err(|_| "PTY scrollback lock poisoned".to_string())?;
    if !buffer.dirty {
        return Ok(());
    }

    let bytes = buffer.data.iter().copied().collect::<Vec<_>>();
    buffer.pending.clear();
    buffer.last_flush = Instant::now();
    buffer.dirty = false;
    let path = scrollback_target(app, id, &mut buffer)?;
    drop(buffer);

    let _ = scrollback_writer().send(ScrollbackWrite::Overwrite { path, bytes });
    Ok(())
}

pub fn delete_scrollback(app: &AppHandle, id: &str) -> Result<(), String> {
    let path = scrollback_path(app, id)?;
    // Close the writer's handle and drop its queued appends first, so it neither keeps the file
    // open (Windows would hold the name) nor writes it back after the delete.
    if scrollback_writer()
        .send(ScrollbackWrite::Forget { path: path.clone() })
        .is_ok()
    {
        let _ = wait_for_scrollback_writer();
    }
    if path.exists() {
        fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    let _ = scrollback_dir(app);
    Ok(())
}

pub fn cleanup_orphan_scrollback(app: &AppHandle) {
    let Ok(dir) = scrollback_dir(app) else {
        return;
    };
    if !dir.is_dir() {
        return;
    }
    let projects_text = match crate::paths::projects_file_path(app) {
        Ok(path) => fs::read_to_string(&path).unwrap_or_default(),
        Err(_) => return,
    };

    if projects_text.is_empty() {
        return;
    }
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        // Left by a write interrupted before its rename; the .bin beside it is intact.
        if path.to_string_lossy().ends_with(".bin.tmp") {
            let _ = fs::remove_file(&path);
            continue;
        }
        if path.extension().and_then(|e| e.to_str()) != Some("bin") {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if !projects_text.contains(stem) {
            let _ = fs::remove_file(&path);
        }
    }
}

/// How long shutdown waits for terminal processes to die before giving up on them.
const SHUTDOWN_KILL_TIMEOUT: Duration = Duration::from_secs(4);

/// Removes every session from shared state immediately and terminates their process trees in
/// parallel, waiting at most `SHUTDOWN_KILL_TIMEOUT`. The caller's thread blocks for that wait, so
/// the app hides its windows first (#275). Returns how many sessions it tore down.
pub fn kill_all_sessions_background(sessions: &PtySessions) -> usize {
    let drained = sessions
        .lock()
        .ok()
        .map(|mut sessions| {
            sessions
                .drain()
                .map(|(_, session)| session)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();

    if drained.is_empty() {
        return 0;
    }

    // One thread per session, then wait for them. Two reasons this is not fire-and-forget:
    // terminating a session runs `taskkill` and waits for it, so doing them in sequence costs the
    // sum of every kill; and a detached thread dies with the process, which on shutdown is
    // immediate — the agents were simply left running, and the next attempt to resume one of their
    // sessions found the old process still holding it.
    let total = drained.len();
    let (done, finished) = std::sync::mpsc::channel::<()>();
    for session in drained {
        session.teardown.store(TEARDOWN_SHUTDOWN, Ordering::SeqCst);
        let done = done.clone();
        let _ = std::thread::Builder::new()
            .name("alethe-pty-shutdown".to_string())
            .spawn(move || {
                terminate_session(session);
                let _ = done.send(());
            });
    }
    drop(done);

    // Bounded: a kill that will not finish must not hold the window open forever.
    let deadline = Instant::now() + SHUTDOWN_KILL_TIMEOUT;
    for _ in 0..total {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() || finished.recv_timeout(remaining).is_err() {
            break;
        }
    }
    total
}

static JOB_GUARD_ACTIVE: OnceLock<bool> = OnceLock::new();

pub fn job_guard_active() -> bool {
    JOB_GUARD_ACTIVE.get().copied().unwrap_or(false)
}

// Every PTY child inherits a kill-on-close job, so terminals die with the app.
#[cfg(windows)]
pub fn install_kill_on_close_guard() {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation,
        SetInformationJobObject, JOBOBJECT_EXTENDED_LIMIT_INFORMATION,
        JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcess;

    let active = unsafe {
        let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
        if job.is_null() {
            eprintln!("[pty] install_kill_on_close_guard: CreateJobObjectW failed (GetLastError not captured)");
            false
        } else {
            let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
                size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            ) == 0
            {
                eprintln!("[pty] install_kill_on_close_guard: SetInformationJobObject failed");
                let _ = CloseHandle(job);
                false
            } else if AssignProcessToJobObject(job, GetCurrentProcess()) != 0 {
                // Keep the handle open for the app lifetime; closing it kills every terminal.
                let _ = PTY_JOB_HANDLE.set(job as isize);
                true
            } else {
                eprintln!(
                    "[pty] install_kill_on_close_guard: AssignProcessToJobObject failed; \
                     the orphan terminal safety net is INACTIVE for this session"
                );
                let _ = CloseHandle(job);
                false
            }
        }
    };
    let _ = JOB_GUARD_ACTIVE.set(active);
}

#[cfg(not(windows))]
pub fn install_kill_on_close_guard() {
    // On Linux there is no equivalent of a Windows Job Object. Instead, the shutdown
    // handler in lib.rs calls kill_all_sessions_background() on ExitRequested, which
    // now works thanks to the SIGTERM/SIGKILL process-group kill in kill_process_tree.
    // On the next startup, sweep_orphans_from_previous_session() kills any grandchild
    // processes that escaped the previous shutdown.
    let _ = JOB_GUARD_ACTIVE.set(true);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn env_preview_truncates_on_char_boundaries() {
        let path = format!("{}é\\José\\bin", "a".repeat(239));
        let preview = env_preview(&path, 240);
        assert_eq!(preview.chars().count(), 240);
        assert!(path.starts_with(&preview));
        assert_eq!(env_preview("ção", 240), "ção");
    }

    fn output_gate() -> (AtomicBool, Mutex<HiddenOutput>) {
        (AtomicBool::new(true), Mutex::new(HiddenOutput::default()))
    }

    fn record(hidden: &Mutex<HiddenOutput>, text: &str) {
        hidden.lock().unwrap().record(text);
    }

    #[test]
    fn resume_returns_exactly_what_was_missed_while_hidden() {
        let (visible, hidden) = output_gate();
        set_output_visible(&visible, &hidden, false);
        record(&hidden, "one ");
        record(&hidden, "two");
        assert_eq!(
            resume_hidden_output(&visible, &hidden).as_deref(),
            Some("one two")
        );
        assert!(visible.load(Ordering::SeqCst));
        assert_eq!(resume_hidden_output(&visible, &hidden), None);
    }

    #[test]
    fn resume_gives_up_when_another_path_showed_the_pane_first() {
        let (visible, hidden) = output_gate();
        set_output_visible(&visible, &hidden, false);
        record(&hidden, "missed");
        set_output_visible(&visible, &hidden, true);
        assert_eq!(resume_hidden_output(&visible, &hidden), None);
    }

    #[test]
    fn resume_gives_up_when_the_backlog_overflowed() {
        let (visible, hidden) = output_gate();
        set_output_visible(&visible, &hidden, false);
        record(&hidden, &"x".repeat(HIDDEN_OUTPUT_CAP));
        record(&hidden, "y");
        assert_eq!(resume_hidden_output(&visible, &hidden), None);
    }

    #[test]
    fn hiding_again_starts_a_fresh_backlog() {
        let (visible, hidden) = output_gate();
        set_output_visible(&visible, &hidden, false);
        record(&hidden, "old");
        set_output_visible(&visible, &hidden, true);
        set_output_visible(&visible, &hidden, false);
        record(&hidden, "new");
        assert_eq!(
            resume_hidden_output(&visible, &hidden).as_deref(),
            Some("new")
        );
    }

    // A forced resize to the size the pty already has must not reach it: on ConPTY every resize
    // repaints the viewport (#303). A real size change, or one undoing another viewer's, still does.
    #[test]
    fn a_same_size_resize_never_reaches_the_pty() {
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .expect("a pty");
        let master = &*pair.master;
        assert!(!apply_pty_size(master, 80, 24).unwrap());
        assert!(apply_pty_size(master, 100, 30).unwrap());
        assert!(!apply_pty_size(master, 100, 30).unwrap());
        let size = master.get_size().unwrap();
        assert_eq!((size.cols, size.rows), (100, 30));
        // A zero dimension is clamped the way the resize always was.
        assert!(apply_pty_size(master, 0, 0).unwrap());
        assert!(!apply_pty_size(master, 1, 1).unwrap());
    }

    #[cfg(not(windows))]
    #[test]
    fn process_group_target_never_widens_to_every_process() {
        assert_eq!(process_group_target(1234), Some(-1234));
        assert_eq!(process_group_target(0), None);
        assert_eq!(process_group_target(1), None);
        assert_eq!(process_group_target(u32::MAX), None);
    }

    #[cfg(not(windows))]
    #[test]
    fn kill_process_tree_ends_the_whole_group() {
        use std::os::unix::process::{CommandExt, ExitStatusExt};
        // Its own group, like the setsid() portable-pty does for a real shell.
        let mut child = std::process::Command::new("sleep")
            .arg("30")
            .process_group(0)
            .spawn()
            .unwrap();
        kill_process_tree(child.id());
        assert_eq!(child.wait().unwrap().signal(), Some(libc::SIGTERM));
    }

    /// Guards the invariant that made every terminal stop accepting keystrokes at once:
    /// `kill_process_tree` runs `taskkill` and waits for it, and holding the child lock across
    /// that stalled the snapshot path, which holds the global session lock that every write needs.
    /// Guards the reason agents outlived the app: shutdown spawned a detached thread that killed
    /// sessions one after another, and the process exited before it got through them. The next
    /// attempt to resume one of those sessions then found the old process still holding it.
    #[test]
    fn shutdown_waits_for_the_kills_it_started() {
        let source = include_str!("pty.rs");
        let body = source
            .split("pub fn kill_all_sessions_background")
            .nth(1)
            .expect("the shutdown path exists");
        let body = &body[..body.len().min(2200)];

        assert!(
            body.contains("recv_timeout"),
            "shutdown must wait for the kills: a detached thread dies with the process"
        );
        assert!(
            !body.contains(
                "for session in drained {
                terminate_session"
            ),
            "kills must not run one after another: each waits on taskkill, so the cost adds up"
        );
    }

    #[test]
    fn a_kill_never_runs_while_the_child_lock_is_held() {
        let source = include_str!("pty.rs");
        for (index, _) in source.match_indices("child.lock()") {
            let tail = &source[index..];
            let statement_end = tail.find(';').unwrap_or(tail.len());
            let guard_scope = tail.find('{').unwrap_or(tail.len());
            if statement_end < guard_scope {
                continue;
            }
            let block_end = tail
                .find(
                    "
    }",
                )
                .unwrap_or(tail.len().min(600));
            let block = &tail[..block_end.min(600)];
            assert!(
                !block.contains("kill_process_tree("),
                "a child lock is held across kill_process_tree near byte {index};                  read the pid, release the lock, then kill"
            );
        }
    }

    /// The snapshot paths run under the global session lock, so they must never wait on a child.
    #[test]
    fn telemetry_never_waits_on_a_child_lock() {
        let source = include_str!("pty.rs");
        let snapshot = source
            .split("fn list_pty_processes")
            .nth(1)
            .expect("list_pty_processes exists");
        let body = &snapshot[..snapshot.len().min(2000)];
        assert!(
            !body.contains(
                ".child
                        .lock()"
            ),
            "the process snapshot must use try_lock: it holds the lock every keystroke needs"
        );
    }

    #[test]
    fn exit_reason_reports_exited_when_no_teardown_was_requested() {
        assert_eq!(exit_reason(TEARDOWN_NORMAL), "exited");
    }

    #[test]
    fn exit_reason_preserves_every_teardown_flag() {
        assert_eq!(exit_reason(TEARDOWN_KILLED), "killed");
        assert_eq!(exit_reason(TEARDOWN_SUSPENDED), "suspended");
        assert_eq!(exit_reason(TEARDOWN_RESTARTED), "restarted");
    }

    #[test]
    fn the_watcher_never_closes_a_session_whose_child_is_still_running() {
        assert!(!watcher_should_close(false, 0));
        assert!(!watcher_should_close(false, 10_000));
    }

    /// The child can die with its last lines still buffered, so closing on the spot would
    /// truncate an installer's or an agent's final output.
    #[test]
    fn the_watcher_waits_out_the_drain_grace_before_closing() {
        assert!(!watcher_should_close(true, 0));
        assert!(!watcher_should_close(true, 499));
        assert!(watcher_should_close(true, 500));
        assert!(watcher_should_close(true, 1_500));
    }

    /// Same invariant the kill path has: the snapshot and keystroke paths queue behind this lock,
    /// so the watcher may only peek at the child and must sleep with the guard released.
    #[test]
    fn the_child_watcher_never_holds_the_child_lock_across_a_wait() {
        let source = include_str!("pty.rs");
        let probe = source
            .split("fn child_has_exited")
            .nth(1)
            .expect("the watcher probe exists");
        let probe = &probe[..probe.find("\n}").unwrap_or(probe.len())];

        assert!(
            probe.contains("try_wait"),
            "the watcher must poll the child, never block on it"
        );
        assert!(
            !probe.contains("child.wait()"),
            "a blocking wait under the child lock stalls every terminal in the app"
        );
        assert!(
            !probe.contains("thread::sleep"),
            "the poll sleep must run outside the child lock"
        );
    }

    #[test]
    fn the_child_watcher_is_scoped_to_wsl_sessions() {
        let source = include_str!("pty.rs");
        let spawn = source
            .split("let watch_child_exit = wsl_target.is_some();")
            .nth(1)
            .expect("the watcher is gated on the WSL target");
        let body = &spawn[..spawn.len().min(600)];

        assert!(
            body.contains("if watch_child_exit {"),
            "the watcher thread must only be spawned for WSL sessions"
        );
        assert!(
            body.contains("child_has_exited"),
            "the gated block must be the one that polls the child"
        );
    }

    #[test]
    fn a_lone_chunk_is_emitted_without_waiting_for_the_window() {
        assert!(!pty_stream_is_busy(false, None));
        assert!(!pty_stream_is_busy(false, Some(Duration::from_millis(500))));
    }

    #[test]
    fn a_burst_waits_for_the_window() {
        assert!(pty_stream_is_busy(true, None));
        assert!(pty_stream_is_busy(false, Some(Duration::from_millis(3))));
        assert!(!pty_stream_is_busy(false, Some(PTY_BATCH_WINDOW)));
    }

    #[test]
    fn the_batch_loop_does_not_sleep_between_emits() {
        let source = include_str!("pty.rs");
        let needle = ["tokio::time::sleep(Duration::from_millis(", "2))"].concat();
        assert!(!source.contains(&needle));
    }

    #[test]
    fn a_missing_scrollback_folder_is_created_on_write() {
        let dir = std::env::temp_dir().join(format!("alethe-scrollback-{}", nanoid::nanoid!()));
        let path = dir.join("nested").join("pty.bin");
        let mut files = ScrollbackFiles::default();
        files.append(&path, b"hello");
        assert_eq!(fs::read(&path).unwrap(), b"hello");
        files.append(&path, b" world");
        assert_eq!(fs::read(&path).unwrap(), b"hello world");
        let _ = fs::remove_dir_all(&dir);
    }

    fn scrollback_test_dir() -> PathBuf {
        std::env::temp_dir().join(format!("alethe-scrollback-{}", nanoid::nanoid!()))
    }

    #[test]
    fn queued_appends_to_one_file_are_written_in_order_as_one() {
        let dir = scrollback_test_dir();
        let a = dir.join("a.bin");
        let b = dir.join("b.bin");
        let mut files = ScrollbackFiles::default();
        files.apply(vec![
            ScrollbackWrite::Append {
                path: a.clone(),
                bytes: b"1".to_vec(),
            },
            ScrollbackWrite::Append {
                path: b.clone(),
                bytes: b"x".to_vec(),
            },
            ScrollbackWrite::Append {
                path: a.clone(),
                bytes: b"2".to_vec(),
            },
        ]);
        assert_eq!(fs::read(&a).unwrap(), b"12");
        assert_eq!(fs::read(&b).unwrap(), b"x");
        assert_eq!(files.open.len(), 2);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn an_overwrite_replaces_earlier_appends_and_later_ones_follow_it() {
        let dir = scrollback_test_dir();
        let path = dir.join("pty.bin");
        let mut files = ScrollbackFiles::default();
        let (done_tx, done_rx) = std::sync::mpsc::channel();
        files.apply(vec![
            ScrollbackWrite::Append {
                path: path.clone(),
                bytes: b"stale".to_vec(),
            },
            ScrollbackWrite::Overwrite {
                path: path.clone(),
                bytes: b"full".to_vec(),
            },
            ScrollbackWrite::Append {
                path: path.clone(),
                bytes: b"+new".to_vec(),
            },
            ScrollbackWrite::Barrier(done_tx),
        ]);
        assert!(done_rx.try_recv().is_ok());
        assert_eq!(fs::read(&path).unwrap(), b"full+new");
        assert!(!scrollback_tmp_path(&path).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_forgotten_scrollback_drops_its_queued_appends_and_handle() {
        let dir = scrollback_test_dir();
        let path = dir.join("pty.bin");
        let mut files = ScrollbackFiles::default();
        files.append(&path, b"kept");
        files.apply(vec![
            ScrollbackWrite::Append {
                path: path.clone(),
                bytes: b"dropped".to_vec(),
            },
            ScrollbackWrite::Forget { path: path.clone() },
        ]);
        assert!(files.open.is_empty());
        assert_eq!(fs::read(&path).unwrap(), b"kept");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn compaction_keeps_the_tail_through_a_rename() {
        let dir = scrollback_test_dir();
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("pty.bin");
        let mut big = vec![b'a'; SCROLLBACK_CAP_BYTES];
        big.extend_from_slice(b"tail");
        fs::write(&path, &big).unwrap();
        compact_scrollback(&path);
        let after = fs::read(&path).unwrap();
        assert_eq!(after.len(), SCROLLBACK_CAP_BYTES);
        assert!(after.ends_with(b"tail"));
        assert!(!scrollback_tmp_path(&path).exists());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn the_least_recently_written_scrollback_is_closed_past_the_limit() {
        let dir = scrollback_test_dir();
        let mut files = ScrollbackFiles::default();
        for index in 0..=MAX_OPEN_SCROLLBACKS {
            files.append(&dir.join(format!("{index}.bin")), b"x");
        }
        assert_eq!(files.open.len(), MAX_OPEN_SCROLLBACKS);
        assert!(!files.open.contains_key(&dir.join("0.bin")));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn scrollback_cap_keeps_long_agent_chats() {
        assert!(SCROLLBACK_CAP_BYTES >= 4 * 1024 * 1024);
    }

    #[test]
    fn clearing_a_full_scrollback_releases_all_buffered_content() {
        let initial = VecDeque::from(vec![b'x'; SCROLLBACK_CAP_BYTES]);
        let mut buffer = ScrollbackBuffer::new(initial);
        buffer.pending = vec![b'y'; 256 * 1024];
        buffer.dirty = true;

        reset_scrollback_buffer(&mut buffer);

        assert!(buffer.data.is_empty());
        assert!(buffer.pending.is_empty());
        assert!(!buffer.dirty);
    }

    #[test]
    fn valid_utf8_prefix_passes_complete_ascii_and_multibyte() {
        assert_eq!(valid_utf8_prefix_len(b"hello"), 5);

        let cafe = "café".as_bytes();
        assert_eq!(valid_utf8_prefix_len(cafe), cafe.len());
        // Box-drawing "─" (3 bytes) complete.
        let line = "─".as_bytes();
        assert_eq!(valid_utf8_prefix_len(line), 3);
    }

    #[test]
    fn valid_utf8_prefix_stops_before_split_multibyte() {
        assert_eq!(valid_utf8_prefix_len(&[0xC3]), 0);

        assert_eq!(valid_utf8_prefix_len(&[b'a', 0xC3]), 1);

        let grin = "😀".as_bytes();
        assert_eq!(valid_utf8_prefix_len(&grin[..2]), 0);
    }

    #[test]
    fn deque_tail_copies_across_the_ring_seam() {
        // push_front on a ring that starts at slot 0 wraps it, so the bytes sit in two slices.
        let mut data: VecDeque<u8> = VecDeque::new();
        data.extend(b"efgh");
        for byte in b"dcba" {
            data.push_front(*byte);
        }
        assert!(
            !data.as_slices().1.is_empty(),
            "the test needs a wrapped ring"
        );
        assert_eq!(deque_tail(&data, 6), b"cdefgh");
        assert_eq!(deque_tail(&data, 3), b"fgh");
        assert_eq!(deque_tail(&data, 100), b"abcdefgh");
        assert_eq!(deque_tail(&VecDeque::new(), 4), b"");
    }

    #[test]
    fn a_tail_cut_inside_a_character_drops_its_remains() {
        let text = "aãb".as_bytes();
        assert_eq!(lossy_from_char_boundary(&text[2..]), "b");
        assert_eq!(lossy_from_char_boundary(text), "aãb");
    }

    #[test]
    fn file_tail_reads_only_the_end() {
        let dir = std::env::temp_dir().join(format!("alethe-tail-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("scrollback.bin");
        fs::write(&path, b"0123456789").unwrap();
        assert_eq!(read_file_tail(&path, 4).unwrap(), b"6789");
        assert_eq!(read_file_tail(&path, 64).unwrap(), b"0123456789");
        assert!(read_file_tail(&dir.join("missing.bin"), 4)
            .unwrap()
            .is_empty());
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn activity_payload_keeps_only_the_recent_tail() {
        let mut pending = String::new();
        push_activity_tail(&mut pending, "abc", 8);
        push_activity_tail(&mut pending, "defgh", 8);
        assert_eq!(pending, "abcdefgh");
        push_activity_tail(&mut pending, "ij", 8);
        assert_eq!(pending, "cdefghij");
        push_activity_tail(&mut pending, "0123456789", 8);
        assert_eq!(pending, "23456789");
    }

    #[test]
    fn activity_payload_is_cut_at_a_character_boundary() {
        let mut pending = String::new();
        // Two bytes per accented letter: the cut never lands inside one.
        push_activity_tail(&mut pending, "ãéí", 4);
        assert_eq!(pending, "éí");
        push_activity_tail(&mut pending, "aé", 4);
        assert_eq!(pending, "aé");
        push_activity_tail(&mut pending, "ãé", 3);
        assert_eq!(pending, "é");
    }

    #[test]
    fn activity_emit_due_fires_immediately_on_first_call() {
        assert!(activity_emit_due(None, PTY_ACTIVITY_EMIT_INTERVAL_MS));
    }

    #[test]
    fn activity_emit_due_throttles_until_interval_elapses() {
        let just_emitted = Instant::now();
        assert!(!activity_emit_due(
            Some(just_emitted),
            PTY_ACTIVITY_EMIT_INTERVAL_MS
        ));

        let stale =
            Instant::now() - Duration::from_millis(PTY_ACTIVITY_EMIT_INTERVAL_MS as u64 + 1);
        assert!(activity_emit_due(
            Some(stale),
            PTY_ACTIVITY_EMIT_INTERVAL_MS
        ));
    }

    #[test]
    fn valid_utf8_prefix_carry_reassembles_split_char() {
        let full = "xé".as_bytes(); // [b'x', 0xC3, 0xA9]
        let first = &full[..2]; // "x" + 0xC3
        let valid = valid_utf8_prefix_len(first);
        assert_eq!(valid, 1);

        let mut carry = first[valid..].to_vec();
        carry.extend_from_slice(&full[2..]); // + 0xA9
        assert_eq!(valid_utf8_prefix_len(&carry), carry.len());
    }
}
