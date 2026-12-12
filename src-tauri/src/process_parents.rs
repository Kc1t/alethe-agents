//! Who is whose child, and a sampler that measures only Alethe's own processes.
//!
//! On Windows, sysinfo opens a handle to every process it refreshes and keeps it, and a refresh
//! of all processes reads times and memory for each of the few hundred on a typical machine. The
//! tree comes from one Toolhelp snapshot instead, which opens no process, and only the processes
//! under Alethe are measured.

use std::collections::{HashMap, HashSet};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

/// Children by parent PID, for every process on the machine.
pub(crate) type Children = HashMap<u32, Vec<u32>>;

/// A partial refresh leaves processes that ended in the list, each holding a handle on Windows;
/// past this many, the sampler starts over and its CPU figures restart from zero once.
const STALE_LIMIT: usize = 256;

#[cfg(windows)]
pub(crate) fn parent_map() -> Children {
    use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    let mut children = Children::new();
    // SAFETY: the snapshot handle is checked before use and closed once; the entry is a plain
    // struct whose size field is set as Process32FirstW requires.
    unsafe {
        let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snapshot == INVALID_HANDLE_VALUE {
            return children;
        }
        let mut entry: PROCESSENTRY32W = std::mem::zeroed();
        entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut more = Process32FirstW(snapshot, &mut entry) != 0;
        while more {
            // PID 0 is the idle process, listed as its own parent.
            if entry.th32ProcessID != 0 {
                children
                    .entry(entry.th32ParentProcessID)
                    .or_default()
                    .push(entry.th32ProcessID);
            }
            more = Process32NextW(snapshot, &mut entry) != 0;
        }
        CloseHandle(snapshot);
    }
    children
}

#[cfg(not(windows))]
pub(crate) fn parent_map() -> Children {
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::All, ProcessRefreshKind::new());
    let mut children = Children::new();
    for (pid, process) in system.processes() {
        // Skip threads: sysinfo lists them as processes on Linux.
        if process.thread_kind().is_some() {
            continue;
        }
        if let Some(parent) = process.parent() {
            children
                .entry(parent.as_u32())
                .or_default()
                .push(pid.as_u32());
        }
    }
    children
}

pub(crate) fn descendants(root: u32, children: &Children) -> HashSet<u32> {
    let mut result = HashSet::new();
    let mut stack = vec![root];
    while let Some(pid) = stack.pop() {
        if !result.insert(pid) {
            continue;
        }
        if let Some(next) = children.get(&pid) {
            stack.extend(next.iter().copied());
        }
    }
    result
}

/// Keeps memory and CPU figures for the processes under a few roots, and nothing else.
pub(crate) struct TreeSampler {
    system: System,
}

impl Default for TreeSampler {
    fn default() -> Self {
        Self {
            system: System::new(),
        }
    }
}

impl TreeSampler {
    /// Measures every process under `roots` and returns the machine's parent map it used.
    pub(crate) fn refresh(&mut self, roots: impl IntoIterator<Item = u32>) -> Children {
        let children = parent_map();
        let mut tracked = HashSet::new();
        for root in roots {
            tracked.extend(descendants(root, &children));
        }
        let stale = self
            .system
            .processes()
            .keys()
            .filter(|pid| !tracked.contains(&pid.as_u32()))
            .count();
        if stale > STALE_LIMIT {
            self.system = System::new();
        }
        let pids = tracked.into_iter().map(Pid::from_u32).collect::<Vec<_>>();
        self.system.refresh_processes_specifics(
            ProcessesToUpdate::Some(&pids),
            ProcessRefreshKind::new().with_memory().with_cpu(),
        );
        self.system.refresh_memory();
        children
    }

    pub(crate) fn system(&self) -> &System {
        &self.system
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_parent_map_finds_this_process_under_its_parent() {
        let me = std::process::id();
        let children = parent_map();
        assert!(children.values().any(|kids| kids.contains(&me)));
    }

    #[test]
    fn descendants_walk_the_whole_tree_once() {
        let children = Children::from([(1, vec![2, 3]), (2, vec![4]), (4, vec![1])]);
        assert_eq!(descendants(1, &children), HashSet::from([1, 2, 3, 4]));
    }

    #[test]
    fn the_sampler_measures_its_roots_and_skips_other_processes() {
        let me = std::process::id();
        let mut sampler = TreeSampler::default();
        let tree = descendants(me, &sampler.refresh([me]));
        let system = sampler.system();
        assert!(system.process(Pid::from_u32(me)).is_some());
        let foreign = system
            .processes()
            .keys()
            .filter(|pid| !tree.contains(&pid.as_u32()))
            .count();
        assert_eq!(foreign, 0);
    }
}
