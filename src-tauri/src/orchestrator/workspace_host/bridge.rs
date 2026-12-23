//! Asks the main window for something and waits for its answer. Projects, grids and terminals live in
//! the frontend's store, and only it can change them without its next save undoing the change.

use std::collections::HashMap;
use std::sync::mpsc::{channel, RecvTimeoutError, Sender};
use std::sync::{Mutex, MutexGuard, OnceLock};
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter};

const REQUEST_EVENT: &str = "workspace-control://request";
const MAIN_WINDOW: &str = "main";
/// For what the store answers at once.
const QUICK: Duration = Duration::from_secs(10);
/// For what types into an agent or starts one, which can wait for its turn or for free memory first.
const STARTING: Duration = Duration::from_secs(25);

/// One request, as `src/lib/workspaceControl/` reads it.
#[derive(Clone, Debug, Serialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub(super) enum Request {
    Workspace,
    OpenProject {
        folder: String,
        name: Option<String>,
    },
    OpenGrid {
        project_id: String,
        name: String,
    },
    Describe {
        project_id: String,
        grid_id: Option<String>,
        text: String,
    },
    OpenTerminal {
        project_id: String,
        agent: String,
        message: Option<String>,
        title: Option<String>,
        model: Option<String>,
        grid_id: Option<String>,
    },
    Send {
        terminal_id: String,
        message: String,
    },
    Resume {
        terminal_id: String,
    },
    Suspend {
        terminal_ids: Vec<String>,
    },
    Screen {
        terminal_id: String,
    },
    Chat {
        planner_id: String,
    },
    Wake {
        planner_id: String,
        notice: String,
    },
}

impl Request {
    fn starts_a_process(&self) -> bool {
        matches!(
            self,
            Self::OpenTerminal { .. } | Self::Send { .. } | Self::Resume { .. }
        )
    }

    fn timeout(&self) -> Duration {
        // Typing into an agent takes a few looks at its screen.
        if self.starts_a_process() || matches!(self, Self::Wake { .. }) {
            STARTING
        } else {
            QUICK
        }
    }
}

#[derive(Clone, Serialize)]
struct Envelope<'a> {
    id: &'a str,
    request: &'a Request,
}

type Answer = Result<Value, String>;

/// Who is waiting for which request.
#[derive(Default)]
pub(super) struct Pending(Mutex<HashMap<String, Sender<Answer>>>);

impl Pending {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, Sender<Answer>>> {
        self.0
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Runs `send` with a fresh id and waits until `answer` is called with that id.
    pub(super) fn ask(
        &self,
        timeout: Duration,
        send: impl FnOnce(&str) -> Result<(), String>,
    ) -> Result<Answer, RecvTimeoutError> {
        let id = nanoid::nanoid!();
        let (sender, answer) = channel();
        self.lock().insert(id.clone(), sender);
        if let Err(error) = send(&id) {
            self.lock().remove(&id);
            return Ok(Err(error));
        }
        let answered = answer.recv_timeout(timeout);
        self.lock().remove(&id);
        answered
    }

    /// An answer nobody waits for any more is dropped.
    pub(super) fn answer(&self, id: &str, answer: Answer) {
        if let Some(waiting) = self.lock().remove(id) {
            let _ = waiting.send(answer);
        }
    }
}

fn pending() -> &'static Pending {
    static PENDING: OnceLock<Pending> = OnceLock::new();
    PENDING.get_or_init(Pending::default)
}

pub(super) fn ask_window(app: &AppHandle, request: &Request) -> Answer {
    let is_start = request.starts_a_process();
    pending()
        .ask(request.timeout(), |id| {
            app.emit_to(MAIN_WINDOW, REQUEST_EVENT, Envelope { id, request })
                .map_err(|error| error.to_string())
        })
        .unwrap_or_else(|_| {
            Err(if is_start {
                "it is taking long to start: call alethe_terminals to see whether it did before trying again"
            } else {
                "Alethe's window did not answer: it may still be loading"
            }
            .to_string())
        })
}

#[tauri::command]
pub fn workspace_control_reply(id: String, result: Option<Value>, error: Option<String>) {
    let answer = match error {
        Some(error) => Err(error),
        None => Ok(result.unwrap_or(Value::Null)),
    };
    pending().answer(&id, answer);
}
