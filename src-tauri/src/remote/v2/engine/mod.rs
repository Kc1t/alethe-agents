//! The v2 engine: the sessions, timelines and terminals the host serves, built from the
//! desktop's agent tabs, PTYs and transcripts.
//!
//! One lock guards the model, and every change is pushed through the host handle while it is
//! held, so log cursors follow the order the model changed in. Transcript reads happen outside it
//! (each transcript has its own lock, always taken first), and so does anything that calls back
//! into the engine, such as answering a held permission request.

mod approvals;
mod control;
mod devices;
mod keys;
mod present;
mod source;
mod terminal;

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::time::{Duration, Instant};

use alethe_host::{BackendError, BackendResult, HostHandle, LogClock, Page, Snapshot};
use alethe_proto::ids::{DeviceId, SessionId};
use alethe_proto::model::{Agent, ComputerInfo, Os, SessionState, SessionSummary, TimelineChange};

pub(crate) use approvals::HeldRequest;
pub(crate) use devices::PendingPairing;
use source::{Loaded, Source};

use super::desktop::{AgentTab, Desktop, WorkspaceProject};
use super::timeline::Timeline;

/// Items a snapshot or a page carries when the phone asks for no number.
const DEFAULT_ITEMS: usize = 50;
const MAX_PAGE_ITEMS: usize = 200;
const MAX_SNAPSHOT_ITEMS: usize = 500;
/// How often a running session whose transcript is not on disk yet looks for it again.
const LOOKUP_INTERVAL: Duration = Duration::from_secs(3);
/// Rounds of reading older transcript parts for one page, so a page of tool noise ends.
const MAX_PAGE_ROUNDS: usize = 8;

pub(crate) struct Engine {
    desktop: Arc<dyn Desktop>,
    clock: LogClock,
    handle: OnceLock<HostHandle>,
    state: Mutex<State>,
}

#[derive(Default)]
struct State {
    sessions: BTreeMap<String, Session>,
    projects: Vec<WorkspaceProject>,
    phones: HashSet<DeviceId>,
    holds: HashMap<String, approvals::Hold>,
    pairing: Option<PendingPairing>,
    /// Removed phones the trust store could not forget yet, with their names.
    unsaved_removals: HashMap<DeviceId, String>,
}

/// One agent tab as the host serves it.
struct Session {
    tab: AgentTab,
    timeline: Timeline,
    source: Option<Source>,
    /// Where the in-memory timeline starts in the transcript; 0 once it reaches the start.
    history_from: u64,
    /// End of what was read. Approvals from hooks take it as their position.
    read_to: u64,
    next_lookup: Instant,
    alive: bool,
    /// When the PTY was seen to exit, while it stays gone.
    exited_at: Option<u64>,
    seen_at: u64,
    pushed: Option<SessionSummary>,
    pushed_state: Option<SessionState>,
    /// Answers picked per question set, until every question of the set has one.
    picks: HashMap<String, Vec<Option<keys::Pick>>>,
    /// Sets whose answer was typed into the terminal; the transcript confirms it later.
    typed: HashSet<String>,
    /// A phone has this terminal open, so a new PTY of the tab is streamed too.
    watched: bool,
    /// The PTY whose output is tapped for it.
    watch: Option<terminal::Watch>,
}

impl Session {
    fn new(tab: AgentTab, loaded: Option<Loaded>, alive: bool) -> Session {
        let mut session = Session {
            tab,
            timeline: Timeline::default(),
            source: None,
            history_from: 0,
            read_to: 0,
            next_lookup: Instant::now() + LOOKUP_INTERVAL,
            alive,
            exited_at: None,
            seen_at: crate::agents::provider_common::now_ms(),
            pushed: None,
            pushed_state: None,
            picks: HashMap::new(),
            typed: HashSet::new(),
            watched: false,
            watch: None,
        };
        session.install(loaded);
        session
    }

    fn install(&mut self, loaded: Option<Loaded>) {
        self.picks.clear();
        self.typed.clear();
        match loaded {
            Some(loaded) => {
                self.timeline = loaded.timeline;
                self.history_from = loaded.history_from;
                self.read_to = loaded.read_to;
                self.source = Some(loaded.source);
            }
            None => {
                self.timeline = Timeline::default();
                self.history_from = 0;
                self.read_to = 0;
                self.source = None;
            }
        }
    }

