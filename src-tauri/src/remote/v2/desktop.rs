//! What the v2 engine needs from the desktop app. The app implements it over its Tauri state
//! (`app_desktop.rs`); the tests implement it over plain data, so the whole engine runs against a
//! real host and a test phone without a window.

use std::path::PathBuf;
use std::sync::Arc;

use alethe_proto::model::{ComputerKind, ProjectInfo};
use serde::Serialize;

use crate::pty::scrollback::OutputTap;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum AgentKind {
    Claude,
    Codex,
}

impl AgentKind {
    pub(crate) fn parse(kind: &str) -> Option<AgentKind> {
        match kind {
            "claude" => Some(AgentKind::Claude),
            "codex" => Some(AgentKind::Codex),
            _ => None,
        }
    }

    /// The tab type in `projects.json`.
    pub(crate) fn as_str(self) -> &'static str {
        match self {
            AgentKind::Claude => "claude",
            AgentKind::Codex => "codex",
        }
    }

    pub(crate) fn label(self) -> &'static str {
        match self {
            AgentKind::Claude => "Claude Code",
            AgentKind::Codex => "Codex",
        }
    }
}

/// An agent tab of the workspace, which is what a v2 session is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AgentTab {
    /// The tab id, stable across restarts: the session id.
    pub(crate) id: String,
    pub(crate) project_id: String,
    pub(crate) project: String,
    pub(crate) terminal_id: String,
    pub(crate) agent: AgentKind,
    pub(crate) name: String,
    pub(crate) cwd: String,
    pub(crate) pty_id: Option<String>,
    /// The agent's own conversation id (Claude session id, Codex thread id).
    pub(crate) conversation: Option<String>,
    pub(crate) last_used_at: Option<u64>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct Workspace {
    pub(crate) tabs: Vec<AgentTab>,
    pub(crate) projects: Vec<WorkspaceProject>,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct WorkspaceProject {
    pub(crate) id: String,
    pub(crate) info: ProjectInfo,
}

/// Where a terminal stream starts: read together with installing the tap, under the PTY's
/// scrollback lock, so no output falls between the replay and the first tapped chunk.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct TerminalStart {
    pub(crate) epoch: u64,
    /// Stream offset of `replay[0]`.
    pub(crate) offset: u64,
    pub(crate) replay: Vec<u8>,
    pub(crate) cols: u16,
    pub(crate) rows: u16,
}

/// A session a phone asked for, handed to the window, which owns terminal creation.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct NewSession {
    pub(crate) project_id: String,
    pub(crate) agent: AgentKind,
    pub(crate) task: String,
    /// Fixed launcher flags for the run mode (never text from the phone).
    pub(crate) extra_args: Vec<String>,
    /// Work in a worktree of its own.
    pub(crate) separate_branch: bool,
    pub(crate) device: String,
}

/// What a phone did, which the window shows as a toast in the person's language.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) enum ActivityKind {
    Message,
    Started,
    Stopped,
    Resumed,
    Answered,
    Allowed,
    Denied,
}

/// Something the remote control page should show.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum UiEvent {
    /// A phone wants to pair; the page shows its four words.
    PairingRequest,
    /// Pairing ended, devices changed, or the host started or stopped.
    Changed,
}

pub(crate) trait Desktop: Send + Sync + 'static {
    fn workspace(&self) -> Workspace;
    fn computer_name(&self) -> String;
    /// Laptop, desktop or server, when the machine says.
    fn computer_kind(&self) -> Option<ComputerKind>;
    fn app_version(&self) -> String;
    fn pty_alive(&self, pty: &str) -> bool;
    fn pty_write(&self, pty: &str, data: &[u8]) -> Result<(), String>;
    fn pty_resize(&self, pty: &str, cols: u16, rows: u16) -> Result<(), String>;
    /// Installs (`Some`) or removes the output tap of a live PTY.
    fn terminal_tap(&self, pty: &str, tap: Option<Arc<dyn OutputTap>>) -> Option<TerminalStart>;
    /// The stream epoch of a live PTY, which changes when the PTY is replaced.
    fn terminal_epoch(&self, pty: &str) -> Option<u64>;
    /// The transcript of a tab's conversation, once the agent wrote one.
    fn transcript(&self, tab: &AgentTab) -> Option<PathBuf>;
    /// Asks the window for a new agent tab and returns its id.
    fn create_session(&self, request: NewSession) -> Result<String, String>;
    /// Asks the window to open (and so start) a tab's terminal.
    fn open_session(&self, tab: &AgentTab) -> Result<(), String>;
    /// Answers a held permission request; `None` hands it back to the agent's own prompt.
    fn permission_answer(&self, hold: &str, body: Option<String>) -> Result<(), String>;
    fn permission_release(&self, holds: &[String]);
    fn ui_event(&self, event: UiEvent);
    /// Whether the person is at the computer (its window has focus). Permission prompts then
    /// stay in the terminal instead of waiting for a phone.
    fn user_present(&self) -> bool;
    /// A phone typed into a terminal or ran a command: the window shows who did. `text` is the
    /// message or task, or the session's title.
    fn activity(&self, device: &str, kind: ActivityKind, text: &str);
}
