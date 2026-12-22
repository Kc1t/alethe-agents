//! Running a tool on a linked computer instead of this one.

use std::thread;

use serde_json::{json, Map, Value};

use super::conversation::asked_wait;
use super::*;

const THIS_COMPUTER: &str = "this";
const SENDING_TOOLS: [&str; 2] = ["alethe_open_terminal", "alethe_prompt_terminal"];
/// The other side never holds a waiting read longer than this; this side asks again.
const REMOTE_WAIT: Duration = Duration::from_secs(15);

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ComputerStatus {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub online: bool,
    /// None when it did not answer.
    pub allows_control: Option<bool>,
    /// Why it refuses this computer, when it was reached.
    pub problem: Option<String>,
}

impl ComputerStatus {
    fn to_json(&self) -> Value {
        let mut object = Map::new();
        object.insert("computer".into(), json!(self.id));
        object.insert("name".into(), json!(self.name));
        object.insert("platform".into(), json!(self.platform));
        object.insert("online".into(), json!(self.online));
        if let Some(allows) = self.allows_control {
            object.insert("allowsControl".into(), json!(allows));
        }
        if let Some(problem) = &self.problem {
            object.insert("problem".into(), json!(problem));
        }
        Value::Object(object)
    }
}

impl WorkspaceControl {
    pub(super) fn is_this_computer(&self, reference: &str) -> bool {
        same_name(reference, THIS_COMPUTER)
            || self
                .computers
                .as_ref()
                .is_some_and(|computers| same_name(reference, &computers.this_computer().0))
    }

    pub(super) fn list_computers(&self) -> Value {
        let mut here = Map::new();
        here.insert("computer".into(), json!(THIS_COMPUTER));
        let mut listed = Vec::new();
        if let Some(computers) = &self.computers {
            let (name, platform) = computers.this_computer();
            here.insert("name".into(), json!(name));
            here.insert("platform".into(), json!(platform));
            listed.extend(computers.statuses().iter().map(ComputerStatus::to_json));
        }
        listed.insert(0, Value::Object(here));
        json!({ "computers": listed })
    }

    pub(super) fn forward(
        &self,
        tool: &str,
        arguments: &Arguments,
        computer: &str,
        caller: &Caller,
    ) -> Result<Value, String> {
        if [WAIT_TOOL, REPORT_TOOL].contains(&tool) {
            return Err(format!(
                "{tool} takes no computer: it already covers the linked ones"
            ));
        }
        let reply = self.relay(tool, arguments, computer)?;
        if tool == READ_TOOL && self.is_cancelled(caller) {
            return Err(CANCELLED.to_string());
        }
        self.track(tool, arguments, &reply, computer, caller);
        Ok(reply)
    }

    /// Follows an agent the caller put to work there, and stops once it read how that ended.
    fn track(
        &self,
        tool: &str,
        arguments: &Arguments,
        reply: &Value,
        computer: &str,
        caller: &Caller,
    ) {
        let is_sending = SENDING_TOOLS.contains(&tool) && text(arguments, "message").is_some();
        let has_ended = tool == READ_TOOL && !is_still_working(reply);
        if !is_sending && !has_ended {
            return;
        }
        // Without the window there is no telling which terminal called. Its own id is the next best.
        let planner = self
            .look(Detail::Activity)
            .map_or_else(|_| caller.id.clone(), |here| here.planner_id(caller));
        let mut followed = self.followed();
        if is_sending {
            if let Some(terminal) = reply["terminalId"].as_str() {
                followed.follow(&planner, terminal, Some(computer), true);
            }
            return;
        }
        let Some(terminal) = text(arguments, "terminalId") else {
            return;
        };
        followed.take_news(&planner, Some(std::slice::from_ref(&terminal)));
        if is_set(arguments, "wait") && is_over(&reply["terminal"]) {
            followed.remove(&planner, &terminal);
        }
    }

    fn relay(&self, tool: &str, arguments: &Arguments, computer: &str) -> Result<Value, String> {
        let computers = self
            .computers
            .as_ref()
            .ok_or_else(|| "no computer is linked to this one".to_string())?;
        let mut arguments = arguments.clone();
        // `shift_remove` keeps the other arguments in the order they came.
        arguments.shift_remove("computer");
        if tool != READ_TOOL || !is_set(&arguments, "wait") {
            return computers.call(computer, tool, &arguments).map(labelled);
        }
        let deadline = Instant::now() + asked_wait(&arguments);
        loop {
            let asked_at = Instant::now();
            let left = deadline.saturating_duration_since(asked_at);
            let wait = left.min(REMOTE_WAIT).as_millis() as u64;
            arguments.insert("timeoutMs".into(), json!(wait));
            let answer = computers.call(computer, tool, &arguments)?;
            if !is_still_working(&answer.1) || Instant::now() >= deadline {
                return Ok(labelled(answer));
            }
            // An answer that came at once must not turn this into a busy loop.
            thread::sleep(self.pace.poll.saturating_sub(asked_at.elapsed()));
        }
    }
}

/// Whether a terminal that is not working has nothing left to do or to be asked.
fn is_over(terminal: &Value) -> bool {
    let is_set = |key: &str| terminal[key].as_bool().unwrap_or(false);
    let count = |key: &str| terminal[key].as_u64();
    terminal["activity"] != Activity::NeedsInput.as_str()
        && !is_set("firstMessagePending")
        && !is_set("backgroundCommand")
        && count("liveWorkers").unwrap_or(0) == 0
        && count("quietSeconds").is_none_or(|quiet| quiet >= QUIET_SECONDS)
}

fn is_still_working(reply: &Value) -> bool {
    reply["terminal"]["activity"]
        .as_str()
        .is_some_and(Activity::is_busy_name)
}

fn labelled((name, mut reply): (String, Value)) -> Value {
    if let Some(object) = reply.as_object_mut() {
        object.insert("computer".into(), json!(name));
    }
    reply
}
