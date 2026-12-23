use portable_pty::{native_pty_system, PtySize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, State};

use super::spawn_steps::{
    fill_batch, persist_scrollback_at_exit, spawn_boot_nudge, spawn_pty_reader, watch_one_shot_exit,
};
use crate::agents::cli_resolver::{
    command_builder_for_terminal, command_builder_with_message, find_windows_cli_launcher,
    wsl_command_builder_with_message,
};
use crate::agents::folder_trust::launch_args;
use crate::process::tree;
use crate::pty::cwd::{resolve_requested_cwd, spawn_in_resolved_cwd};
use crate::pty::lifecycle::{
    child_has_exited, exit_reason, watcher_should_close, CHILD_EXIT_POLL_MS, TEARDOWN_NORMAL,
};
use crate::pty::output::{self, Utf8Stream};
use crate::pty::scrollback::push_scrollback;
use crate::pty::spawn_cleanup;
use crate::pty::spawn_guard::reserve_spawn;
use crate::pty::spawn_memory::prepare_memory_for_boot;
use crate::pty::stream::{
    activity_emit_due, env_preview, pty_debug_enabled, push_activity_tail, ACTIVITY_TAIL_BYTES,
};
use crate::pty::wait::block_until_child_exits;
use crate::pty::{
    load_scrollback, scrollback_target, HiddenOutput, PtyExitPayload, PtySession, PtySessions,
    ScrollbackBuffer, SpawnPtyResponse, PTY_ACTIVITY_EMIT_INTERVAL_MS,
};
use crate::system::diagnostics::append_spawn_log;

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
    // What the agent starts working on, passed as its last argument.
    first_message: Option<String>,
    // The person's own list of folders where agents start without asking whether they trust them.
    trusted_folders: Option<Vec<String>>,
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
        let mut extras: Vec<String> = extra_args.unwrap_or_default();
        let spawn_started = Instant::now();
        let id = id.unwrap_or_else(|| nanoid::nanoid!());
        let requested_command = command.clone();

        let Some(_spawn_reservation) = reserve_spawn(&sessions, &id)? else {
            return Ok(SpawnPtyResponse::new(id, true));
        };

        let cwd = resolve_requested_cwd(cwd)?;
        if agent_launch {
            extras.extend(launch_args(
                requested_command.as_deref(),
                cwd.as_deref(),
                &trusted_folders.unwrap_or_default(),
            ));
        }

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
        let first_message = first_message.filter(|text| agent_launch && !text.trim().is_empty());
        let command = if let Some(target) = wsl_target.as_ref() {
            match (first_message, requested_command.as_deref()) {
                (Some(message), Some(requested)) => wsl_command_builder_with_message(
                    target,
                    requested.trim(),
                    &extras,
                    &message,
                    env.as_ref(),
                )?,
                _ => crate::system::wsl::command_builder_for_wsl(
                    target,
                    requested_command.as_deref(),
                    &extras,
                    command_line.as_deref(),
                    env.as_ref(),
                ),
            }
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
            let mut command = match (first_message, requested_command.as_deref()) {
                (Some(message), Some(requested)) => command_builder_with_message(
                    requested.trim(),
                    resolved_launcher.as_deref(),
                    &extras,
                    &message,
                )?,
                _ => command_builder_for_terminal(
                    requested_command.as_deref(),
                    resolved_launcher.as_deref(),
                    &extras,
                    command_line.as_deref(),
                    run_as_admin.unwrap_or(false),
                )?,
            };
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
        let child = spawn_in_resolved_cwd(pair.slave.as_ref(), command, cwd.as_deref())?;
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
        let (reader, writer) = match pty_io {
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
        spawn_pty_reader(reader, thread_read_active, tx);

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
                spawn_boot_nudge(nudge_writer, nudge_lock, nudge_debug_app, nudge_debug_id);
            }

            fill_batch(&mut rx, &mut batch, last_emit).await;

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
        let persisted = persist_scrollback_at_exit(
            teardown_reason,
            &scrollback_app,
            &scrollback_id,
            &thread_scrollback,
        );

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
            draft: Default::default(),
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
            watch_one_shot_exit(watch_sessions, watch_child, watch_id);
        }

        Ok(SpawnPtyResponse::new(id, launcher_resolved))
    })
    .await
    .map_err(|error| format!("spawn_pty: blocking task failed: {error}"))?
}
