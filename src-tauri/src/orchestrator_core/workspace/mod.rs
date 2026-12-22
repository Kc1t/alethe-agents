//! The tools that let a planner work on the person's own projects and terminals, here and on the
//! computers linked to this one. The contract both apps follow is `docs/COMPUTER_LINK.md`.
//!
//! Tauri-free like the rest of the core: the app supplies a `WorkspaceHost`, which reads and changes
//! the workspace, and a `ComputerLinks`, which reaches the linked computers.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};

use super::guard;

mod computers;
mod conversation;
mod core_state;
mod folders;
mod followed;
mod following;
mod model;
mod news;
mod outcome;
mod places;
mod suspension;
#[cfg(test)]
mod tests;

pub use computers::ComputerStatus;
pub use folders::expand_home;
// The app uses all of these; the MCP binary, built from the same files, does not.
#[allow(unused_imports)]
pub use model::{
    Activity, ControlledChat, ControlledTerminal, Message, OpenTerminal, TerminalState, Workspace,
};
#[allow(unused_imports)]
pub use outcome::without_signature;
#[allow(unused_imports)]
pub use suspension::runs_background_command;

use folders::Folders;
use followed::Followed;
use model::ControlledProject;

const COMPUTERS_TOOL: &str = "alethe_computers";
const READ_TOOL: &str = "alethe_read_terminal";
const WAIT_TOOL: &str = "alethe_wait";
const REPORT_TOOL: &str = "alethe_report";
const DEFAULT_AGENT: &str = "claude";
const AGENTS_WITH_MODEL: [&str; 2] = ["claude", "codex"];
/// What a planner does after sending work: nothing, because Alethe follows it.
const NEXT_STEP: &str = "you get a message when it is done, asks something or stops: end your turn, or call alethe_wait if you have nothing else to do";
const LINKED_CALLER: &str = "computer:";
const CANCELLED: &str = "that call was cancelled";
/// Longer than any call waits.
const CANCELLED_KEPT: Duration = Duration::from_secs(120);
/// An agent that works changes its screen more often than this.
const QUIET_SECONDS: u64 = 5;

type Arguments = Map<String, Value>;

/// How much of each terminal a caller needs: reading the process table is the expensive part, and a
/// wait looks at the workspace twice a second.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Detail {
    Activity,
    Processes,
}

/// Reads and changes the workspace. Implemented by the app.
pub trait WorkspaceHost: Send + Sync {
    fn home(&self) -> Option<PathBuf>;
    fn workspace(&self, detail: Detail) -> Result<Workspace, String>;
    fn open_project(&self, folder: &str, name: Option<&str>) -> Result<String, String>;
    fn open_grid(&self, project: &str, name: &str) -> Result<String, String>;
    fn describe(&self, project: &str, grid: Option<&str>, text: &str) -> Result<(), String>;
    fn open_terminal(&self, request: &OpenTerminal) -> Result<String, String>;
    fn send(&self, terminal: &str, message: &str) -> Result<(), String>;
    fn resume(&self, terminal: &str) -> Result<(), String>;
    fn can_resume(&self, terminal: &str) -> bool;
    /// Answers with the ones it did suspend.
    fn suspend(&self, terminals: &[String]) -> Result<Vec<String>, String>;
    fn messages(&self, terminal: &str, limit: usize) -> Vec<Message>;
    fn screen(&self, terminal: &str) -> Option<String>;
    /// The chat this planner runs in. `None` when there is none, or no longer.
    fn chat(&self, planner: &str) -> Result<Option<ControlledChat>, String>;
    /// Types a notice for a planner that has nothing to do: a terminal by its id, or a chat. Answers
    /// whether it did, and never starts one that is not running.
    fn wake(&self, planner: &str, notice: &str) -> bool;
}

/// Reaches the computers linked to this one. Implemented by the app.
pub trait ComputerLinks: Send + Sync {
    /// Name and platform of this computer.
    fn this_computer(&self) -> (String, String);
    fn statuses(&self) -> Vec<ComputerStatus>;
    /// Runs `tool` on the computer with that id or name, and answers with its name and reply.
    fn call(
        &self,
        computer: &str,
        tool: &str,
        arguments: &Arguments,
    ) -> Result<(String, Value), String>;
}

/// Who is asking: an agent in one of this app's terminals or chats, or a linked computer.
#[derive(Clone, Debug)]
pub struct Caller {
    pub id: String,
    pub agent: Option<String>,
    /// The id of the MCP request this call came in, which is how a planner cancels it.
    pub request: Option<String>,
}

impl Caller {
    fn linked_computer(link: &str) -> Self {
        Self {
            id: format!("{LINKED_CALLER}{link}"),
            agent: None,
            request: None,
        }
    }

    fn is_linked_computer(&self) -> bool {
        self.id.starts_with(LINKED_CALLER)
    }
}

