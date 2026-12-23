//! A fake workspace the tools run against.

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use serde_json::json;

use super::*;

mod computers;
mod conversation;
mod folders;
mod following;
mod interruptions;
mod places;
mod suspension;
mod tools;

type Log = Mutex<Vec<String>>;

pub(super) struct FakeHost {
    pub home: PathBuf,
    pub workspace: Mutex<Workspace>,
    pub calls: Log,
    pub resumable: bool,
    pub messages: Mutex<Vec<Message>>,
    /// What each terminal is doing at the next looks, one per look.
    pub upcoming: Mutex<Vec<Activity>>,
    pub opened: Mutex<Option<OpenTerminal>>,
    /// Terminals whose process refuses to end.
    pub stuck: Vec<String>,
    pub chats: Mutex<HashMap<String, ControlledChat>>,
    /// What was typed for planners, each after the planner's id.
    pub notices: Log,
    pub takes_notices: AtomicBool,
    /// Whether the window answers.
    pub answers: AtomicBool,
}

pub(super) fn parsed(value: serde_json::Value) -> Workspace {
    serde_json::from_value(value).expect("a workspace the app could send")
}

/// One project with the caller, an idle agent, a suspended one and a shell.
pub(super) fn shop() -> Workspace {
    parsed(json!({
        "agents": ["claude", "codex", "shell"],
        "projects": [{
            "id": "p1",
            "name": "Shop",
            "folder": "/work/shop",
            "grids": [{ "id": "g1", "name": "Checkout" }],
            "terminals": [
                {
                    "id": "me", "plannerId": "pty-me", "title": "Lead", "agent": "codex",
                    "state": "running", "activity": "working", "quietSeconds": 0, "ageSeconds": 900
                },
                {
                    "id": "idle", "title": "API", "agent": "claude", "state": "running",
                    "activity": "idle", "quietSeconds": 1800, "ageSeconds": 5000, "memoryMb": 400,
                    "gridId": "g1"
                },
                {
                    "id": "asleep", "title": "Docs", "agent": "claude", "state": "suspended",
                    "sessionId": "session-9", "cwd": "/work/shop/docs"
                },
                {
                    "id": "sh", "title": "Shell", "agent": "shell", "state": "running",
                    "isShell": true, "quietSeconds": 9000, "ageSeconds": 9000
                }
            ]
        }]
    }))
}

impl FakeHost {
    pub fn new(workspace: Workspace) -> Self {
        Self {
            home: std::env::temp_dir(),
            workspace: Mutex::new(workspace),
            calls: Log::default(),
            resumable: true,
            messages: Mutex::new(vec![Message {
                role: "assistant".into(),
                text: "ready".into(),
            }]),
            upcoming: Mutex::default(),
            opened: Mutex::default(),
            stuck: Vec::new(),
            chats: Mutex::default(),
            notices: Log::default(),
            takes_notices: AtomicBool::new(true),
            answers: AtomicBool::new(true),
        }
    }

    pub fn calls(&self) -> Vec<String> {
        self.calls.lock().expect("log").clone()
    }

    pub fn change(&self, id: &str, change: impl FnOnce(&mut ControlledTerminal)) {
        let mut workspace = self.workspace.lock().expect("workspace");
        let terminal = workspace
            .terminals_mut()
            .find(|terminal| terminal.id == id)
            .expect("terminal");
        change(terminal);
    }

    fn log(&self, entry: String) {
        self.calls.lock().expect("log").push(entry);
    }
}

impl WorkspaceHost for FakeHost {
    fn home(&self) -> Option<PathBuf> {
        Some(self.home.clone())
    }

    fn workspace(&self, detail: Detail) -> Result<Workspace, String> {
        if !self.answers.load(Ordering::SeqCst) {
            return Err("the window is loading".into());
        }
        let mut upcoming = self.upcoming.lock().expect("upcoming");
        if !upcoming.is_empty() {
            let next = upcoming.remove(0);
            self.change("idle", |terminal| terminal.activity = Some(next));
        }
        let mut workspace = self.workspace.lock().expect("workspace").clone();
        if detail == Detail::Activity {
            for terminal in workspace.terminals_mut() {
                terminal.runs_background_command = false;
            }
        }
        Ok(workspace)
    }

