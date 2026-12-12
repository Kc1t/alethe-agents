use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::mpsc::{channel, Sender};
use std::sync::{atomic::Ordering, Mutex, OnceLock};
use std::time::{Duration, Instant};
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};

#[path = "process_tree_exit.rs"]
mod exit;
pub use exit::forget_roots_file_on_exit;

static PTY_ROOTS: OnceLock<Mutex<HashMap<String, u32>>> = OnceLock::new();

static TREE_CACHE: OnceLock<Mutex<Option<(Instant, HashMap<u32, Vec<u32>>)>>> = OnceLock::new();

fn roots() -> &'static Mutex<HashMap<String, u32>> {
    PTY_ROOTS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn tree_cache() -> &'static Mutex<Option<(Instant, HashMap<u32, Vec<u32>>)>> {
    TREE_CACHE.get_or_init(|| Mutex::new(None))
}

fn refresh_identities(sys: &mut System, pids: ProcessesToUpdate<'_>) {
    sys.refresh_processes_specifics(pids, ProcessRefreshKind::new());
}

fn parent_map_of(sys: &System) -> HashMap<u32, Vec<u32>> {
    let mut map: HashMap<u32, Vec<u32>> = HashMap::new();
    for (pid, process) in sys.processes() {
        if process.thread_kind().is_some() {
            continue;
        }
        if let Some(parent) = process.parent() {
            let parent_pid = parent.as_u32();
            map.entry(parent_pid).or_default().push(pid.as_u32());
        }
    }
    map
}

fn get_parent_map() -> HashMap<u32, Vec<u32>> {
    let cache = tree_cache();
    let mut guard = cache
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    if let Some((at, map)) = guard.as_ref() {
        if at.elapsed() < Duration::from_secs(2) {
            return map.clone();
        }
    }
    let fresh = crate::resources::process_parents::parent_map();
    *guard = Some((Instant::now(), fresh.clone()));
    fresh
}

fn collect_descendants(root: u32, parent_map: &HashMap<u32, Vec<u32>>) -> Vec<u32> {
    let mut result = Vec::new();
    let mut frontier = vec![root];
    let mut visited = std::collections::HashSet::new();
    while let Some(pid) = frontier.pop() {
        if !visited.insert(pid) {
            continue;
        }
        if pid != root {
            result.push(pid);
        }
        if let Some(children) = parent_map.get(&pid) {
            for &child in children {
                frontier.push(child);
            }
        }
    }
    result
}

#[derive(Serialize)]
pub struct PtyTreeInfo {
    pub pty_id: String,
    pub root_pid: Option<u32>,
    pub descendants: Vec<u32>,
    pub alive: bool,
}

pub fn register_pty_root(pty_id: &str, pid: u32) {
    if let Ok(mut guard) = roots().lock() {
        guard.insert(pty_id.to_string(), pid);
    }
    pty_jobs::attach(pty_id, pid);
    persist_roots_in_background();
}

pub fn unregister_pty(pty_id: &str) {
    if let Ok(mut guard) = roots().lock() {
        guard.remove(pty_id);
    }
    pty_jobs::release(pty_id);
    persist_roots_in_background();
}

pub fn unregister_exited_pty(pty_id: &str, pid: u32) {
    {
        let Ok(mut guard) = roots().lock() else {
            return;
        };
        if guard.get(pty_id) != Some(&pid) {
            return;
        }
        guard.remove(pty_id);
        // Released under the roots lock so a restart's new job for this id is never the one closed.
        pty_jobs::release(pty_id);
    }
    persist_roots_in_background();
}

// `taskkill /T` misses children whose parent already exited; job membership does not.
#[cfg(windows)]
mod pty_jobs {
    use std::collections::HashMap;
    use std::sync::{Mutex, OnceLock};
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, TerminateJobObject,
    };
    use windows_sys::Win32::System::Threading::{
        OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE,
    };

    static JOBS: OnceLock<Mutex<HashMap<String, isize>>> = OnceLock::new();

    fn jobs() -> &'static Mutex<HashMap<String, isize>> {
        JOBS.get_or_init(|| Mutex::new(HashMap::new()))
    }

    fn take(pty_id: &str) -> Option<HANDLE> {
        jobs().lock().ok()?.remove(pty_id).map(|job| job as HANDLE)
    }

    pub fn attach(pty_id: &str, pid: u32) {
        let job = unsafe {
            let job = CreateJobObjectW(std::ptr::null(), std::ptr::null());
            if job.is_null() {
                return;
            }
            let process = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, 0, pid);
            if process.is_null() {
                CloseHandle(job);
                return;
            }
            let assigned = AssignProcessToJobObject(job, process) != 0;
            CloseHandle(process);
            if !assigned {
                CloseHandle(job);
                return;
            }
            job
        };
        let previous = jobs()
            .lock()
            .ok()
            .and_then(|mut guard| guard.insert(pty_id.to_string(), job as isize));
        if let Some(previous) = previous {
            unsafe { CloseHandle(previous as HANDLE) };
        }
    }

    pub fn terminate(pty_id: &str) -> bool {
        let Some(job) = take(pty_id) else {
            return false;
        };
        unsafe {
            let terminated = TerminateJobObject(job, 1) != 0;
            CloseHandle(job);
            terminated
        }
    }

    pub fn release(pty_id: &str) {
        if let Some(job) = take(pty_id) {
            unsafe { CloseHandle(job) };
        }
    }
}

