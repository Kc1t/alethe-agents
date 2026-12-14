use portable_pty::{native_pty_system, PtySize};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

use crate::agents::cli_resolver::{command_builder_for_terminal, find_windows_cli_launcher};
use crate::system::diagnostics::append_spawn_log;
mod scrollback_sweep;
use crate::process::tree;
pub use crate::pty::scrollback::ScrollbackBuffer;
use crate::pty::scrollback::{flush_scrollback, push_scrollback};
use crate::pty::wait::block_until_child_exits;
use crate::system::paths::scrollback_path;
use output::Utf8Stream;
pub use scrollback_sweep::cleanup_orphan_scrollback;

pub(crate) mod gate;
pub(crate) mod output;
pub(crate) mod scrollback;
mod spawn_cleanup;
mod spawn_response;
pub(crate) mod wait;
pub use spawn_response::SpawnPtyResponse;

mod lifecycle;
mod scrollback_store;
mod session;
mod shutdown;
mod spawn_guard;
mod spawn_memory;
mod stream;
mod teardown;

use lifecycle::{
    child_has_exited, exit_reason, watcher_should_close, CHILD_EXIT_POLL_MS, ONE_SHOT_EXIT_POLL_MS,
    TEARDOWN_KILLED, TEARDOWN_NORMAL, TEARDOWN_RESTARTED, TEARDOWN_SUSPENDED,
};
pub use scrollback_store::{delete_scrollback, load_scrollback};
pub(crate) use scrollback_store::{
    deque_tail, scrollback_target, scrollback_writer, wait_for_scrollback_writer, ScrollbackWrite,
};
use scrollback_store::{lossy_from_char_boundary, read_file_tail, reset_scrollback_buffer};
use session::{apply_pty_size, try_claim_opencode_nudge};
pub use session::{HiddenOutput, PtyExitPayload, PtyProcessSnapshot, PtySession, PtySessions};
#[cfg(windows)]
pub(crate) use shutdown::PTY_JOB_HANDLE;
pub use shutdown::{install_kill_on_close_guard, job_guard_active, kill_all_sessions_background};
use spawn_guard::reserve_spawn;
use spawn_memory::prepare_memory_for_boot;
pub(crate) use stream::align_to_char_boundary;
use stream::{
    activity_emit_due, env_preview, pty_debug_enabled, pty_stream_is_busy, push_activity_tail,
    ACTIVITY_TAIL_BYTES, PTY_BATCH_MAX_BYTES, PTY_BATCH_WINDOW,
};
pub(crate) use teardown::kill_process_tree;
use teardown::{kill_tree_without_holding_child, killed_by_job, terminate_session};
pub use teardown::{suspend_session, suspend_session_with_reason};

/// History kept on disk per PTY. Memory keeps only its newest `SCROLLBACK_RING_BYTES`.
pub const SCROLLBACK_CAP_BYTES: usize = 4 * 1024 * 1024;

// Compact the scrollback file once it grows to twice the cap.
pub const SCROLLBACK_COMPACT_BYTES: u64 = SCROLLBACK_CAP_BYTES as u64 * 2;

