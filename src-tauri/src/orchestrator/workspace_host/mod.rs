//! The app side of the workspace tools: the frontend's store holds the projects and starts the
//! terminals, and this adds what only Rust sees (processes, transcripts, workers).

mod bridge;
mod processes;
#[cfg(test)]
mod tests;

use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::Arc;

use serde::de::DeserializeOwned;
use serde_json::{Map, Value};
use tauri::{AppHandle, Manager};

use super::{prepare, OrchestratorState};
use crate::agents::handoff;
use crate::orchestrator_core::workspace::{
    Activity, ControlledChat, ControlledTerminal, Detail, Message, OpenTerminal, TerminalState,
    Workspace, WorkspaceControl, WorkspaceHost,
};
use crate::pty::{running_ptys, typed_ptys, PtySessions};
use crate::remote::computers::AppLinks;
use crate::system::wsl::wsl_target;

pub use bridge::*;

/// The agents whose transcripts Alethe can read.
const READABLE_AGENTS: [&str; 2] = ["claude", "codex"];
const CONVERSATION_ROLES: [&str; 3] = ["user", "assistant", "question"];

struct AppWorkspaceHost {
    app: AppHandle,
}

pub(super) fn control(app: &AppHandle) -> WorkspaceControl {
    WorkspaceControl::new(
        Arc::new(AppWorkspaceHost { app: app.clone() }),
        Some(Arc::new(AppLinks::new(app.clone()))),
    )
}

/// Runs a tool for a linked computer. The setting that lists these tools to agents here does not
/// matter: the person allowed linked computers with one of its own.
pub(crate) fn call_from_linked_computer(
    app: &AppHandle,
    link: &str,
    tool: &str,
    arguments: &Map<String, Value>,
) -> Result<Value, String> {
    let state = app.state::<OrchestratorState>();
    prepare(app, &state);
    state
        .core
        .workspace_control()
        .ok_or_else(|| "Alethe has no workspace open".to_string())?
        .call_from_linked_computer(link, tool, arguments)
}

/// The frontend answers with ids and snapshots of its own making, so a shape this does not know is a
/// bug to report, not something to guess around.
fn parsed<T: DeserializeOwned>(answer: Value) -> Result<T, String> {
    serde_json::from_value(answer)
        .map_err(|error| format!("Alethe's window gave an unexpected answer: {error}"))
}

/// The process decides whether a terminal is running, whatever the window still believes: one can end
/// while no pane shows it, and one can outlive a reload of the window.
fn correct_states(workspace: &mut Workspace, alive: &HashSet<String>) {
    for terminal in workspace.terminals_mut() {
        let is_alive = terminal
            .planner_id
            .as_ref()
            .is_some_and(|pty| alive.contains(pty));
        match (terminal.state, is_alive) {
            // One still being launched has no process yet.
            (TerminalState::Running, false) if terminal.activity != Some(Activity::Starting) => {
                terminal.state = TerminalState::Exited;
                terminal.activity = None;
            }
            (TerminalState::Stopped, true) => {
                terminal.state = TerminalState::Running;
                terminal.activity = Some(Activity::Idle);
            }
            _ => {}
        }
    }
}

/// Its own process is then just `wsl.exe`, which says nothing about the agent.
fn is_in_wsl(terminal: &ControlledTerminal) -> bool {
    cfg!(windows) && terminal.cwd.as_deref().and_then(wsl_target).is_some()
}

fn has_saved_conversation(terminal: &ControlledTerminal) -> bool {
    match (&terminal.cwd, &terminal.session_id) {
        (Some(cwd), Some(session)) => handoff::session_is_saved(&terminal.agent, cwd, session),
        _ => false,
    }
}

impl AppWorkspaceHost {
    fn ask<T: DeserializeOwned>(&self, request: &Request) -> Result<T, String> {
        parsed(ask_window(&self.app, request)?)
    }

    fn terminal(&self, id: &str) -> Option<ControlledTerminal> {
        let workspace = self.workspace(Detail::Activity).ok()?;
        let found = workspace.terminals().find(|terminal| terminal.id == id);
        found.cloned()
    }

    /// A stopped agent starts over when its conversation is gone. The caller would take that fresh
    /// one for the conversation it asked for, so it is told instead.
    fn require_its_conversation(&self, id: &str) -> Result<(), String> {
        let is_lost = self.terminal(id).is_some_and(|terminal| {
            terminal.state != TerminalState::Running
                && READABLE_AGENTS.contains(&terminal.agent.as_str())
                && terminal.session_id.is_some()
                && !has_saved_conversation(&terminal)
        });
        if is_lost {
            return Err(
                "its conversation is no longer on this computer: open a new terminal instead"
                    .to_string(),
            );
        }
        Ok(())
    }
}

