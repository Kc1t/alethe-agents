use std::io::Write;
use std::sync::Arc;
use tauri::{AppHandle, State};

use crate::pty::scrollback_store::{
    lossy_from_char_boundary, read_file_tail, reset_scrollback_buffer,
};
use crate::pty::session::{apply_pty_size, try_claim_opencode_nudge};
use crate::pty::stream::pty_debug_enabled;
use crate::pty::{
    deque_tail, scrollback_target, scrollback_writer, wait_for_scrollback_writer, PtySessions,
    ScrollbackWrite,
};
use crate::system::diagnostics::append_spawn_log;
use crate::system::paths::scrollback_path;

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
    tokio::task::spawn_blocking(move || resize_now(&app, &sessions, &remote_hub, &id, cols, rows))
        .await
        .map_err(|error| format!("resize_pty: blocking task failed: {error}"))?
}

/// Resizes a PTY and tells remote viewers. Also used by remote control v2, whose phones resize a
/// terminal they control.
pub(crate) fn resize_now(
    app: &AppHandle,
    sessions: &PtySessions,
    remote_hub: &crate::remote::RemoteHub,
    id: &str,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    if pty_debug_enabled() {
        let _ = append_spawn_log(app, &format!("[pty-debug] {id}: resize_pty {cols}x{rows}"));
    }
    let (master, writer, is_opencode, nudge_lock, scrollback) = {
        let sessions = sessions
            .lock()
            .map_err(|_| "PTY sessions lock poisoned".to_string())?;
        let session = sessions
            .get(id)
            .ok_or_else(|| format!("PTY not found: {id}"))?;
        (
            Arc::clone(&session.master),
            Arc::clone(&session.writer),
            session.command.as_deref() == Some("opencode"),
            Arc::clone(&session.opencode_nudge_lock),
            Arc::clone(&session.scrollback),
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

    crate::pty::scrollback::notify_resized(&scrollback, cols, rows);
    remote_hub.publish(id, || {
        serde_json::json!({
            "type": "pty_resize",
            "ptyId": id,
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
                app,
                &format!(
                    "[pty-debug] {id}: resize nudge {} (50ms after master.resize)",
                    if claimed {
                        "SENT"
                    } else {
                        "skipped (lost the claim)"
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
}
