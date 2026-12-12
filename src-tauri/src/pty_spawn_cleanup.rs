use std::sync::{Arc, Mutex};
use std::thread;

use super::{kill_tree_without_holding_child, killed_by_job, TEARDOWN_RESTARTED};
use crate::{agent_events, process_tree};

pub(super) fn discard_spawned_child(
    id: &str,
    child: &Arc<Mutex<Box<dyn portable_pty::Child + Send + Sync>>>,
) {
    let tree_killed = killed_by_job(process_tree::kill_pty_tree(id));
    process_tree::unregister_pty(id);
    kill_tree_without_holding_child(child, tree_killed);
    let reaped = Arc::clone(child);
    thread::spawn(move || {
        if let Ok(mut child) = reaped.lock() {
            let _ = child.wait();
        }
    });
}

// A relaunch writes the new hook files for this id before the old process's exit arrives.
pub(super) fn release_exited_pty(id: &str, pid: u32, teardown_reason: u8) {
    process_tree::unregister_exited_pty(id, pid);
    if teardown_reason != TEARDOWN_RESTARTED {
        agent_events::release_terminal_hooks(id);
    }
}