    fn open_project(&self, folder: &str, name: Option<&str>) -> Result<String, String> {
        self.log(format!("project {folder} {}", name.unwrap_or("-")));
        let mut workspace = self.workspace.lock().expect("workspace");
        if let Some(known) = workspace
            .projects
            .iter()
            .find(|project| project.folder == folder)
        {
            return Ok(known.id.clone());
        }
        let added = parsed(json!({
            "agents": [],
            "projects": [{ "id": "new", "name": name.unwrap_or("new"), "folder": folder }]
        }));
        workspace.projects.extend(added.projects);
        Ok("new".into())
    }

    fn open_grid(&self, project: &str, name: &str) -> Result<String, String> {
        self.log(format!("grid {project} {name}"));
        Ok("g2".into())
    }

    fn describe(&self, project: &str, grid: Option<&str>, text: &str) -> Result<(), String> {
        self.log(format!("describe {project} {} {text}", grid.unwrap_or("-")));
        let mut workspace = self.workspace.lock().expect("workspace");
        let project = workspace
            .projects
            .iter_mut()
            .find(|entry| entry.id == project)
            .expect("project");
        let (description, described_at) = match grid {
            Some(grid) => match project.grids.iter_mut().find(|entry| entry.id == grid) {
                Some(grid) => (&mut grid.description, &mut grid.described_at),
                None => return Ok(()),
            },
            None => (&mut project.description, &mut project.described_at),
        };
        *description = Some(text.to_string()).filter(|text| !text.is_empty());
        *described_at = description
            .as_ref()
            .map(|_| "2026-01-02T03:04:05Z".to_string());
        Ok(())
    }

    fn open_terminal(&self, request: &OpenTerminal) -> Result<String, String> {
        *self.opened.lock().expect("opened") = Some(request.clone());
        Ok("t-new".into())
    }

    fn send(&self, terminal: &str, message: &str) -> Result<(), String> {
        self.log(format!("send {terminal} {message}"));
        Ok(())
    }

    fn resume(&self, terminal: &str) -> Result<(), String> {
        self.log(format!("resume {terminal}"));
        self.change(terminal, |terminal| {
            terminal.state = TerminalState::Running;
            terminal.activity = Some(Activity::Starting);
        });
        Ok(())
    }

    fn can_resume(&self, _terminal: &str) -> bool {
        self.resumable
    }

    fn suspend(&self, terminals: &[String]) -> Result<Vec<String>, String> {
        self.log(format!("suspend {}", terminals.join(",")));
        Ok(terminals
            .iter()
            .filter(|id| !self.stuck.contains(id))
            .cloned()
            .collect())
    }

    fn messages(&self, _terminal: &str, limit: usize) -> Vec<Message> {
        let messages = self.messages.lock().expect("messages");
        messages[messages.len().saturating_sub(limit)..].to_vec()
    }

    fn screen(&self, _terminal: &str) -> Option<String> {
        Some("the screen".into())
    }

    fn chat(&self, planner: &str) -> Result<Option<ControlledChat>, String> {
        Ok(self.chats.lock().expect("chats").get(planner).cloned())
    }

    fn wake(&self, planner: &str, notice: &str) -> bool {
        if !self.takes_notices.load(Ordering::SeqCst) {
            return false;
        }
        let mut notices = self.notices.lock().expect("notices");
        notices.push(format!("{planner}: {notice}"));
        drop(notices);
        if self.chats.lock().expect("chats").get(planner).is_none() {
            self.change(planner, |terminal| {
                terminal.activity = Some(Activity::Working)
            });
        }
        true
    }
}

pub(super) fn control(host: &Arc<FakeHost>) -> WorkspaceControl {
    let mut control = WorkspaceControl::new(Arc::clone(host) as Arc<dyn WorkspaceHost>, None);
    control.pace = Pace {
        poll: Duration::from_millis(1),
        settle: Duration::from_millis(5),
        start: Duration::from_millis(40),
        follow: Duration::from_millis(5),
        retry: Duration::from_millis(1),
        outage: Duration::from_secs(600),
    };
    control
}

pub(super) fn call(
    control: &WorkspaceControl,
    name: &str,
    arguments: serde_json::Value,
) -> Result<Value, String> {
    call_by(control, "pty-me", name, arguments)
}

pub(super) fn call_by(
    control: &WorkspaceControl,
    caller: &str,
    name: &str,
    arguments: serde_json::Value,
) -> Result<Value, String> {
    let caller = Caller {
        id: caller.into(),
        agent: None,
        request: None,
    };
    let arguments = arguments.as_object().cloned().unwrap_or_default();
    control.call(name, &arguments, &caller)
}