#[cfg(not(windows))]
mod pty_jobs {
    pub fn attach(_pty_id: &str, _pid: u32) {}
    pub fn terminate(_pty_id: &str) -> bool {
        false
    }
    pub fn release(_pty_id: &str) {}
}

#[derive(Serialize, Deserialize, Clone)]
struct PersistedRoot {
    pid: u32,
    name: String,
    start_time: u64,
}

/// The instance that wrote the file, so a reader can tell a dead session's leftovers from the live
/// terminals of an instance that is still running.
#[derive(Serialize, Deserialize)]
struct PersistedRoots {
    owner: PersistedRoot,
    roots: Vec<PersistedRoot>,
}

static ROOTS_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Scopes the file to one instance's data directory. A dev build and an installed build must never
/// share it: the sweep kills whole process trees, so reading another live instance's file wipes out
/// its terminals. Until this is set there is no path, and both the write and the sweep are skipped.
pub fn set_roots_file_dir(dir: PathBuf) {
    let _ = ROOTS_DIR.set(dir);
}

fn roots_file_path() -> Option<PathBuf> {
    ROOTS_DIR
        .get()
        .map(|dir| dir.join(format!("pty_roots-{}.json", std::process::id())))
}

fn is_roots_registry_name(name: &str) -> bool {
    name == "pty_roots.json" || (name.starts_with("pty_roots-") && name.ends_with(".json"))
}

fn roots_files() -> Vec<PathBuf> {
    let Some(dir) = ROOTS_DIR.get() else {
        return Vec::new();
    };
    let Ok(entries) = std::fs::read_dir(dir) else {
        return Vec::new();
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(is_roots_registry_name)
        })
        .collect()
}

fn identify(sys: &System, pid: u32) -> Option<PersistedRoot> {
    sys.process(Pid::from_u32(pid))
        .map(|process| PersistedRoot {
            pid,
            name: process.name().to_string_lossy().into_owned(),
            start_time: process.start_time(),
        })
}

/// PIDs are recycled, so identity is the triple, never the number alone.
fn still_running(sys: &System, recorded: &PersistedRoot) -> bool {
    identify(sys, recorded.pid)
        .map(|live| live.name == recorded.name && live.start_time == recorded.start_time)
        .unwrap_or(false)
}

/// How long the writer waits after a change for more to arrive before it writes the registry once.
const PERSIST_DEBOUNCE: Duration = Duration::from_millis(200);

static PERSIST_REQUESTS: OnceLock<Option<Sender<()>>> = OnceLock::new();

/// Starts a thread that runs `job` once per burst of requests: after the first one it waits
/// `delay`, drops whatever else arrived meanwhile, and runs `job`. `None` if the thread could not
/// start.
fn spawn_coalescing_worker(
    name: &str,
    delay: Duration,
    job: impl Fn() + Send + 'static,
) -> Option<Sender<()>> {
    let (sender, requests) = channel::<()>();
    std::thread::Builder::new()
        .name(name.to_string())
        .spawn(move || {
            while requests.recv().is_ok() {
                std::thread::sleep(delay);
                while requests.try_recv().is_ok() {}
                job();
            }
        })
        .ok()
        .map(|_| sender)
}

/// One worker writes the registry. Restoring a workspace registers dozens of PTYs at once, and
/// every write lists all processes on the system (sysinfo enumerates them all even when asked for
/// a few PIDs, on Windows and on Linux), so a thread per change ran that many full scans at once.
fn persist_roots_in_background() {
    if ROOTS_DIR.get().is_none() {
        return;
    }
    let worker = PERSIST_REQUESTS.get_or_init(|| {
        spawn_coalescing_worker("alethe-pty-roots-persist", PERSIST_DEBOUNCE, persist_roots)
    });
    match worker {
        Some(requests) => {
            let _ = requests.send(());
        }
        None => persist_roots(),
    }
}