impl WorkspaceHost for AppWorkspaceHost {
    fn home(&self) -> Option<PathBuf> {
        dirs_next::home_dir()
    }

    fn workspace(&self, detail: Detail) -> Result<Workspace, String> {
        let mut workspace: Workspace = self.ask(&Request::Workspace)?;
        let sessions = self.app.state::<PtySessions>();
        correct_states(&mut workspace, &running_ptys(&sessions));
        let typed = typed_ptys(&sessions);
        let core = self.app.state::<OrchestratorState>().core().clone();
        for terminal in workspace.terminals_mut() {
            if let Some(pty) = &terminal.planner_id {
                terminal.live_workers = core.live_workers(pty);
                terminal.is_being_typed = typed.contains(pty);
            }
        }
        if detail == Detail::Processes {
            let running: Vec<String> = workspace
                .terminals()
                .filter(|terminal| terminal.state == TerminalState::Running)
                .filter_map(|terminal| terminal.planner_id.clone())
                .collect();
            let trees = processes::read_trees(&running);
            for terminal in workspace.terminals_mut() {
                terminal.hides_its_processes = is_in_wsl(terminal);
                let facts = terminal.planner_id.as_ref().and_then(|pty| trees.get(pty));
                if let Some(facts) = facts.filter(|_| !terminal.hides_its_processes) {
                    terminal.memory_mb = Some(facts.memory_mb);
                    terminal.runs_background_command = facts.runs_background_command;
                }
            }
        }
        Ok(workspace)
    }

    fn open_project(&self, folder: &str, name: Option<&str>) -> Result<String, String> {
        self.ask(&Request::OpenProject {
            folder: folder.to_string(),
            name: name.map(ToOwned::to_owned),
        })
    }

    fn open_grid(&self, project: &str, name: &str) -> Result<String, String> {
        self.ask(&Request::OpenGrid {
            project_id: project.to_string(),
            name: name.to_string(),
        })
    }

    fn describe(&self, project: &str, grid: Option<&str>, text: &str) -> Result<(), String> {
        self.ask::<Value>(&Request::Describe {
            project_id: project.to_string(),
            grid_id: grid.map(ToOwned::to_owned),
            text: text.to_string(),
        })
        .map(|_| ())
    }

    fn open_terminal(&self, request: &OpenTerminal) -> Result<String, String> {
        let request = request.clone();
        self.ask(&Request::OpenTerminal {
            project_id: request.project_id,
            agent: request.agent,
            message: request.message,
            title: request.title,
            model: request.model,
            grid_id: request.grid_id,
        })
    }

    fn send(&self, terminal: &str, message: &str) -> Result<(), String> {
        self.require_its_conversation(terminal)?;
        self.ask::<Value>(&Request::Send {
            terminal_id: terminal.to_string(),
            message: message.to_string(),
        })
        .map(|_| ())
    }

    fn resume(&self, terminal: &str) -> Result<(), String> {
        self.require_its_conversation(terminal)?;
        self.ask::<Value>(&Request::Resume {
            terminal_id: terminal.to_string(),
        })
        .map(|_| ())
    }

    /// Only where the conversation is known to be on disk: Claude and Codex.
    fn can_resume(&self, terminal: &str) -> bool {
        self.terminal(terminal)
            .is_some_and(|terminal| has_saved_conversation(&terminal))
    }

    fn suspend(&self, terminals: &[String]) -> Result<Vec<String>, String> {
        self.ask(&Request::Suspend {
            terminal_ids: terminals.to_vec(),
        })
    }

    fn messages(&self, terminal: &str, limit: usize) -> Vec<Message> {
        let Some(terminal) = self.terminal(terminal) else {
            return Vec::new();
        };
        let (Some(cwd), Some(session)) = (&terminal.cwd, &terminal.session_id) else {
            return Vec::new();
        };
        let mut messages: Vec<Message> = handoff::session_events(&terminal.agent, cwd, session)
            .into_iter()
            .filter(|(role, _)| CONVERSATION_ROLES.contains(role))
            .map(|(role, text)| Message {
                role: role.to_string(),
                text,
            })
            .collect();
        messages.split_off(messages.len().saturating_sub(limit))
    }

    fn screen(&self, terminal: &str) -> Option<String> {
        self.ask::<Option<String>>(&Request::Screen {
            terminal_id: terminal.to_string(),
        })
        .ok()
        .flatten()
        .filter(|screen| !screen.trim().is_empty())
    }

    fn chat(&self, planner: &str) -> Result<Option<ControlledChat>, String> {
        self.ask(&Request::Chat {
            planner_id: planner.to_string(),
        })
    }

    fn wake(&self, planner: &str, notice: &str) -> bool {
        self.ask(&Request::Wake {
            planner_id: planner.to_string(),
            notice: notice.to_string(),
        })
        .unwrap_or(false)
    }
}
