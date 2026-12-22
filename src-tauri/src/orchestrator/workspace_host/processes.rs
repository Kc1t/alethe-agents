//! What only the operating system knows about a terminal: whether its process is alive, how much
//! memory its whole tree takes, and which commands run under it.

use std::collections::HashMap;

use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

use crate::orchestrator_core::workspace::runs_background_command;
use crate::process::tree::get_pty_tree;

const BYTES_PER_MB: u64 = 1024 * 1024;

pub(super) struct TreeFacts {
    pub memory_mb: u64,
    pub runs_background_command: bool,
}

/// Reads every tree in one pass over the process table.
pub(super) fn read_trees(pty_ids: &[String]) -> HashMap<String, TreeFacts> {
    let trees: Vec<(String, Vec<Pid>)> = pty_ids
        .iter()
        .filter_map(|id| {
            let tree = get_pty_tree(id)?;
            // The root first: it is the agent itself, never a command the agent started.
            let pids = tree.root_pid.into_iter().chain(tree.descendants);
            Some((id.clone(), pids.map(Pid::from_u32).collect()))
        })
        .collect();
    let pids: Vec<Pid> = trees.iter().flat_map(|(_, pids)| pids.clone()).collect();
    if pids.is_empty() {
        return HashMap::new();
    }
    let mut system = System::new();
    system.refresh_processes_specifics(
        ProcessesToUpdate::Some(&pids),
        ProcessRefreshKind::new()
            .with_memory()
            .with_cmd(UpdateKind::Always),
    );
    trees
        .into_iter()
        .map(|(id, pids)| {
            let bytes: u64 = pids
                .iter()
                .filter_map(|pid| system.process(*pid))
                .map(sysinfo::Process::memory)
                .sum();
            let commands: Vec<String> = pids
                .iter()
                .skip(1)
                .filter_map(|pid| system.process(*pid))
                .map(command_line)
                .collect();
            let facts = TreeFacts {
                memory_mb: bytes / BYTES_PER_MB,
                runs_background_command: runs_background_command(
                    commands.iter().map(String::as_str),
                ),
            };
            (id, facts)
        })
        .collect()
}

/// The program quoted when its path has spaces, so it can be told from its arguments.
fn command_line(process: &sysinfo::Process) -> String {
    let parts: Vec<String> = process
        .cmd()
        .iter()
        .enumerate()
        .map(|(index, part)| {
            let part = part.to_string_lossy();
            if index == 0 && part.contains(' ') {
                format!("\"{part}\"")
            } else {
                part.into_owned()
            }
        })
        .collect();
    parts.join(" ")
}