fn persist_roots() {
    let Some(path) = roots_file_path().filter(|_| !exit::ROOTS_CLOSED.load(Ordering::SeqCst))
    else {
        return;
    };
    let root_pids: Vec<u32> = {
        let Ok(guard) = roots().lock() else { return };
        guard.values().copied().collect()
    };
    let own_pid = std::process::id();
    let pids: Vec<Pid> = root_pids
        .iter()
        .copied()
        .chain(std::iter::once(own_pid))
        .map(Pid::from_u32)
        .collect();
    let mut sys = System::new();
    refresh_identities(&mut sys, ProcessesToUpdate::Some(&pids));
    let Some(owner) = identify(&sys, own_pid) else {
        return;
    };
    let snapshot = PersistedRoots {
        owner,
        roots: root_pids
            .into_iter()
            .filter_map(|pid| identify(&sys, pid))
            .collect(),
    };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let Ok(json) = serde_json::to_vec(&snapshot) else {
        return;
    };
    let tmp = path.with_extension("json.tmp");
    if std::fs::write(&tmp, &json).is_ok() {
        let _ = std::fs::rename(&tmp, &path);
    }
}

fn foreign_roots_files() -> Vec<PathBuf> {
    let own = roots_file_path();
    roots_files()
        .into_iter()
        .filter(|path| Some(path) != own.as_ref())
        .collect()
}

pub fn sweep_orphans_from_previous_session() -> usize {
    let files = foreign_roots_files();
    if files.is_empty() {
        return 0;
    }
    let mut sys = System::new();
    refresh_identities(&mut sys, ProcessesToUpdate::All);
    let parent_map = parent_map_of(&sys);
    let mut killed_roots = 0;
    for path in files {
        let Ok(bytes) = std::fs::read(&path) else {
            continue;
        };
        // A malformed registry cannot safely identify process ownership.
        let Ok(persisted) = serde_json::from_slice::<PersistedRoots>(&bytes) else {
            let _ = std::fs::remove_file(&path);
            continue;
        };
        // Installed and dev instances can overlap during an update. Each owns a separate registry,
        // and a live owner's terminals must never be mistaken for another instance's leftovers.
        if still_running(&sys, &persisted.owner) {
            continue;
        }

        let _ = std::fs::remove_file(&path);
        for root in persisted.roots {
            if !still_running(&sys, &root) {
                continue;
            }
            let mut all = collect_descendants(root.pid, &parent_map);
            all.reverse();
            all.push(root.pid);
            for pid in all {
                kill_pid(pid);
            }
            killed_roots += 1;
        }
    }
    killed_roots
}

const SWEEP_INTERVAL: Duration = Duration::from_secs(30);
const SWEEP_IDLE_INTERVAL: Duration = Duration::from_secs(300);

/// Reaps registries whose owner dies after this instance has already started, which commonly
/// happens while an installer replaces a running build.
pub fn start_orphan_sweeper() {
    let _ = std::thread::Builder::new()
        .name("alethe-orphan-sweeper".to_string())
        .spawn(|| loop {
            let interval = if foreign_roots_files().is_empty() {
                SWEEP_IDLE_INTERVAL
            } else {
                SWEEP_INTERVAL
            };
            std::thread::sleep(interval);
            let _ = sweep_orphans_from_previous_session();
        });
}

pub fn get_pty_tree(pty_id: &str) -> Option<PtyTreeInfo> {
    let root_pid = {
        let guard = roots().lock().ok()?;
        guard.get(pty_id).copied()
    };
    let parent_map = get_parent_map();
    let (live_descendants, alive) = if let Some(root) = root_pid {
        let desc = collect_descendants(root, &parent_map);
        let root_alive = parent_map.contains_key(&root) || desc.contains(&root);
        let alive = root_alive || !desc.is_empty();
        (desc, alive)
    } else {
        (Vec::new(), false)
    };
    Some(PtyTreeInfo {
        pty_id: pty_id.to_string(),
        root_pid,
        descendants: live_descendants,
        alive,
    })
}

#[cfg(windows)]
pub fn kill_pid(pid: u32) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    unsafe {
        let process = OpenProcess(PROCESS_TERMINATE, 0, pid);
        if process.is_null() {
            return;
        }
        TerminateProcess(process, 1);
        CloseHandle(process);
    }
}

/// The `kill(2)` target for a single process. 0 and 1 are refused: 0 means "our own process
/// group" and 1 is init.
#[cfg(not(windows))]
fn signal_target(pid: u32) -> Option<i32> {
    i32::try_from(pid).ok().filter(|&pid| pid > 1)
}

