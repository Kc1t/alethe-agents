use portable_pty::{MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::Write;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::sync::{Arc, Condvar, Mutex};

use crate::agents::provider_common::now_ms;
use crate::pty::gate::{accept_visibility_stamp, VisibilityStamp};
use crate::pty::scrollback::ScrollbackBuffer;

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
pub(super) const HIDDEN_OUTPUT_CAP: usize = 1024 * 1024;

#[derive(Default)]
pub struct HiddenOutput {
    pub(super) text: String,
    complete: bool,
    stamp: Option<VisibilityStamp>,
}

impl HiddenOutput {
    pub(super) fn record(&mut self, text: &str) {
        if !self.complete {
            return;
        }
        if self.text.len() + text.len() > HIDDEN_OUTPUT_CAP {
            self.text = String::new();
            self.complete = false;
            return;
        }
        self.text.push_str(text);
    }
}

/// The previous value, or `None` when `stamp` is older than the last change and nothing applied.
pub(super) fn set_output_visible(
    visible: &AtomicBool,
    hidden: &Mutex<HiddenOutput>,
    next: bool,
    stamp: Option<VisibilityStamp>,
) -> Option<bool> {
    let mut hidden = hidden.lock().unwrap_or_else(|p| p.into_inner());
    if !accept_visibility_stamp(&mut hidden.stamp, stamp) {
        return None;
    }
    let was = visible.swap(next, Ordering::SeqCst);
    if was != next {
        hidden.text = String::new();
        hidden.complete = !next;
    }
    Some(was)
}

pub(super) fn resume_hidden_output(
    visible: &AtomicBool,
    hidden: &Mutex<HiddenOutput>,
    stamp: Option<VisibilityStamp>,
) -> Option<String> {
    let mut hidden = hidden.lock().unwrap_or_else(|p| p.into_inner());
    if !accept_visibility_stamp(&mut hidden.stamp, stamp) {
        return None;
    }
    let was = visible.swap(true, Ordering::SeqCst);
    let text = std::mem::take(&mut hidden.text);
    let complete = !was && hidden.complete;
    hidden.complete = false;
    complete.then_some(text)
}

impl PtySession {
    pub fn set_visible(&self, visible: bool, stamp: Option<VisibilityStamp>) -> Option<bool> {
        set_output_visible(&self.visible, &self.hidden_output, visible, stamp)
    }

    pub fn resume_output(&self, stamp: Option<VisibilityStamp>) -> Option<String> {
        resume_hidden_output(&self.visible, &self.hidden_output, stamp)
    }
}

/// relaxar.
pub(super) fn try_claim_opencode_nudge(lock: &AtomicU64) -> bool {
    let now = now_ms();
    let last = lock.load(Ordering::SeqCst);
    if now.saturating_sub(last) < OPENCODE_NUDGE_COOLDOWN_MS {
        return false;
    }
    lock.compare_exchange(last, now, Ordering::SeqCst, Ordering::SeqCst)
        .is_ok()
}

pub type PtySessions = Arc<Mutex<HashMap<String, PtySession>>>;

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

/// Gives the pty `cols`x`rows` unless it already has that size, and says whether it resized.
///
/// ConPTY repaints the whole viewport on every resize, the same size included, while the program
/// in it hears nothing. The panes force a resize on many events (tab switch, inspector, resume),
/// and each repaint of a tall Claude Code reply wrote its earlier lines over the newer ones (#303).
/// The pty's own size is compared, not the pane's last one, so a size another viewer set (remote
/// control) is still corrected.
pub(super) fn apply_pty_size(master: &dyn MasterPty, cols: u16, rows: u16) -> Result<bool, String> {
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