pub const PTY_ACTIVITY_EMIT_INTERVAL_MS: u128 = 1000;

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
    let router9_env = crate::integrations::router9_remote::key_env(
        &app,
        router9_key_env.as_deref(),
        agent_launch,
    )?;
    // Runs off the async runtime so it never stalls other IPC commands.
    let sessions: PtySessions = Arc::clone(sessions.inner());
    let remote_hub = Arc::clone(remote.inner());
    tokio::task::spawn_blocking(move || {
        let extras: Vec<String> = extra_args.unwrap_or_default();
        let spawn_started = Instant::now();
        let id = id.unwrap_or_else(|| nanoid::nanoid!());
        let requested_command = command.clone();

        let Some(_spawn_reservation) = reserve_spawn(&sessions, &id)? else {
            return Ok(SpawnPtyResponse::new(id, true));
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
            cwd.as_deref().and_then(crate::system::wsl::wsl_target)
        } else {
            None
        };
        let mut resolved_launcher: Option<String> = None;
        if run_as_admin.unwrap_or(false) && wsl_target.is_some() {
            return Err("Administrator shell mode is not available inside WSL".to_string());
        }
        let mut command = if let Some(target) = wsl_target.as_ref() {
            crate::system::wsl::command_builder_for_wsl(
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
        let launcher_resolved = !agent_launch || wsl_target.is_some() || resolved_launcher.is_some();
        let builder_ms = spawn_started.elapsed().as_millis();
        let effective_path_preview = command
            .get_env("Path")
            .or_else(|| command.get_env("PATH"))
            .map(|value| env_preview(&value.to_string_lossy(), 240))
            .unwrap_or_else(|| "<none>".to_string());
        let cwd_warning = if let Some(cwd_value) = cwd.as_deref().filter(|cwd| !cwd.is_empty()) {
            if PathBuf::from(cwd_value).is_dir() {
                command.cwd(crate::git::worktrees::git_arg(Path::new(cwd_value)));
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
            tree::register_pty_root(&id, pid);
        }
        let pty_io = pair
            .master
            .try_clone_reader()
            .and_then(|reader| Ok((reader, pair.master.take_writer()?)));
        let (mut reader, writer) = match pty_io {
            Ok(io) => io,
            Err(error) => {
                spawn_cleanup::discard_spawned_child(&id, &child);
                return Err(error.to_string());
            }
        };
        let writer = Arc::new(Mutex::new(writer));
        let opencode_nudge_lock = Arc::new(AtomicU64::new(0));
        // Boot nudge: Ctrl+L once OpenCode has switched the TTY to raw/alt-screen mode.
        let is_opencode = requested_command.as_deref() == Some("opencode");
        let boot_nudge_writer = Arc::clone(&writer);
        let boot_nudge_lock = Arc::clone(&opencode_nudge_lock);
        let debug_app = app.clone();
        let debug_id = id.clone();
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

        // Batched output; at most 64 reads (2 MB) wait here before the reader blocks on the pty.
        let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(64);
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

        let mut utf8 = Utf8Stream::default();
        let mut batch: Vec<u8> = Vec::new();
        let mut last_activity_emit: Option<Instant> = None;
        let mut activity_pending = String::new();

        // The throttle accumulates into `activity_pending` instead of dropping output.
        // The view gets the raw bytes; `text` (whole characters only) feeds the other consumers.
        let mut emit_data_or_activity = |bytes: &[u8], text: &str| {
            if !text.is_empty() {
                remote_hub.publish(&remote_pty_id, || {
                    serde_json::json!({ "type": "pty_output", "ptyId": &remote_pty_id, "text": text })
                });
            }
            {
                let mut hidden = thread_hidden_output.lock().unwrap_or_else(|p| p.into_inner());
                if thread_visible.load(Ordering::SeqCst) {
                    if !activity_pending.is_empty() {
                        activity_pending.clear();
                    }
                    output::send(&remote_pty_id, bytes);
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
            output::send(&scrollback_id, warning.as_bytes());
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

            let _ = push_scrollback(&scrollback_app, &scrollback_id, &thread_scrollback, &batch);
            let text = utf8.push(&batch);
            emit_data_or_activity(&batch, &text);
            batch.clear();
            last_emit = Some(Instant::now());
        }

        // The view already has these bytes; remote viewers get them as text.
        if let Some(lossy) = utf8.finish() {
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
            spawn_cleanup::release_exited_pty(&scrollback_id, pid, teardown_reason);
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
                let mut first_check = true;
                loop {
                    // The blocking wait already ran, so the first check needs no sleep.
                    if !std::mem::take(&mut first_check) {
                        thread::sleep(Duration::from_millis(ONE_SHOT_EXIT_POLL_MS));
                    }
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

        Ok(SpawnPtyResponse::new(id, launcher_resolved))
    })
    .await
    .map_err(|error| format!("spawn_pty: blocking task failed: {error}"))?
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
            let tree_killed = killed_by_job(tree::kill_pty_tree(&kill_id));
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

#[cfg(test)]
mod tests;