/// Signals with kill(2) instead of spawning the `kill` binary. The binary cost a fork, an exec
/// and at least one 50 ms poll per process, so closing an agent with a dozen descendants took
/// most of a second.
#[cfg(not(windows))]
pub fn kill_pid(pid: u32) {
    if let Some(target) = signal_target(pid) {
        unsafe { libc::kill(target, libc::SIGKILL) };
    }
}

pub struct KilledTree {
    pub pids: Vec<u32>,
    pub by_job: bool,
}

pub fn kill_pty_tree(pty_id: &str) -> Result<KilledTree, String> {
    let by_job = pty_jobs::terminate(pty_id);
    let root_pid = {
        let mut guard = roots().lock().map_err(|_| "PTY roots lock poisoned")?;
        guard.remove(pty_id)
    };
    let root = root_pid.ok_or_else(|| format!("No root PID registered for PTY: {pty_id}"))?;
    persist_roots_in_background();
    if by_job {
        return Ok(KilledTree {
            pids: vec![root],
            by_job,
        });
    }

    let mut pids = collect_descendants(root, &get_parent_map());
    pids.reverse();
    pids.push(root);
    for &pid in &pids {
        kill_pid(pid);
    }
    Ok(KilledTree { pids, by_job })
}

#[cfg(windows)]
pub fn kill_tree_by_root(root: u32) {
    let parent_map = crate::resources::process_parents::parent_map();
    let mut pids = collect_descendants(root, &parent_map);
    pids.reverse();
    pids.push(root);
    for pid in pids {
        kill_pid(pid);
    }
}

#[tauri::command]
pub fn get_pty_tree_info(pty_id: String) -> Option<PtyTreeInfo> {
    get_pty_tree(&pty_id)
}

#[tauri::command]
pub async fn kill_pty_tree_cmd(pty_id: String) -> Result<Vec<u32>, String> {
    tokio::task::spawn_blocking(move || kill_pty_tree(&pty_id).map(|killed| killed.pids))
        .await
        .map_err(|error| format!("kill_pty_tree_cmd: blocking task failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::is_roots_registry_name;

    #[test]
    fn the_registry_writer_runs_once_per_burst_of_changes() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::Arc;
        use std::time::Duration;

        let runs = Arc::new(AtomicUsize::new(0));
        let counted = Arc::clone(&runs);
        let requests = super::spawn_coalescing_worker(
            "coalescing-worker-test",
            Duration::from_millis(100),
            move || {
                counted.fetch_add(1, Ordering::SeqCst);
            },
        )
        .expect("worker thread");
        for _ in 0..30 {
            requests.send(()).expect("worker is listening");
        }
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(runs.load(Ordering::SeqCst), 1);

        requests.send(()).expect("worker is listening");
        std::thread::sleep(Duration::from_millis(400));
        assert_eq!(runs.load(Ordering::SeqCst), 2);
    }

    #[cfg(not(windows))]
    #[test]
    fn refuses_signal_targets_that_mean_a_group_or_init() {
        use super::signal_target;
        assert_eq!(signal_target(0), None);
        assert_eq!(signal_target(1), None);
        assert_eq!(signal_target(u32::MAX), None);
        assert_eq!(signal_target(4242), Some(4242));
    }

    #[cfg(not(windows))]
    #[test]
    fn kill_pid_ends_the_process_without_spawning_kill() {
        let mut child = std::process::Command::new("sleep")
            .arg("30")
            .spawn()
            .expect("spawn sleep");
        super::kill_pid(child.id());
        let status = child.wait().expect("wait for sleep");
        use std::os::unix::process::ExitStatusExt;
        assert_eq!(status.signal(), Some(libc::SIGKILL));
    }

    #[test]
    fn an_exit_only_unregisters_the_root_it_belongs_to() {
        let id = "exited-pty-test";
        super::roots().lock().unwrap().insert(id.to_string(), 4242);
        super::unregister_exited_pty(id, 1111);
        assert_eq!(super::roots().lock().unwrap().get(id), Some(&4242));
        super::unregister_exited_pty(id, 4242);
        assert!(!super::roots().lock().unwrap().contains_key(id));
    }

    #[test]
    fn discovers_legacy_and_per_instance_root_registries_only() {
        assert!(is_roots_registry_name("pty_roots.json"));
        assert!(is_roots_registry_name("pty_roots-17124.json"));
        assert!(!is_roots_registry_name("pty_roots-17124.json.tmp"));
        assert!(!is_roots_registry_name("unrelated.json"));
    }
}
