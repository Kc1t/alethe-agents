mod scrollback_sweep;
pub use crate::pty::scrollback::ScrollbackBuffer;
pub use scrollback_sweep::cleanup_orphan_scrollback;

pub(crate) mod cwd;
pub(crate) mod gate;
pub(crate) use gate::running_ptys;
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
mod typed_draft;

use lifecycle::TEARDOWN_RESTARTED;
pub use scrollback_store::{delete_scrollback, load_scrollback};
pub(crate) use scrollback_store::{
    deque_tail, scrollback_target, scrollback_writer, wait_for_scrollback_writer, ScrollbackWrite,
};
pub(crate) use session::{typed_ptys, writer_for_input};
pub use session::{HiddenOutput, PtyExitPayload, PtyProcessSnapshot, PtySession, PtySessions};
#[cfg(windows)]
pub(crate) use shutdown::PTY_JOB_HANDLE;
pub use shutdown::{install_kill_on_close_guard, job_guard_active, kill_all_sessions_background};
pub(crate) use stream::align_to_char_boundary;
pub(crate) use teardown::kill_process_tree;
use teardown::{kill_tree_without_holding_child, killed_by_job};
pub use teardown::{suspend_session, suspend_session_with_reason};

/// History kept on disk per PTY. Memory keeps only its newest `SCROLLBACK_RING_BYTES`.
pub const SCROLLBACK_CAP_BYTES: usize = 4 * 1024 * 1024;

// Compact the scrollback file once it grows to twice the cap.
pub const SCROLLBACK_COMPACT_BYTES: u64 = SCROLLBACK_CAP_BYTES as u64 * 2;

pub const PTY_ACTIVITY_EMIT_INTERVAL_MS: u128 = 1000;

mod commands;
pub use commands::*;

#[cfg(test)]
mod tests;