#[derive(Clone, Copy, Debug)]
struct Pace {
    /// Between two looks at a terminal.
    poll: Duration,
    /// How long an agent must stay calm before its turn counts as over.
    settle: Duration,
    /// How long an agent has to start on a message.
    start: Duration,
    /// Between two looks at the agents planners put to work.
    follow: Duration,
    /// Between two questions to a linked computer that did not answer.
    retry: Duration,
    /// How long a linked computer may fail before its agents count as out of reach.
    outage: Duration,
}

impl Default for Pace {
    fn default() -> Self {
        Self {
            poll: Duration::from_millis(500),
            settle: Duration::from_secs(3),
            start: Duration::from_secs(15),
            follow: Duration::from_secs(2),
            retry: Duration::from_secs(30),
            outage: Duration::from_secs(600),
        }
    }
}

#[derive(Clone)]
pub struct WorkspaceControl {
    host: Arc<dyn WorkspaceHost>,
    computers: Option<Arc<dyn ComputerLinks>>,
    pace: Pace,
    followed: Arc<Mutex<Followed>>,
    /// Held by whoever is finding out how the followed agents are doing.
    refreshing: Arc<Mutex<()>>,
    /// The requests planners gave up on lately, with when.
    cancelled: Arc<Mutex<HashMap<(String, String), Instant>>>,
}

/// The definitions both apps list, in the order both list them.
pub(super) fn tools() -> Vec<Value> {
    serde_json::from_str(include_str!("../../../assets/workspace-tools.json")).unwrap_or_default()
}

fn is_workspace_tool(name: &str) -> bool {
    tools().iter().any(|tool| tool["name"] == name)
}

impl WorkspaceControl {
    pub fn new(host: Arc<dyn WorkspaceHost>, computers: Option<Arc<dyn ComputerLinks>>) -> Self {
        Self {
            host,
            computers,
            pace: Pace::default(),
            followed: Arc::default(),
            refreshing: Arc::default(),
            cancelled: Arc::default(),
        }
    }

    /// The person interrupted the planner, or it stopped waiting for that request.
    pub fn cancel(&self, planner: &str, request: &str) {
        let mut cancelled = guard(&self.cancelled);
        cancelled.retain(|_, at| at.elapsed() < CANCELLED_KEPT);
        cancelled.insert((planner.to_string(), request.to_string()), Instant::now());
    }

    /// It started again and numbers its requests from the beginning.
    pub fn forget_cancelled(&self, planner: &str) {
        guard(&self.cancelled).retain(|(of, _), _| of != planner);
    }

    fn is_cancelled(&self, caller: &Caller) -> bool {
        caller.request.as_ref().is_some_and(|request| {
            guard(&self.cancelled).contains_key(&(caller.id.clone(), request.clone()))
        })
    }

    fn call(&self, name: &str, arguments: &Arguments, caller: &Caller) -> Result<Value, String> {
        if name != COMPUTERS_TOOL {
            if let Some(computer) = text(arguments, "computer") {
                if !self.is_this_computer(&computer) {
                    return self.forward(name, arguments, &computer, caller);
                }
            }
        }
        match name {
            COMPUTERS_TOOL => Ok(self.list_computers()),
            "alethe_terminals" => self.list(arguments, caller),
            "alethe_open_project" => self.open_project(arguments),
            "alethe_open_grid" => self.open_grid(arguments),
            "alethe_describe" => self.describe(arguments),
            "alethe_list_folder" => self.folders()?.list(text(arguments, "folder").as_deref()),
            "alethe_create_folder" => self.create_folder(arguments),
            "alethe_read_file" => self.read_file(arguments),
            "alethe_open_terminal" => self.open_terminal(arguments, caller),
            "alethe_prompt_terminal" => self.prompt(arguments, caller),
            READ_TOOL => self.read(arguments, caller),
            WAIT_TOOL => self.wait(arguments, caller),
            REPORT_TOOL => self.report(arguments, caller),
            "alethe_suspend_terminals" => self.suspend(arguments, caller),
            "alethe_resume_terminal" => self.resume(arguments, caller),
            other => Err(format!("unknown tool {other}")),
        }
    }

    /// A call that came from a linked computer. It cannot be passed on to a third one, and it cannot
    /// ask which computers are linked here or report as if it were an agent of this one.
    pub fn call_from_linked_computer(
        &self,
        link: &str,
        name: &str,
        arguments: &Arguments,
    ) -> Result<Value, String> {
        if [COMPUTERS_TOOL, REPORT_TOOL].contains(&name) || !is_workspace_tool(name) {
            return Err(format!("unknown tool {name}"));
        }
        if arguments.contains_key("computer") {
            return Err("a linked computer cannot pass a call on to another one".to_string());
        }
        self.call(name, arguments, &Caller::linked_computer(link))
    }

    fn list(&self, arguments: &Arguments, caller: &Caller) -> Result<Value, String> {
        let workspace = self.look(Detail::Processes)?;
        let shown: Vec<&ControlledProject> = match text(arguments, "project") {
            Some(reference) => vec![self.project(&workspace, &reference)?],
            None => workspace.projects.iter().collect(),
        };
        let projects: Vec<Value> = shown
            .into_iter()
            .map(|project| project.to_json(&caller.id))
            .collect();
        Ok(json!({ "projects": projects }))
    }

