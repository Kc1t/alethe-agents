//! The small PTY commands the panes call on every show, hide and mount. They run on the async
//! pool rather than the main thread, so a busy sessions lock never stalls the window's event loop.
//!
//! Visibility can be set from two places (`set_pty_visible` and the runtime report in
//! `resources::update_pty_runtime_meta`). Off the main thread they may run out of order, so each
//! change carries a [`VisibilityStamp`] and a session ignores one older than the last it applied.

use serde::Deserialize;
use tauri::State;

use crate::pty::{PtySession, PtySessions};

/// Orders visibility changes from one page load. `page` changes when the webview reloads, which
/// resets `seq`; a stamp from a new page always applies.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
pub struct VisibilityStamp {
    pub page: u32,
    pub seq: u64,
}

/// Whether a change stamped `next` may apply after `last`, recording it when it may. Unstamped
/// changes (internal callers, older frontends) always apply and leave the record as it was.
pub(crate) fn accept_visibility_stamp(
    last: &mut Option<VisibilityStamp>,
    next: Option<VisibilityStamp>,
) -> bool {
    let Some(next) = next else {
        return true;
    };
    let current = match *last {
        Some(last) => last.page != next.page || next.seq > last.seq,
        None => true,
    };
    if current {
        *last = Some(next);
    }
    current
}

fn lock_sessions(
    sessions: &PtySessions,
) -> Result<std::sync::MutexGuard<'_, std::collections::HashMap<String, PtySession>>, String> {
    sessions
        .lock()
        .map_err(|_| "PTY sessions lock poisoned".to_string())
}

#[tauri::command(async)]
pub fn pty_exists(sessions: State<'_, PtySessions>, id: String) -> Result<bool, String> {
    Ok(lock_sessions(&sessions)?.contains_key(&id))
}

/// The PTYs whose process has not ended. One that ended on its own can stay registered, because its
/// reader sees no end of file while this process holds the writer.
pub(crate) fn running_ptys(sessions: &PtySessions) -> std::collections::HashSet<String> {
    let Ok(sessions) = lock_sessions(sessions) else {
        return Default::default();
    };
    sessions
        .iter()
        // A child that is busy being waited on or killed is not known to have ended.
        .filter(|(_, session)| match session.child.try_lock() {
            Ok(mut child) => child.try_wait().is_ok_and(|status| status.is_none()),
            Err(_) => true,
        })
        .map(|(id, _)| id.clone())
        .collect()
}

#[tauri::command(async)]
pub fn set_pty_read_state(
    sessions: State<'_, PtySessions>,
    id: String,
    active: bool,
) -> Result<(), String> {
    let read_active = lock_sessions(&sessions)?
        .get(&id)
        .map(|session| std::sync::Arc::clone(&session.read_active));
    if let Some(read_active) = read_active {
        let (lock, cvar) = &*read_active;
        if let Ok(mut read_active) = lock.lock() {
            *read_active = active;
            if active {
                cvar.notify_all();
            }
        }
    }
    Ok(())
}

/// Returns whether the session was there to receive the flag. `false` means the caller must not
/// assume the stream is now on, because output gating stays as it was. A stale stamp still
/// returns `true`: a newer change already decided the gate.
#[tauri::command(async)]
pub fn set_pty_visible(
    sessions: State<'_, PtySessions>,
    id: String,
    visible: bool,
    stamp: Option<VisibilityStamp>,
) -> Result<bool, String> {
    let sessions = lock_sessions(&sessions)?;
    match sessions.get(&id) {
        Some(session) => {
            session.set_visible(visible, stamp);
            Ok(true)
        }
        None => Ok(false),
    }
}

#[tauri::command(async)]
pub fn resume_pty_output(
    sessions: State<'_, PtySessions>,
    id: String,
    stamp: Option<VisibilityStamp>,
) -> Result<Option<String>, String> {
    Ok(lock_sessions(&sessions)?
        .get(&id)
        .and_then(|session| session.resume_output(stamp)))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn stamp(page: u32, seq: u64) -> Option<VisibilityStamp> {
        Some(VisibilityStamp { page, seq })
    }

    #[test]
    fn an_older_stamp_from_the_same_page_is_ignored() {
        let mut last = None;
        assert!(accept_visibility_stamp(&mut last, stamp(1, 5)));
        assert!(!accept_visibility_stamp(&mut last, stamp(1, 4)));
        assert!(!accept_visibility_stamp(&mut last, stamp(1, 5)));
        assert!(accept_visibility_stamp(&mut last, stamp(1, 6)));
        assert_eq!(last, stamp(1, 6));
    }

    #[test]
    fn a_reloaded_page_starts_over() {
        let mut last = stamp(1, 900);
        assert!(accept_visibility_stamp(&mut last, stamp(2, 1)));
        assert_eq!(last, stamp(2, 1));
    }

    #[test]
    fn an_unstamped_change_always_applies_and_keeps_the_record() {
        let mut last = stamp(1, 9);
        assert!(accept_visibility_stamp(&mut last, None));
        assert_eq!(last, stamp(1, 9));
    }

    #[test]
    fn the_gate_commands_run_off_the_main_thread() {
        let source = include_str!("gate.rs");
        let async_command = ["#[tauri::command", "(async)]"].concat();
        let commands = source.matches(&async_command).count();
        assert_eq!(commands, 4);
        let plain = ["#[tauri::command", "]"].concat();
        assert!(!source.contains(&plain));
    }
}
