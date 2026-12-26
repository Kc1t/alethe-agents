//! Keeps the engine current on one thread: transcript appends as the file watcher reports them
//! (with a sweep every second for what it misses), PTYs that start or exit, and workspace changes
//! when the window saves `projects.json` (with a slower sweep).

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::sync::Arc;
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use notify::{Config, RecommendedWatcher, RecursiveMode, Watcher};
use tauri::{AppHandle, EventId, Listener};

use super::engine::Engine;

const TICK: Duration = Duration::from_secs(1);
const REFRESH: Duration = Duration::from_secs(15);
/// Appends that arrive this close together are read in one pass.
const COALESCE: Duration = Duration::from_millis(25);

enum Wake {
    Files(Vec<PathBuf>),
    Workspace,
    Stop,
}

pub(crate) struct Worker {
    app: AppHandle,
    wake: Sender<Wake>,
    listener: EventId,
    thread: Option<JoinHandle<()>>,
}

impl Worker {
    pub(crate) fn spawn(app: &AppHandle, engine: Arc<Engine>) -> Worker {
        let (wake, inbox) = mpsc::channel();
        let saved = wake.clone();
        let listener = app.listen_any(crate::projects::PROJECTS_SAVED_EVENT, move |_| {
            let _ = saved.send(Wake::Workspace);
        });
        let files = wake.clone();
        let thread = std::thread::Builder::new()
            .name("alethe-remote-v2".to_owned())
            .spawn(move || run(engine, inbox, files))
            .map_err(|error| eprintln!("[remote-v2] could not start the worker: {error}"))
            .ok();
        Worker {
            app: app.clone(),
            wake,
            listener,
            thread,
        }
    }

    /// Stops the thread and waits for it, so nothing reads after the host is gone.
    pub(crate) fn stop(mut self) {
        self.app.unlisten(self.listener);
        let _ = self.wake.send(Wake::Stop);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

fn watcher(files: Sender<Wake>) -> Option<RecommendedWatcher> {
    let handler = move |event: notify::Result<notify::Event>| {
        if let Ok(event) = event {
            if event.kind.is_modify() || event.kind.is_create() {
                let _ = files.send(Wake::Files(event.paths));
            }
        }
    };
    RecommendedWatcher::new(handler, Config::default())
        .map_err(|error| eprintln!("[remote-v2] no file watcher, reading every second: {error}"))
        .ok()
}

/// Watches the folders of the transcripts being read, and stops watching the others.
fn sync_watches(
    engine: &Engine,
    watcher: &mut Option<RecommendedWatcher>,
    watched: &mut HashSet<PathBuf>,
) {
    let Some(watcher) = watcher else {
        return;
    };
    let wanted: HashSet<PathBuf> = engine
        .transcripts()
        .into_iter()
        .filter_map(|path| path.parent().map(PathBuf::from))
        .collect();
    for dir in watched.difference(&wanted) {
        let _ = watcher.unwatch(dir);
    }
    watched.retain(|dir| wanted.contains(dir));
    for dir in wanted {
        if !watched.contains(&dir) && watcher.watch(&dir, RecursiveMode::NonRecursive).is_ok() {
            watched.insert(dir);
        }
    }
}

fn run(engine: Arc<Engine>, inbox: Receiver<Wake>, files: Sender<Wake>) {
    let mut watcher = watcher(files);
    let mut watched = HashSet::new();
    sync_watches(&engine, &mut watcher, &mut watched);
    let mut next_tick = Instant::now() + TICK;
    let mut next_refresh = Instant::now() + REFRESH;
    loop {
        let wait = next_tick.saturating_duration_since(Instant::now());
        let mut changed: HashSet<PathBuf> = HashSet::new();
        let mut refresh = false;
        match inbox.recv_timeout(wait) {
            Ok(Wake::Stop) | Err(RecvTimeoutError::Disconnected) => return,
            Ok(Wake::Files(paths)) => changed.extend(paths),
            Ok(Wake::Workspace) => refresh = true,
            Err(RecvTimeoutError::Timeout) => {}
        }
        if !changed.is_empty() {
            let until = Instant::now() + COALESCE;
            while let Ok(wake) = inbox.recv_timeout(until.saturating_duration_since(Instant::now()))
            {
                match wake {
                    Wake::Stop => return,
                    Wake::Files(paths) => changed.extend(paths),
                    Wake::Workspace => refresh = true,
                }
            }
            let changed: HashSet<PathBuf> = changed
                .into_iter()
                .filter_map(|path| path.canonicalize().ok())
                .collect();
            engine.read(Some(&changed));
        }
        let now = Instant::now();
        if refresh || now >= next_refresh {
            next_refresh = now + REFRESH;
            engine.refresh();
            sync_watches(&engine, &mut watcher, &mut watched);
        }
        if now >= next_tick {
            next_tick = now + TICK;
            engine.tick();
            sync_watches(&engine, &mut watcher, &mut watched);
        }
    }
}
