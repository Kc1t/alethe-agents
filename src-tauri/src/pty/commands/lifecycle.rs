use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, State};

use super::spawn::spawn_pty;
use crate::process::tree;
use crate::pty::cwd::resolve_requested_cwd;
use crate::pty::lifecycle::{TEARDOWN_KILLED, TEARDOWN_RESTARTED};
use crate::pty::teardown::{kill_tree_without_holding_child, killed_by_job, terminate_session};
use crate::pty::{delete_scrollback, suspend_session, PtySessions, SpawnPtyResponse};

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
    trusted_folders: Option<Vec<String>>,
) -> Result<SpawnPtyResponse, String> {
    let kill_cwd = cwd.clone();
    let kill_sessions: PtySessions = Arc::clone(sessions.inner());
    let kill_app = app.clone();
    let kill_id = id.clone();
    tokio::task::spawn_blocking(move || {
        // Check the folder first, so a failed restart keeps the current session and its history.
        resolve_requested_cwd(kill_cwd)?;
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
        None,
        trusted_folders,
    )
    .await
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
