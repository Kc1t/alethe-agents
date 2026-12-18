//! Steps of `spawn_pty` that run on their own threads or tasks, moved out of its body.

use std::collections::VecDeque;
use std::io::{Read, Write};
use std::sync::atomic::AtomicU64;
use std::sync::{Arc, Condvar, Mutex};
use std::thread;
use std::time::{Duration, Instant};
use tauri::AppHandle;

use crate::pty::lifecycle::{
    ONE_SHOT_EXIT_POLL_MS, TEARDOWN_KILLED, TEARDOWN_RESTARTED, TEARDOWN_SUSPENDED,
};
use crate::pty::scrollback::flush_scrollback;
use crate::pty::session::try_claim_opencode_nudge;
use crate::pty::stream::{
    pty_debug_enabled, pty_stream_is_busy, PTY_BATCH_MAX_BYTES, PTY_BATCH_WINDOW,
};
use crate::pty::teardown::terminate_session;
use crate::pty::wait::block_until_child_exits;
use crate::pty::{wait_for_scrollback_writer, PtySessions, ScrollbackBuffer};
use crate::system::diagnostics::append_spawn_log;

/// Reads the PTY until EOF, pausing while reads are gated off, and queues each read.
pub(super) fn spawn_pty_reader(
    mut reader: Box<dyn Read + Send>,
    thread_read_active: Arc<(Mutex<bool>, Condvar)>,
    tx: tokio::sync::mpsc::Sender<Vec<u8>>,
) {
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
}

pub(super) fn spawn_boot_nudge(
    nudge_writer: Arc<Mutex<Box<dyn Write + Send>>>,
    nudge_lock: Arc<AtomicU64>,
    nudge_debug_app: AppHandle,
    nudge_debug_id: String,
) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_millis(150)).await;
        let claimed = try_claim_opencode_nudge(&nudge_lock);
        if pty_debug_enabled() {
            let _ = append_spawn_log(
                &nudge_debug_app,
                &format!(
                    "[pty-debug] {nudge_debug_id}: nudge de boot {} (150ms após 1º batch)",
                    if claimed {
                        "ENVIADO"
                    } else {
                        "pulado (perdeu a trava)"
                    }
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

pub(super) async fn fill_batch(
    rx: &mut tokio::sync::mpsc::Receiver<Vec<u8>>,
    batch: &mut Vec<u8>,
    last_emit: Option<Instant>,
) {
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
}

/// Kill and restart drop the scrollback; any other teardown flushes it. Returns whether the
/// scrollback is settled, for `reader_done`.
pub(super) fn persist_scrollback_at_exit(
    teardown_reason: u8,
    scrollback_app: &AppHandle,
    scrollback_id: &str,
    thread_scrollback: &Arc<Mutex<ScrollbackBuffer>>,
) -> bool {
    if teardown_reason == TEARDOWN_KILLED || teardown_reason == TEARDOWN_RESTARTED {
        if let Ok(mut buffer) = thread_scrollback.lock() {
            buffer.data = VecDeque::new();
            buffer.pending.clear();
            buffer.dirty = false;
        }
        true
    } else {
        let flushed = flush_scrollback(scrollback_app, scrollback_id, thread_scrollback)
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
    }
}

pub(super) fn watch_one_shot_exit(
    watch_sessions: PtySessions,
    watch_child: Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
    watch_id: String,
) {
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
