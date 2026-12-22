//! Sending a message to another terminal and reading what it answered.

use std::thread;

use serde_json::{json, Map, Value};

use super::outcome::{one_line, signed};
use super::*;

const DEFAULT_MESSAGES: i64 = 4;
const MAXIMUM_MESSAGES: i64 = 40;
const NO_CONVERSATION: &str = "it has no conversation yet and may be asking the person something";
/// Under the 45 seconds after which Claude Code drops an MCP call, with room for the answer itself.
pub(super) const LONGEST_WAIT: Duration = Duration::from_secs(40);

impl WorkspaceControl {
    pub(super) fn prompt(&self, arguments: &Arguments, caller: &Caller) -> Result<Value, String> {
        let message = required_text(arguments, "message")?;
        let id = required_text(arguments, "terminalId")?;
        let workspace = self.look(Detail::Activity)?;
        let target = workspace.terminal(&id)?;
        if let Some(refusal) = prompt_refusal(&target, &caller.id) {
            return Err(refusal.to_string());
        }
        if target.is_running() && self.host.messages(&id, 1).is_empty() {
            return Err(format!(
                "{NO_CONVERSATION}: open a new terminal with your message instead"
            ));
        }
        self.host
            .send(&id, &self.signed(&workspace, &message, caller))?;
        self.followed().drop_report(&id, target.report.as_ref());
        let started = self.has_started(&id);
        self.follow(&workspace, &id, None, caller, started);
        Ok(json!({
            "terminalId": id,
            "resumed": !target.is_running(),
            "started": started,
            "next": if started {
                NEXT_STEP
            } else {
                "the agent has not started on it: read the terminal to see its screen before sending anything again"
            }
        }))
    }

    pub(super) fn read(&self, arguments: &Arguments, caller: &Caller) -> Result<Value, String> {
        let id = required_text(arguments, "terminalId")?;
        let workspace = self.look(Detail::Activity)?;
        let target = workspace.terminal(&id)?;
        let waited = is_set(arguments, "wait");
        if waited {
            if target.is_caller(&caller.id) {
                return Err("you cannot wait for your own terminal".to_string());
            }
            self.wait_until_settled(&id, asked_wait(arguments), caller);
            if self.is_cancelled(caller) {
                return Err(CANCELLED.to_string());
            }
        }
        let limit = whole_number(arguments, "messages")
            .unwrap_or(DEFAULT_MESSAGES)
            .clamp(1, MAXIMUM_MESSAGES) as usize;
        let messages = self.host.messages(&id, limit);
        let current = self.terminal(&id, Detail::Processes)?;
        self.settle_follow(&workspace.planner_id(caller), &current, waited);
        let mut reply = Map::new();
        reply.insert("terminal".into(), current.to_json(&caller.id));
        if !messages.is_empty() {
            let messages: Vec<Value> = messages.iter().map(Message::to_json).collect();
            reply.insert("messages".into(), json!(messages));
        }
        let has_conversation = reply.contains_key("messages");
        if !has_conversation || current.needs_answer() {
            if let Some(screen) = self.host.screen(&id) {
                reply.insert("screen".into(), json!(screen));
            }
        }
        reply.insert("note".into(), json!(note(&current, has_conversation)));
        Ok(Value::Object(reply))
    }

    /// The message with a line that says which agent sent it.
    pub(super) fn signed(&self, workspace: &Workspace, message: &str, caller: &Caller) -> String {
        let named = |project: &str| format!("the agent in \"{}\"", one_line(project));
        let sender = if caller.is_linked_computer() {
            "an agent on a linked computer".to_string()
        } else if let Some((project, _)) = workspace.placed(&workspace.planner_id(caller)) {
            named(&project.name)
        } else {
            let chat = self.host.chat(&caller.id).ok().flatten();
            chat.and_then(|chat| chat.project)
                .map_or_else(|| "an agent in a chat".to_string(), |name| named(&name))
        };
        signed(message, &sender)
    }

    /// From now on Alethe tells the caller how the agent in that terminal does. A linked computer
    /// follows it on its own side.
    pub(super) fn follow(
        &self,
        workspace: &Workspace,
        terminal: &str,
        computer: Option<&str>,
        caller: &Caller,
        has_worked: bool,
    ) {
        if !caller.is_linked_computer() {
            let planner = workspace.planner_id(caller);
            self.followed()
                .follow(&planner, terminal, computer, has_worked);
        }
    }

    fn has_started(&self, id: &str) -> bool {
        let deadline = Instant::now() + self.pace.start;
        while Instant::now() < deadline {
            let Ok(current) = self.terminal(id, Detail::Activity) else {
                return false;
            };
            if current.activity == Some(Activity::Working) || current.needs_answer() {
                return true;
            }
            thread::sleep(self.pace.poll);
        }
        false
    }

    fn wait_until_settled(&self, id: &str, limit: Duration, caller: &Caller) {
        let deadline = Instant::now() + limit;
        let mut calm_since: Option<Instant> = None;
        while Instant::now() < deadline && !self.is_cancelled(caller) {
            let Ok(current) = self.terminal(id, Detail::Activity) else {
                return;
            };
            if !current.is_running() || current.needs_answer() {
                return;
            }
            if current.is_busy() {
                calm_since = None;
            } else if calm_since.get_or_insert_with(Instant::now).elapsed() >= self.pace.settle
                && !current.is_printing()
            {
                return;
            }
            thread::sleep(self.pace.poll);
        }
    }
}

pub(super) fn asked_wait(arguments: &Arguments) -> Duration {
    whole_number(arguments, "timeoutMs")
        .map(|asked| Duration::from_millis(asked.max(0) as u64))
        .unwrap_or(LONGEST_WAIT)
        .min(LONGEST_WAIT)
}

pub(super) fn prompt_refusal(terminal: &ControlledTerminal, caller: &str) -> Option<&'static str> {
    if terminal.is_caller(caller) {
        Some("that is your own terminal")
    } else if terminal.is_shell {
        Some("that is a shell, not an agent: run commands in your own terminal")
    } else if terminal.needs_answer() {
        Some("that agent is waiting for the person's answer: tell them, only they can give it")
    } else if terminal.is_busy() {
        Some("that agent is working: call alethe_read_terminal with wait true, then send it")
    } else if terminal.is_in_use {
        Some("the person is using that terminal right now")
    } else if terminal.is_being_typed {
        Some("the person left unsent text in that terminal")
    } else {
        None
    }
}

fn note(terminal: &ControlledTerminal, has_conversation: bool) -> String {
    if terminal.needs_answer() {
        "it is waiting for the person's answer: tell them".to_string()
    } else if terminal.is_busy() {
        "still working: call alethe_read_terminal with wait true again".to_string()
    } else if !has_conversation {
        format!("{NO_CONVERSATION}: read its screen and tell them")
    } else if terminal.is_running() {
        "its turn is over".to_string()
    } else {
        "it is not running".to_string()
    }
}