    /// Whether the tab now points at another transcript.
    fn moved(&self, tab: &AgentTab) -> bool {
        self.tab.conversation != tab.conversation
            || self.tab.agent != tab.agent
            || self.tab.cwd != tab.cwd
    }

    fn id(&self) -> SessionId {
        SessionId::new(self.tab.id.clone())
    }
}

impl Engine {
    pub(crate) fn new(desktop: Arc<dyn Desktop>) -> Arc<Engine> {
        Arc::new(Engine {
            desktop,
            clock: LogClock::new(),
            handle: OnceLock::new(),
            state: Mutex::new(State::default()),
        })
    }

    pub(crate) fn attach(&self, handle: HostHandle) {
        let _ = self.handle.set(handle);
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Pushes timeline changes. Call with the state lock held.
    fn push(&self, session: &SessionId, changes: Vec<TimelineChange>) {
        let Some(handle) = self.handle.get() else {
            return;
        };
        for change in changes {
            handle.timeline_event(session, self.clock.next(), change);
        }
    }

    pub(crate) fn computer(&self) -> ComputerInfo {
        let projects = self.lock().projects.clone();
        self.computer_info(&projects)
    }

    fn computer_info(&self, projects: &[WorkspaceProject]) -> ComputerInfo {
        ComputerInfo {
            id: DeviceId::default(),
            name: self.desktop.computer_name(),
            os: current_os(),
            app_version: self.desktop.app_version(),
            projects: projects
                .iter()
                .map(|project| project.info.clone())
                .collect(),
            agents: vec![Agent::Claude, Agent::Codex],
            ai_accounts: Vec::new(),
            kind: self.desktop.computer_kind(),
        }
    }

    pub(crate) fn sessions(&self) -> Vec<SessionSummary> {
        let state = self.lock();
        state
            .sessions
            .values()
            .map(|session| session.summary(session.state()))
            .collect()
    }

    /// Brings the sessions in line with the workspace: new tabs, closed tabs, new conversations.
    pub(crate) fn refresh(&self) {
        let workspace = self.desktop.workspace();
        let stale: Vec<AgentTab> = {
            let state = self.lock();
            workspace
                .tabs
                .iter()
                .filter(|tab| {
                    state
                        .sessions
                        .get(&tab.id)
                        .is_none_or(|session| session.moved(tab))
                })
                .cloned()
                .collect()
        };
        // Reading transcripts takes a while; it happens before the lock.
        let mut loaded: HashMap<String, Option<Loaded>> = stale
            .iter()
            .map(|tab| (tab.id.clone(), source::load(self.desktop.as_ref(), tab)))
            .collect();
        let alive: HashMap<String, bool> = workspace
            .tabs
            .iter()
            .map(|tab| {
                let alive = tab
                    .pty_id
                    .as_deref()
                    .is_some_and(|pty| self.desktop.pty_alive(pty));
                (tab.id.clone(), alive)
            })
            .collect();

        let mut released = Vec::new();
        {
            let mut state = self.lock();
            if state.projects != workspace.projects {
                state.projects = workspace.projects.clone();
                if let Some(handle) = self.handle.get() {
                    handle.set_computer(self.computer_info(&state.projects));
                }
            }
            let open: HashSet<&str> = workspace.tabs.iter().map(|tab| tab.id.as_str()).collect();
            let closed: Vec<String> = state
                .sessions
                .keys()
                .filter(|id| !open.contains(id.as_str()))
                .cloned()
                .collect();
            for id in closed {
                if let Some(session) = state.sessions.remove(&id) {
                    self.drop_session(&mut state, session, &mut released);
                }
            }
            for tab in workspace.tabs {
                let is_alive = alive.get(&tab.id).copied().unwrap_or(false);
                let fresh = loaded.remove(&tab.id);
                let state = &mut *state;
                match state.sessions.get_mut(&tab.id) {
                    None => {
                        let mut session = Session::new(tab, fresh.flatten(), is_alive);
                        self.publish(&mut session, false);
                        state.sessions.insert(session.tab.id.clone(), session);
                    }
                    Some(session) => {
                        let moved = session.moved(&tab);
                        if moved {
                            // Changed again since the read: the next refresh loads it.
                            let current = fresh.is_some();
                            session.install(fresh.flatten());
                            if current {
                                self.push(&session.id(), vec![TimelineChange::Reset]);
                            }
                        }
                        let restarted = session.tab.pty_id != tab.pty_id;
                        session.tab = tab;
                        session.set_alive(is_alive);
                        if restarted {
                            self.rewatch(session);
                        }
                        self.publish(session, moved);
                    }
                }
            }
        }
        self.release(released);
    }

    /// Reads what the agents appended to their transcripts: those in `changed`, or all.
    pub(crate) fn read(&self, changed: Option<&HashSet<PathBuf>>) {
        let feeds: Vec<(String, Arc<source::Feed>)> = {
            let state = self.lock();
            state
                .sessions
                .iter()
                .filter_map(|(id, session)| {
                    let feed = &session.source.as_ref()?.feed;
                    changed
                        .is_none_or(|paths| paths.contains(&feed.path))
                        .then(|| (id.clone(), Arc::clone(feed)))
                })
                .collect()
        };
        for (id, feed) in feeds {
            match source::read_new(&feed) {
                Ok(source::Read::Lines { lines, read_to }) => {
                    self.apply(&id, &feed, lines, read_to)
                }
                Ok(source::Read::Nothing) => {}
                Ok(source::Read::Replaced) | Err(_) => self.reload(&id, &feed),
            }
        }
    }

    fn apply(&self, id: &str, feed: &Arc<source::Feed>, lines: Vec<(u64, Vec<u8>)>, read_to: u64) {
        let mut state = self.lock();
        let Some(session) = state.sessions.get_mut(id) else {
            return;
        };
        let Some(source) = session
            .source
            .as_mut()
            .filter(|source| Arc::ptr_eq(&source.feed, feed))
        else {
            return;
        };
        let mut out = Vec::new();
        for (offset, line) in &lines {
            source
                .mapper
                .apply(&mut session.timeline, *offset, line, &mut out);
        }
        session.read_to = read_to;
        session.timeline.trim();
        if let Some(first) = session.timeline.first_offset() {
            session.history_from = session.history_from.max(first);
        }
        let answered: Vec<String> = session
            .typed
            .iter()
            .filter(|set| {
                session
                    .timeline
                    .question_set(set)
                    .is_none_or(|set| set.answered)
            })
            .cloned()
            .collect();
        for set in answered {
            session.typed.remove(&set);
        }
        self.push(&session.id(), out);
        self.publish(session, true);
    }

    /// The transcript was replaced or vanished: reads it again from its tail.
    fn reload(&self, id: &str, feed: &Arc<source::Feed>) {
        let tab = {
            let state = self.lock();
            match state.sessions.get(id) {
                Some(session)
                    if session
                        .source
                        .as_ref()
                        .is_some_and(|source| Arc::ptr_eq(&source.feed, feed)) =>
                {
                    session.tab.clone()
                }
                _ => return,
            }
        };
        let loaded = source::load(self.desktop.as_ref(), &tab);
        let mut state = self.lock();
        if let Some(session) = state.sessions.get_mut(id) {
            if session.tab == tab {
                session.install(loaded);
                self.push(&session.id(), vec![TimelineChange::Reset]);
                self.publish(session, false);
            }
        }
    }

    /// Periodic work: PTYs that started or exited, transcripts that appeared, missed appends.
    pub(crate) fn tick(&self) {
        let now = Instant::now();
        let lookups: Vec<AgentTab> = {
            let mut state = self.lock();
            let mut lookups = Vec::new();
            for session in state.sessions.values_mut() {
                let alive = session
                    .tab
                    .pty_id
                    .as_deref()
                    .is_some_and(|pty| self.desktop.pty_alive(pty));
                if alive != session.alive {
                    session.set_alive(alive);
                    if !alive {
                        self.unwatch(session, Some("The terminal exited"));
                    }
                    self.publish(session, true);
                }
                // A new PTY under the same id (a restart) has a stream of its own.
                if alive && session.watched {
                    self.rewatch(session);
                }
                if session.source.is_none()
                    && session.alive
                    && session.tab.conversation.is_some()
                    && session.next_lookup <= now
                {
                    session.next_lookup = now + LOOKUP_INTERVAL;
                    lookups.push(session.tab.clone());
                }
            }
            lookups
        };
        for tab in lookups {
            let Some(loaded) = source::load(self.desktop.as_ref(), &tab) else {
                continue;
            };
            let mut state = self.lock();
            if let Some(session) = state.sessions.get_mut(&tab.id) {
                if session.tab == tab && session.source.is_none() {
                    session.install(Some(loaded));
                    self.push(&session.id(), vec![TimelineChange::Reset]);
                    self.publish(session, true);
                }
            }
        }
        self.read(None);
    }

    /// Transcripts being read, for the file watcher.
    pub(crate) fn transcripts(&self) -> HashSet<PathBuf> {
        let state = self.lock();
        state
            .sessions
            .values()
            .filter_map(|session| Some(session.source.as_ref()?.feed.path.clone()))
            .collect()
    }

    pub(crate) fn snapshot(&self, session: &SessionId, limit: u16) -> BackendResult<Snapshot> {
        let state = self.lock();
        let session = state
            .sessions
            .get(session.as_str())
            .ok_or_else(|| BackendError::not_found("no such session"))?;
        let limit = wanted(limit, MAX_SNAPSHOT_ITEMS);
        let items = session.timeline.newest(limit);
        Ok(Snapshot {
            cursor: self.clock.current(),
            has_older: session.timeline.len() > items.len() || session.history_from > 0,
            items,
            state: session.state(),
        })
    }

    /// Items older than `before`, read from the transcript when memory runs out.
    pub(crate) fn page(&self, session: &SessionId, before: u64, limit: u16) -> BackendResult<Page> {
        let limit = wanted(limit, MAX_PAGE_ITEMS);
        for _ in 0..MAX_PAGE_ROUNDS {
            let (feed, from, format, cwd) = {
                let state = self.lock();
                let current = state
                    .sessions
                    .get(session.as_str())
                    .ok_or_else(|| BackendError::not_found("no such session"))?;
                let (items, older_in_memory) = current.timeline.before(before, limit);
                let source = current.source.as_ref().filter(|_| current.history_from > 0);
                let Some(source) = source.filter(|_| items.len() < limit) else {
                    let has_older = older_in_memory || current.history_from > 0;
                    return Ok(Page { items, has_older });
                };
                (
                    Arc::clone(&source.feed),
                    current.history_from,
                    source.mapper.format,
                    source.mapper.cwd.clone(),
                )
            };
            let mut lines = Vec::new();
            let start = super::transcript::read_before(&feed.path, from, |offset, line| {
                lines.push((offset, line.to_vec()))
            })
            .map_err(|_| BackendError::unavailable("the transcript could not be read"))?;
            let older = source::history(format, &cwd, &lines);
            let mut state = self.lock();
            let Some(current) = state.sessions.get_mut(session.as_str()) else {
                return Err(BackendError::not_found("no such session"));
            };
            let same = current
                .source
                .as_ref()
                .is_some_and(|source| Arc::ptr_eq(&source.feed, &feed));
            if same && current.history_from == from {
                current.timeline.prepend(older);
                current.history_from = start;
                current.timeline.has_older = start > 0;
            }
        }
        let state = self.lock();
        let current = state
            .sessions
            .get(session.as_str())
            .ok_or_else(|| BackendError::not_found("no such session"))?;
        let (items, older_in_memory) = current.timeline.before(before, limit);
        Ok(Page {
            items,
            has_older: older_in_memory || current.history_from > 0,
        })
    }

    /// The session is gone from the workspace.
    fn drop_session(&self, state: &mut State, mut session: Session, released: &mut Vec<String>) {
        self.unwatch(&mut session, Some("The terminal was closed"));
        let holds: Vec<String> = state
            .holds
            .iter()
            .filter(|(_, hold)| hold.session == session.tab.id)
            .map(|(id, _)| id.clone())
            .collect();
        for hold in holds {
            state.holds.remove(&hold);
            released.push(hold);
        }
        if let Some(handle) = self.handle.get() {
            handle.remove_session(&session.id());
        }
    }

    /// Stops everything that points back at the desktop: taps and held requests.
    pub(crate) fn shutdown(&self) {
        let released = {
            let mut state = self.lock();
            for session in state.sessions.values_mut() {
                self.unwatch(session, None);
            }
            state.holds.drain().map(|(id, _)| id).collect::<Vec<_>>()
        };
        self.release(released);
    }
}

/// The number of items asked for, with the default and the cap applied.
fn wanted(limit: u16, max: usize) -> usize {
    match limit {
        0 => DEFAULT_ITEMS,
        limit => (limit as usize).min(max),
    }
}

fn current_os() -> Os {
    if cfg!(target_os = "windows") {
        Os::Windows
    } else if cfg!(target_os = "macos") {
        Os::Mac
    } else if cfg!(target_os = "linux") {
        Os::Linux
    } else {
        Os::Unknown(String::new())
    }
}
