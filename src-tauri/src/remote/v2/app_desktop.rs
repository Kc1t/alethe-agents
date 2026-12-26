//! The engine's view of the running app: agent tabs from `projects.json`, live PTYs and their
//! scrollback, agent transcripts, held permission requests, and the main window, which owns
//! creating and opening tabs.

use std::collections::HashMap;
use std::io::Write;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{mpsc, Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use alethe_proto::limits::TERMINAL_RESYNC_BYTES;
use alethe_proto::model::ComputerKind;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use super::desktop::{
    ActivityKind, AgentKind, AgentTab, Desktop, NewSession, TerminalStart, UiEvent, Workspace,
};
use crate::pty::scrollback::{OutputTap, ScrollbackBuffer};
use crate::pty::PtySessions;

type SharedScrollback = Arc<Mutex<ScrollbackBuffer>>;
type SharedMaster = Arc<Mutex<Box<dyn portable_pty::MasterPty + Send>>>;

pub(crate) const CHANGED_EVENT: &str = "remote-v2://changed";
pub(crate) const CREATE_SESSION_EVENT: &str = "remote-v2://create-session";
pub(crate) const OPEN_SESSION_EVENT: &str = "remote-v2://open-session";
pub(crate) const ACTIVITY_EVENT: &str = "remote-v2://activity";
pub(crate) const MAIN_WINDOW: &str = "main";
/// How long a phone's new session waits for the window to create the tab.
const CREATE_TIMEOUT: Duration = Duration::from_secs(10);
/// A Codex conversation whose rollout was not found is looked up again after this long: a miss
/// walks the whole sessions folder.
const CODEX_MISS_RETRY: Duration = Duration::from_secs(30);
const FALLBACK_SIZE: (u16, u16) = (80, 24);

/// Whether the person is at the computer: the main window has focus. Shared by every start of
/// the host, since a window listener cannot be removed.
static FOCUSED: AtomicBool = AtomicBool::new(true);

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct CreateSessionEvent<'a> {
    request_id: u64,
    project_id: &'a str,
    agent: &'static str,
    task: &'a str,
    extra_args: &'a [String],
    separate_branch: bool,
    device: &'a str,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OpenSessionEvent<'a> {
    project_id: &'a str,
    terminal_id: &'a str,
    tab_id: &'a str,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ActivityEvent<'a> {
    device: &'a str,
    kind: ActivityKind,
    text: &'a str,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChangedEvent {
    pairing_request: bool,
}

pub(crate) struct AppDesktop {
    app: AppHandle,
    sessions: PtySessions,
    computer_name: String,
    computer_kind: Option<ComputerKind>,
    /// The last workspace read whole, kept when a read fails so sessions do not flicker away.
    last_workspace: Mutex<Workspace>,
    next_request: AtomicU64,
    created: Mutex<HashMap<u64, mpsc::Sender<Result<String, String>>>>,
    codex_misses: Mutex<HashMap<String, Instant>>,
}

fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Conversation ids come from `projects.json` and name a file: nothing that walks out of a
/// folder.
fn safe_id(id: &str) -> bool {
    !id.is_empty()
        && id.len() <= 128
        && id
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_')
}

/// Where a replay can start: after the first line break, so it does not open inside an escape
/// sequence, unless the tail already holds the stream from its start.
fn clean_start(tail: &[u8], whole: bool) -> usize {
    if whole {
        return 0;
    }
    match memchr::memchr(b'\n', tail) {
        Some(index) => index + 1,
        None => crate::pty::align_to_char_boundary(tail, 0),
    }
}

impl AppDesktop {
    pub(crate) fn new(app: AppHandle) -> Arc<AppDesktop> {
        let sessions = Arc::clone(app.state::<PtySessions>().inner());
        let computer_name = sysinfo::System::host_name()
            .map(|name| name.trim().to_owned())
            .filter(|name| !name.is_empty())
            .unwrap_or_else(|| "Computer".to_owned());
        Arc::new(AppDesktop {
            app,
            sessions,
            computer_name,
            computer_kind: super::machine::computer_kind(),
            last_workspace: Mutex::new(Workspace::default()),
            next_request: AtomicU64::new(0),
            created: Mutex::new(HashMap::new()),
            codex_misses: Mutex::new(HashMap::new()),
        })
    }

    /// The window answered a phone's new session request.
    pub(crate) fn session_created(&self, request: u64, result: Result<String, String>) {
        if let Some(waiting) = lock(&self.created).remove(&request) {
            let _ = waiting.send(result);
        }
    }

    fn session_parts(&self, pty: &str) -> Option<(SharedScrollback, SharedMaster)> {
        let sessions = self.sessions.lock().ok()?;
        let session = sessions.get(pty)?;
        Some((Arc::clone(&session.scrollback), Arc::clone(&session.master)))
    }

    fn codex_transcript(&self, conversation: &str) -> Option<PathBuf> {
        if lock(&self.codex_misses)
            .get(conversation)
            .is_some_and(|missed| missed.elapsed() < CODEX_MISS_RETRY)
        {
            return None;
        }
        let found = crate::sessions::codex::find_codex_session_file(conversation);
        let mut misses = lock(&self.codex_misses);
        match found {
            Some(_) => {
                misses.remove(conversation);
            }
            None => {
                misses.insert(conversation.to_owned(), Instant::now());
            }
        }
        found
    }
}

/// Tells the remote control page to read the state again.
pub(crate) fn notify_changed(app: &AppHandle) {
    let payload = ChangedEvent {
        pairing_request: false,
    };
    let _ = app.emit_to(MAIN_WINDOW, CHANGED_EVENT, payload);
}

/// Follows the main window's focus. Gaining it hands requests held for a phone back to the
/// terminal, where the person now is.
pub(crate) fn track_focus(app: &AppHandle) {
    static HOOKED: std::sync::Once = std::sync::Once::new();
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    HOOKED.call_once(|| {
        FOCUSED.store(window.is_focused().unwrap_or(true), Ordering::SeqCst);
        window.on_window_event(|event| {
            if let tauri::WindowEvent::Focused(focused) = event {
                FOCUSED.store(*focused, Ordering::SeqCst);
                if *focused {
                    std::thread::spawn(super::release_holds);
                }
            }
        });
    });
}

impl Desktop for AppDesktop {
    fn workspace(&self) -> Workspace {
        let read = crate::system::paths::projects_file_path(&self.app)
            .and_then(|path| std::fs::read_to_string(path).map_err(|error| error.to_string()))
            .ok()
            .and_then(|text| super::workspace::parse(&text));
        let mut last = lock(&self.last_workspace);
        if let Some(workspace) = read {
            *last = workspace;
        }
        last.clone()
    }

    fn computer_name(&self) -> String {
        self.computer_name.clone()
    }

    fn computer_kind(&self) -> Option<ComputerKind> {
        self.computer_kind.clone()
    }

    fn app_version(&self) -> String {
        self.app.package_info().version.to_string()
    }

    fn pty_alive(&self, pty: &str) -> bool {
        self.sessions
            .lock()
            .map(|sessions| sessions.contains_key(pty))
            .unwrap_or(false)
    }

    fn pty_write(&self, pty: &str, data: &[u8]) -> Result<(), String> {
        let writer = {
            let sessions = self
                .sessions
                .lock()
                .map_err(|_| "PTY sessions lock poisoned".to_owned())?;
            let session = sessions
                .get(pty)
                .ok_or_else(|| "PTY not found".to_owned())?;
            Arc::clone(&session.writer)
        };
        let mut writer = writer
            .lock()
            .map_err(|_| "PTY writer lock poisoned".to_owned())?;
        writer.write_all(data).map_err(|error| error.to_string())?;
        writer.flush().map_err(|error| error.to_string())
    }

    fn pty_resize(&self, pty: &str, cols: u16, rows: u16) -> Result<(), String> {
        let hub = Arc::clone(self.app.state::<Arc<crate::remote::RemoteHub>>().inner());
        crate::pty::resize_now(&self.app, &self.sessions, &hub, pty, cols, rows)
    }

    fn terminal_tap(&self, pty: &str, tap: Option<Arc<dyn OutputTap>>) -> Option<TerminalStart> {
        let (scrollback, master) = self.session_parts(pty)?;
        let mut buffer = scrollback.lock().ok()?;
        let installing = tap.is_some();
        buffer.tap = tap;
        if !installing {
            return None;
        }
        // Read under the scrollback lock, which resizes report through too.
        let (cols, rows) = master
            .lock()
            .ok()
            .and_then(|master| master.get_size().ok())
            .map(|size| (size.cols, size.rows))
            .unwrap_or(FALLBACK_SIZE);
        let tail = crate::pty::deque_tail(&buffer.data, TERMINAL_RESYNC_BYTES as usize);
        let whole = tail.len() as u64 == buffer.written;
        let replay = tail[clean_start(&tail, whole)..].to_vec();
        Some(TerminalStart {
            epoch: buffer.stream_epoch,
            offset: buffer.written - replay.len() as u64,
            replay,
            cols,
            rows,
        })
    }

    fn terminal_epoch(&self, pty: &str) -> Option<u64> {
        let (scrollback, _) = self.session_parts(pty)?;
        let buffer = scrollback.lock().ok()?;
        Some(buffer.stream_epoch)
    }

    fn transcript(&self, tab: &AgentTab) -> Option<PathBuf> {
        let conversation = tab.conversation.as_deref().filter(|id| safe_id(id))?;
        match tab.agent {
            AgentKind::Claude => crate::sessions::claude::project_dirs_for_cwd(&tab.cwd)
                .ok()?
                .into_iter()
                .map(|dir| dir.join(format!("{conversation}.jsonl")))
                .find(|path| path.is_file()),
            AgentKind::Codex => self.codex_transcript(conversation),
        }
    }

    fn create_session(&self, request: NewSession) -> Result<String, String> {
        let id = self.next_request.fetch_add(1, Ordering::SeqCst) + 1;
        let (sender, receiver) = mpsc::channel();
        lock(&self.created).insert(id, sender);
        let event = CreateSessionEvent {
            request_id: id,
            project_id: &request.project_id,
            agent: request.agent.as_str(),
            task: &request.task,
            extra_args: &request.extra_args,
            separate_branch: request.separate_branch,
            device: &request.device,
        };
        if let Err(error) = self.app.emit_to(MAIN_WINDOW, CREATE_SESSION_EVENT, event) {
            lock(&self.created).remove(&id);
            return Err(error.to_string());
        }
        let answer = receiver.recv_timeout(CREATE_TIMEOUT);
        lock(&self.created).remove(&id);
        answer.unwrap_or_else(|_| Err("the window did not answer in time".to_owned()))
    }

    fn open_session(&self, tab: &AgentTab) -> Result<(), String> {
        let event = OpenSessionEvent {
            project_id: &tab.project_id,
            terminal_id: &tab.terminal_id,
            tab_id: &tab.id,
        };
        self.app
            .emit_to(MAIN_WINDOW, OPEN_SESSION_EVENT, event)
            .map_err(|error| error.to_string())
    }

    fn permission_answer(&self, hold: &str, body: Option<String>) -> Result<(), String> {
        crate::agents::events::remote_permission_answer(hold, body)
    }

    fn permission_release(&self, holds: &[String]) {
        crate::agents::events::remote_permission_release(&self.app, holds);
    }

    fn ui_event(&self, event: UiEvent) {
        let payload = ChangedEvent {
            pairing_request: event == UiEvent::PairingRequest,
        };
        let _ = self.app.emit_to(MAIN_WINDOW, CHANGED_EVENT, payload);
    }

    fn user_present(&self) -> bool {
        FOCUSED.load(Ordering::SeqCst)
    }

    fn activity(&self, device: &str, kind: ActivityKind, text: &str) {
        let event = ActivityEvent { device, kind, text };
        let _ = self.app.emit_to(MAIN_WINDOW, ACTIVITY_EVENT, event);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn conversation_ids_cannot_name_other_files() {
        assert!(safe_id("5f1c2d3e-0000-4000-8000-1234567890ab"));
        assert!(!safe_id("../../etc/passwd"));
        assert!(!safe_id("a/b"));
        assert!(!safe_id(""));
    }

    #[test]
    fn replays_start_on_a_line_unless_they_hold_everything() {
        assert_eq!(clean_start(b"tail of a line\nnext line\n", false), 15);
        assert_eq!(clean_start(b"from the start\n", true), 0);
        assert_eq!(clean_start(&[0x80, 0x80, b'a'], false), 2);
    }
}