    fn open_terminal(&self, arguments: &Arguments, caller: &Caller) -> Result<Value, String> {
        let workspace = self.look(Detail::Activity)?;
        let project = self.project(&workspace, &required_text(arguments, "project")?)?;
        let agent = text(arguments, "agent")
            .or_else(|| {
                workspace
                    .terminal_of(caller)
                    .map(|terminal| terminal.agent.clone())
            })
            .or_else(|| caller.agent.clone())
            .unwrap_or_else(|| DEFAULT_AGENT.to_string());
        if !workspace.agents.contains(&agent) {
            return Err(format!(
                "unknown agent {agent}: use one of {}",
                workspace.agents.join(", ")
            ));
        }
        let model = text(arguments, "model");
        if model.as_deref().is_some_and(|model| {
            !AGENTS_WITH_MODEL.contains(&agent.as_str()) || !is_model_name(model)
        }) {
            return Err("model must be one word, and only claude and codex take it".to_string());
        }
        let grid = match text(arguments, "grid") {
            Some(reference) => Some(project.required_grid(&reference)?.id.clone()),
            None => None,
        };
        let message = text(arguments, "message");
        let has_message = message.is_some();
        let terminal = self.host.open_terminal(&OpenTerminal {
            project_id: project.id.clone(),
            agent,
            message: message.map(|message| self.signed(&workspace, &message, caller)),
            title: text(arguments, "title"),
            model,
            grid_id: grid,
        })?;
        if has_message {
            self.follow(&workspace, &terminal, None, caller, false);
        }
        Ok(json!({
            "terminalId": terminal,
            "projectId": project.id,
            "next": if has_message {
                NEXT_STEP
            } else {
                "send it a message with alethe_prompt_terminal"
            }
        }))
    }

    fn resume(&self, arguments: &Arguments, caller: &Caller) -> Result<Value, String> {
        let id = required_text(arguments, "terminalId")?;
        if self.terminal(&id, Detail::Activity)?.is_running() {
            return Err("it is already running".to_string());
        }
        self.host.resume(&id)?;
        Ok(self.terminal(&id, Detail::Processes)?.to_json(&caller.id))
    }

    fn terminal(&self, id: &str, detail: Detail) -> Result<ControlledTerminal, String> {
        self.look(detail)?.terminal(id)
    }

    /// By id, then folder, then name.
    fn project<'a>(
        &self,
        workspace: &'a Workspace,
        reference: &str,
    ) -> Result<&'a ControlledProject, String> {
        let projects = &workspace.projects;
        if let Some(exact) = projects.iter().find(|project| project.id == reference) {
            return Ok(exact);
        }
        let folder = folders::normalized(&expand_home(reference, self.host.home().as_deref()));
        if let Some(located) = projects
            .iter()
            .find(|project| folders::same_path(&project.folder, &folder))
        {
            return Ok(located);
        }
        let named: Vec<&ControlledProject> = projects
            .iter()
            .filter(|project| same_name(&project.name, reference))
            .collect();
        match named.as_slice() {
            [only] => Ok(only),
            [] => Err(format!(
                "unknown project {reference}: call alethe_terminals, or alethe_open_project with its folder"
            )),
            several => Err(format!(
                "{} projects are called {reference}: pass the projectId",
                several.len()
            )),
        }
    }
}

fn same_name(one: &str, other: &str) -> bool {
    one.trim().to_lowercase() == other.trim().to_lowercase()
}

fn text(arguments: &Arguments, key: &str) -> Option<String> {
    arguments
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(ToOwned::to_owned)
}

fn texts(arguments: &Arguments, key: &str) -> Option<Vec<String>> {
    let listed = arguments.get(key)?.as_array()?;
    let texts = listed.iter().filter_map(Value::as_str);
    Some(texts.map(ToOwned::to_owned).collect())
}

fn required_text(arguments: &Arguments, key: &str) -> Result<String, String> {
    text(arguments, key).ok_or_else(|| format!("missing {key}"))
}

/// The model goes on the agent's command line, which on Windows can pass through `cmd.exe`. Only
/// what model names are made of gets there.
fn is_model_name(model: &str) -> bool {
    model.starts_with(|first: char| first.is_ascii_alphanumeric())
        && model
            .chars()
            .all(|letter| letter.is_ascii_alphanumeric() || "-_.:/@[]".contains(letter))
}

/// A number however the model wrote it: `3`, `3.0` or a negative one.
fn whole_number(arguments: &Arguments, key: &str) -> Option<i64> {
    let value = arguments.get(key)?;
    value
        .as_i64()
        .or_else(|| value.as_f64().map(|number| number as i64))
}

fn is_set(arguments: &Arguments, key: &str) -> bool {
    arguments.get(key).and_then(Value::as_bool).unwrap_or(false)
}
