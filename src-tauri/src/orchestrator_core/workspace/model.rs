//! What a planner is told about the workspace. The app fills these in; `to_json` is the shape the
//! contract fixes.

use serde::Deserialize;
use serde_json::{json, Map, Value};

use super::outcome::AgentReport;
use super::{same_name, Caller};

const MESSAGE_CHARACTERS: usize = 8_000;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TerminalState {
    Running,
    Suspended,
    Stopped,
    Exited,
    Failed,
}

impl TerminalState {
    fn as_str(self) -> &'static str {
        match self {
            Self::Running => "running",
            Self::Suspended => "suspended",
            Self::Stopped => "stopped",
            Self::Exited => "exited",
            Self::Failed => "failed",
        }
    }
}

#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Activity {
    Starting,
    Idle,
    Working,
    NeedsInput,
    Done,
}

impl Activity {
    pub(super) fn as_str(self) -> &'static str {
        match self {
            Self::Starting => "starting",
            Self::Idle => "idle",
            Self::Working => "working",
            Self::NeedsInput => "needs_input",
            Self::Done => "done",
        }
    }

    pub(super) fn is_busy_name(name: &str) -> bool {
        name == Self::Starting.as_str() || name == Self::Working.as_str()
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlledTerminal {
    pub id: String,
    /// The id its agent calls the tools with.
    #[serde(default)]
    pub planner_id: Option<String>,
    pub title: String,
    pub agent: String,
    pub state: TerminalState,
    #[serde(default)]
    pub activity: Option<Activity>,
    #[serde(default)]
    pub quiet_seconds: Option<u64>,
    #[serde(default)]
    pub age_seconds: Option<u64>,
    #[serde(default)]
    pub memory_mb: Option<u64>,
    #[serde(default)]
    pub live_workers: usize,
    #[serde(default)]
    pub is_shell: bool,
    #[serde(default)]
    pub is_visible: bool,
    #[serde(default)]
    pub is_in_use: bool,
    /// The person is typing there, or left text they did not send.
    #[serde(default)]
    pub is_being_typed: bool,
    #[serde(default)]
    pub runs_background_command: bool,
    /// It runs inside WSL, where its processes are out of sight.
    #[serde(default)]
    pub hides_its_processes: bool,
    #[serde(default)]
    pub has_pending_message: bool,
    #[serde(default)]
    pub grid_id: Option<String>,
    /// Where its conversation is kept. The app reads these; no answer carries them.
    #[serde(default)]
    pub session_id: Option<String>,
    #[serde(default)]
    pub cwd: Option<String>,
    /// What its agent last said about the work it was sent.
    #[serde(skip)]
    pub report: Option<AgentReport>,
}

impl ControlledTerminal {
    pub(super) fn is_running(&self) -> bool {
        self.state == TerminalState::Running
    }

    pub(super) fn is_busy(&self) -> bool {
        self.is_running()
            && matches!(
                self.activity,
                Some(Activity::Working) | Some(Activity::Starting)
            )
    }

    /// Its screen changed just now, which an agent whose turn is over has no reason to do.
    pub(super) fn is_printing(&self) -> bool {
        self.is_running()
            && self
                .quiet_seconds
                .is_some_and(|quiet| quiet < super::QUIET_SECONDS)
    }

    pub(super) fn needs_answer(&self) -> bool {
        self.is_running() && self.activity == Some(Activity::NeedsInput)
    }

    /// Whether a line can be typed there now without interrupting anybody.
    pub(super) fn takes_a_notice(&self) -> bool {
        self.is_running() && !self.is_busy() && !self.needs_answer() && !self.is_being_typed
    }

    pub(super) fn is_caller(&self, caller: &str) -> bool {
        self.id == caller || self.planner_id.as_deref() == Some(caller)
    }

    pub(super) fn to_json(&self, caller: &str) -> Value {
        let mut object = Map::new();
        object.insert("terminalId".into(), json!(self.id));
        object.insert("title".into(), json!(self.title));
        object.insert("agent".into(), json!(self.agent));
        object.insert("state".into(), json!(self.state.as_str()));
        if self.is_running() {
            if let Some(activity) = self.activity {
                object.insert("activity".into(), json!(activity.as_str()));
            }
            if let Some(quiet) = self.quiet_seconds {
                object.insert("quietSeconds".into(), json!(quiet));
            }
            if let Some(memory) = self.memory_mb {
                object.insert("memoryMB".into(), json!(memory));
            }
        }
        if self.is_visible {
            object.insert("onScreen".into(), json!(true));
        }
        if self.live_workers > 0 {
            object.insert("liveWorkers".into(), json!(self.live_workers));
        }
        if self.has_pending_message {
            object.insert("firstMessagePending".into(), json!(true));
        }
        if self.runs_background_command {
            object.insert("backgroundCommand".into(), json!(true));
        }
        if let Some(report) = &self.report {
            object.insert("report".into(), report.to_json());
        }
        if let Some(grid) = &self.grid_id {
            object.insert("gridId".into(), json!(grid));
        }
        if self.is_caller(caller) {
            object.insert("you".into(), json!(true));
        }
        Value::Object(object)
    }
}

/// `described_at` is already ISO 8601 UTC.
fn add_description(
    object: &mut Map<String, Value>,
    description: Option<&str>,
    described_at: Option<&str>,
) {
    let Some(description) = description.filter(|text| !text.is_empty()) else {
        return;
    };
    object.insert("description".into(), json!(description));
    if let Some(described_at) = described_at {
        object.insert("describedAt".into(), json!(described_at));
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlledGrid {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub described_at: Option<String>,
}

impl ControlledGrid {
    pub(super) fn add_description_to(&self, object: &mut Map<String, Value>) {
        add_description(
            object,
            self.description.as_deref(),
            self.described_at.as_deref(),
        );
    }

    fn to_json(&self) -> Value {
        let mut object = Map::new();
        object.insert("gridId".into(), json!(self.id));
        object.insert("name".into(), json!(self.name));
        self.add_description_to(&mut object);
        Value::Object(object)
    }
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlledProject {
    pub id: String,
    pub name: String,
    pub folder: String,
    #[serde(default)]
    pub description: Option<String>,
    #[serde(default)]
    pub described_at: Option<String>,
    #[serde(default)]
    pub grids: Vec<ControlledGrid>,
    #[serde(default)]
    pub terminals: Vec<ControlledTerminal>,
}

impl ControlledProject {
    pub(super) fn grid(&self, reference: &str) -> Option<&ControlledGrid> {
        self.grids
            .iter()
            .find(|grid| grid.id == reference)
            .or_else(|| {
                self.grids
                    .iter()
                    .find(|grid| same_name(&grid.name, reference))
            })
    }

    pub(super) fn required_grid(&self, reference: &str) -> Result<&ControlledGrid, String> {
        self.grid(reference).ok_or_else(|| {
            format!(
                "{} has no grid {reference}: call alethe_terminals, or alethe_open_grid",
                self.name
            )
        })
    }

    pub(super) fn add_description_to(&self, object: &mut Map<String, Value>) {
        add_description(
            object,
            self.description.as_deref(),
            self.described_at.as_deref(),
        );
    }

    pub(super) fn to_json(&self, caller: &str) -> Value {
        let mut object = Map::new();
        object.insert("projectId".into(), json!(self.id));
        object.insert("name".into(), json!(self.name));
        object.insert("folder".into(), json!(self.folder));
        self.add_description_to(&mut object);
        if !self.grids.is_empty() {
            let grids: Vec<Value> = self.grids.iter().map(ControlledGrid::to_json).collect();
            object.insert("grids".into(), json!(grids));
        }
        let terminals: Vec<Value> = self
            .terminals
            .iter()
            .map(|terminal| terminal.to_json(caller))
            .collect();
        object.insert("terminals".into(), json!(terminals));
        Value::Object(object)
    }
}

/// An agent in a chat pane. It can put others to work, but it is not a terminal and no tool lists it.
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ControlledChat {
    /// The name of its project. None for a chat outside one.
    #[serde(default)]
    pub project: Option<String>,
    /// It runs, its turn is over, it asked nothing and nobody is typing there.
    pub is_free: bool,
}

/// Everything open in the app: the projects, and the agents a new terminal can run.
#[derive(Clone, Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub agents: Vec<String>,
    pub projects: Vec<ControlledProject>,
}

impl Workspace {
    pub fn terminals(&self) -> impl Iterator<Item = &ControlledTerminal> {
        self.projects.iter().flat_map(|project| &project.terminals)
    }

    pub fn terminals_mut(&mut self) -> impl Iterator<Item = &mut ControlledTerminal> {
        self.projects
            .iter_mut()
            .flat_map(|project| &mut project.terminals)
    }

    /// The terminal the caller runs in, unless it is a chat or another computer.
    pub(super) fn terminal_of(&self, caller: &Caller) -> Option<&ControlledTerminal> {
        self.terminals()
            .find(|terminal| terminal.is_caller(&caller.id))
    }

    /// What a planner is known by while it waits: its terminal's id, which stays the same when its
    /// process starts again, or its chat's.
    pub(super) fn planner_id(&self, caller: &Caller) -> String {
        self.terminal_of(caller)
            .map_or_else(|| caller.id.clone(), |terminal| terminal.id.clone())
    }

    /// A terminal and the project it is in.
    pub(super) fn placed(&self, id: &str) -> Option<(&ControlledProject, &ControlledTerminal)> {
        self.projects.iter().find_map(|project| {
            let mut terminals = project.terminals.iter();
            let found = terminals.find(|terminal| terminal.id == id)?;
            Some((project, found))
        })
    }

    pub(super) fn terminal(&self, id: &str) -> Result<ControlledTerminal, String> {
        self.terminals()
            .find(|terminal| terminal.id == id)
            .cloned()
            .ok_or_else(|| {
                format!("unknown terminal {id}: call alethe_terminals for the current ids")
            })
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct OpenTerminal {
    pub project_id: String,
    pub agent: String,
    pub message: Option<String>,
    pub title: Option<String>,
    pub model: Option<String>,
    pub grid_id: Option<String>,
}

/// One message of a terminal's conversation. `role` is user, assistant or question.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Message {
    pub role: String,
    pub text: String,
}

impl Message {
    pub(super) fn to_json(&self) -> Value {
        let text = match self.text.char_indices().nth(MESSAGE_CHARACTERS) {
            Some((cut, _)) => format!("{}\n[cut]", &self.text[..cut]),
            None => self.text.clone(),
        };
        json!({ "role": self.role, "text": text })
    }
}
