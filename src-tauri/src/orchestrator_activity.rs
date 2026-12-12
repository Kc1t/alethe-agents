use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::{guard, now_ms, Observer};
#[path = "orchestrator_activity_retention.rs"]
mod retention;

const MAX_ITEMS: usize = 300;
const MAX_BYTES: usize = 256 * 1024;
const TEXT_CHARS: usize = 8_000;
const DETAIL_CHARS: usize = 2_000;
const RAW_TAIL_BYTES: usize = 16 * 1024;
const LINE_CHARS: usize = 300;
const HINT_CHARS: usize = 160;
const MAX_JOBS: usize = 32;
const FLUSH_EVERY: Duration = Duration::from_millis(150);
const PLAN_ID: &str = "plan";

const SHELLS: [&str; 7] = ["bash", "sh", "zsh", "dash", "pwsh", "powershell", "cmd"];
const SCRIPT_FLAGS: [&str; 6] = ["-c", "-lc", "-ic", "-command", "/c", "/k"];
const HINT_KEYS: [&str; 10] = [
    "description",
    "subject",
    "command",
    "file_path",
    "path",
    "pattern",
    "query",
    "url",
    "skill",
    "prompt",
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Message,
    Reasoning,
    Command,
    File,
    Tool,
    Plan,
    Status,
    Error,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum State {
    Running,
    Done,
    Failed,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
struct Item {
    id: String,
    seq: u64,
    at: u64,
    kind: Kind,
    text: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    detail: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    state: Option<State>,
    #[serde(skip_serializing_if = "Option::is_none")]
    exit_code: Option<i64>,
    #[serde(skip)]
    changed: bool,
}

impl Item {
    fn weight(&self) -> usize {
        self.text.len() + self.detail.as_ref().map_or(0, String::len)
    }

    fn trim(&mut self) {
        match self.kind {
            Kind::Message | Kind::Reasoning => keep_tail(&mut self.text, TEXT_CHARS),
            _ => keep_head(&mut self.text, TEXT_CHARS),
        }
        if let Some(detail) = self.detail.as_mut() {
            keep_tail(detail, DETAIL_CHARS);
        }
        if self.detail.as_deref().is_some_and(str::is_empty) {
            self.detail = None;
        }
    }
}

#[derive(Default)]
struct Activity {
    items: VecDeque<Item>,
    next_seq: u64,
    bytes: usize,
    dirty: bool,
    touched: u64,
}

impl Activity {
    fn items(&self) -> Vec<Item> {
        self.items.iter().cloned().collect()
    }

    fn take_changed(&mut self) -> Vec<Item> {
        self.dirty = false;
        self.items
            .iter_mut()
            .filter(|item| item.changed)
            .map(|item| {
                item.changed = false;
                item.clone()
            })
            .collect()
    }

    fn position(&self, id: &str) -> Option<usize> {
        self.items.iter().rposition(|item| item.id == id)
    }

    fn upsert(&mut self, id: &str, kind: Kind, now: u64, apply: impl FnOnce(&mut Item)) {
        let created = self.position(id).is_none();
        let index = match self.position(id) {
            Some(index) => index,
            None => {
                self.next_seq += 1;
                self.items.push_back(Item {
                    id: id.to_string(),
                    seq: self.next_seq,
                    at: now,
                    kind,
                    text: String::new(),
                    detail: None,
                    state: None,
                    exit_code: None,
                    changed: false,
                });
                self.items.len() - 1
            }
        };
        self.apply(index, now, created, |item| {
            item.kind = kind;
            apply(item);
        });
    }

    fn update(&mut self, id: &str, now: u64, apply: impl FnOnce(&mut Item)) {
        if let Some(index) = self.position(id) {
            self.apply(index, now, false, apply);
        }
    }

    fn push(&mut self, prefix: &str, kind: Kind, now: u64, apply: impl FnOnce(&mut Item)) {
        let id = format!("{prefix}-{}", self.next_seq + 1);
        self.upsert(&id, kind, now, apply);
    }

    fn apply(&mut self, index: usize, now: u64, created: bool, apply: impl FnOnce(&mut Item)) {
        let item = &mut self.items[index];
        let previous = item.clone();
        let before = item.weight();
        apply(item);
        item.trim();
        if !created && *item == previous {
            return;
        }
        item.at = now;
        item.changed = true;
        self.bytes = self.bytes - before + item.weight();
        self.dirty = true;
        self.evict(index);
    }

    fn evict(&mut self, mut touched: usize) {
        while self.items.len() > MAX_ITEMS || (self.bytes > MAX_BYTES && self.items.len() > 1) {
            let oldest_untouched = usize::from(touched == 0);
            if let Some(item) = self.items.remove(oldest_untouched) {
                self.bytes -= item.weight();
            }
            if oldest_untouched < touched {
                touched -= 1;
            }
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct JobActivity {
    job_id: String,
    items: Vec<Item>,
}

impl JobActivity {
    fn to_value(&self) -> Value {
        serde_json::to_value(self).unwrap_or(Value::Null)
    }
}

#[derive(Default)]
struct HubState {
    jobs: HashMap<String, Activity>,
    retired: HashMap<String, u64>,
    pending: Vec<String>,
    clock: u64,
    observer: Option<Observer>,
    flushing: bool,
}

#[derive(Default)]
pub struct Hub {
    state: Mutex<HubState>,
    wake: Condvar,
}

impl Hub {
    pub fn record(&self, job_id: &str, cwd: &str, claude: bool, message: &Value) {
        let now = now_ms();
        let mut locked = guard(&self.state);
        let state = &mut *locked;
        if !state.jobs.contains_key(job_id) {
            make_room(state);
            let next_seq = state.retired.remove(job_id).unwrap_or_default();
            let activity = Activity {
                next_seq,
                ..Activity::default()
            };
            state.jobs.insert(job_id.to_string(), activity);
        }
        let Some(activity) = state.jobs.get_mut(job_id) else {
            return;
        };
        state.clock += 1;
        activity.touched = state.clock;
        if claude {
            record_claude(activity, message, cwd, now);
        } else {
            record_codex(activity, message, cwd, now);
        }
        if activity.dirty && !state.pending.iter().any(|pending| pending == job_id) {
            state.pending.push(job_id.to_string());
            self.wake.notify_one();
        }
    }

    pub fn snapshot(&self, job_id: &str) -> Value {
        let items = guard(&self.state)
            .jobs
            .get(job_id)
            .map(Activity::items)
            .unwrap_or_default();
        JobActivity {
            job_id: job_id.to_string(),
            items,
        }
        .to_value()
    }

    pub fn set_observer(hub: &Arc<Self>, observer: Observer) {
        let first = {
            let mut state = guard(&hub.state);
            state.observer = Some(observer);
            !std::mem::replace(&mut state.flushing, true)
        };
        if !first {
            return;
        }
        let hub = Arc::clone(hub);
        thread::spawn(move || loop {
            hub.wait_for_changes();
            thread::sleep(FLUSH_EVERY);
            let (observer, updates) = hub.drain();
            if let Some(observer) = observer {
                for update in updates {
                    observer(update.to_value());
                }
            }
        });
    }

    fn wait_for_changes(&self) {
        let mut state = guard(&self.state);
        while state.pending.is_empty() {
            state = self
                .wake
                .wait(state)
                .unwrap_or_else(PoisonError::into_inner);
        }
    }

    fn drain(&self) -> (Option<Observer>, Vec<JobActivity>) {
        let mut locked = guard(&self.state);
        let state = &mut *locked;
        let updates = std::mem::take(&mut state.pending)
            .into_iter()
            .filter_map(|job_id| {
                let items = state.jobs.get_mut(&job_id)?.take_changed();
                (!items.is_empty()).then_some(JobActivity { job_id, items })
            })
            .collect();
        (state.observer.clone(), updates)
    }
}

fn make_room(state: &mut HubState) {
    while state.jobs.len() >= MAX_JOBS {
        let Some(stale) = state
            .jobs
            .iter()
            .min_by_key(|(_, activity)| activity.touched)
            .map(|(id, _)| id.clone())
        else {
            return;
        };
        if let Some(activity) = state.jobs.remove(&stale) {
            state.retired.insert(stale.clone(), activity.next_seq);
        }
        state.pending.retain(|id| *id != stale);
    }
}

fn record_codex(activity: &mut Activity, message: &Value, cwd: &str, now: u64) {
    let method = text_at(message, "method");
    if method.is_empty() {
        if let Some(error) = message.get("error") {
            let text = clip(
                non_empty(text_at(error, "message").trim())
                    .unwrap_or("The worker refused a request"),
                LINE_CHARS,
            );
            let code = error.get("code").and_then(Value::as_i64);
            activity.push("error", Kind::Error, now, |item| {
                item.text = text;
                item.detail = code.map(|code| format!("code {code}"));
            });
        }
        return;
    }
    if message.get("id").is_some() {
        return;
    }
    let params = message.get("params").unwrap_or(&Value::Null);
    match method {
        "turn/started" => {
            if let Some(turn) = params
                .get("turn")
                .and_then(|turn| non_empty(text_at(turn, "id")))
            {
                activity.upsert(&format!("turn:{turn}:started"), Kind::Status, now, |item| {
                    item.text = "Turn started".to_string();
                });
            }
        }
        "turn/completed" | "turn/failed" => turn_ended(activity, method, params, now),
        "turn/plan/updated" => {
            let steps = plan_steps(params.get("plan"), "step");
            let explanation = non_empty(text_at(params, "explanation").trim());
            record_plan(activity, &steps, explanation, now);
        }
        "item/started" | "item/completed" => {
            if let Some(item) = params.get("item") {
                codex_item(activity, item, method == "item/completed", cwd, now);
            }
        }
        "item/agentMessage/delta" | "item/plan/delta" => {
            append_text(activity, params, Kind::Message, now);
        }
        "item/reasoning/summaryTextDelta" => append_text(activity, params, Kind::Reasoning, now),
        "item/reasoning/summaryPartAdded" => {
            activity.update(text_at(params, "itemId"), now, |item| {
                if !item.text.is_empty() && !item.text.ends_with("\n\n") {
                    item.text.push_str("\n\n");
                }
            });
        }
        "item/commandExecution/outputDelta" => {
            let delta = text_at(params, "delta");
            if !delta.is_empty() {
                activity.update(text_at(params, "itemId"), now, |item| {
                    let mut output = item.detail.take().unwrap_or_default();
                    output.push_str(delta);
                    item.detail = Some(clean_output(&output));
                });
            }
        }
        "item/fileChange/patchUpdated" => {
            activity.update(text_at(params, "itemId"), now, |item| {
                describe_changes(item, params.get("changes"), cwd);
            });
        }
        "item/mcpToolCall/progress" => {
            let progress = text_at(params, "message").trim();
            if !progress.is_empty() {
                activity.update(text_at(params, "itemId"), now, |item| {
                    item.detail = Some(progress.to_string());
                });
            }
        }
        "error" => {
            let error = params.get("error").unwrap_or(&Value::Null);
            let mut text = clip(
                non_empty(text_at(error, "message").trim())
                    .unwrap_or("The worker reported an error"),
                LINE_CHARS,
            );
            if params.get("willRetry").and_then(Value::as_bool) == Some(true) {
                text.push_str(" (retrying)");
            }
            let detail = non_empty(text_at(error, "additionalDetails").trim()).map(str::to_string);
            activity.push("error", Kind::Error, now, |item| {
                item.text = text;
                item.detail = detail;
            });
        }
        "model/rerouted" => {
            let (from, to) = (text_at(params, "fromModel"), text_at(params, "toModel"));
            if !to.is_empty() {
                activity.push("status", Kind::Status, now, |item| {
                    item.text = format!("Model rerouted: {from} → {to}");
                });
            }
        }
        _ => {}
    }
}

fn turn_ended(activity: &mut Activity, method: &str, params: &Value, now: u64) {
    let turn = params.get("turn").unwrap_or(&Value::Null);
    let error = turn.get("error").unwrap_or(&Value::Null);
    let reason = non_empty(text_at(error, "message").trim());
    let (text, state) = match (method, text_at(turn, "status")) {
        ("turn/failed", _) | (_, "failed") => (
            match reason {
                Some(reason) => format!("Turn failed: {}", clip(reason, LINE_CHARS)),
                None => "Turn failed".to_string(),
            },
            State::Failed,
        ),
        (_, "interrupted") => ("Turn interrupted".to_string(), State::Failed),
        _ => ("Turn completed".to_string(), State::Done),
    };
    let detail = non_empty(text_at(error, "additionalDetails").trim()).map(str::to_string);
    let apply = |item: &mut Item| {
        item.text = text;
        item.state = Some(state);
        item.detail = detail;
    };
    match non_empty(text_at(turn, "id")) {
        Some(id) => activity.upsert(&format!("turn:{id}:ended"), Kind::Status, now, apply),
        None => activity.push("status", Kind::Status, now, apply),
    }
}

fn codex_item(activity: &mut Activity, item: &Value, completed: bool, cwd: &str, now: u64) {
    let id = text_at(item, "id");
    if id.is_empty() {
        return;
    }
    let status = text_at(item, "status");
    match text_at(item, "type") {
        "" | "userMessage" | "hookPrompt" | "functionCallOutput" => {}
        "agentMessage" | "plan" => {
            let text = text_at(item, "text").trim();
            if !text.is_empty() {
                activity.upsert(id, Kind::Message, now, |entry| {
                    entry.text = text.to_string()
                });
            }
        }
        "reasoning" => {
            if let Some(text) =
                paragraphs(item.get("summary")).or_else(|| paragraphs(item.get("content")))
            {
                activity.upsert(id, Kind::Reasoning, now, |entry| entry.text = text);
            }
        }
        "commandExecution" => {
            let command = display_command(text_at(item, "command"), item.get("commandActions"));
            let exit_code = item.get("exitCode").and_then(Value::as_i64);
            let output = item
                .get("aggregatedOutput")
                .and_then(Value::as_str)
                .map(|output| clean_output(raw_tail(output)).trim_end().to_string())
                .filter(|output| !output.is_empty());
            activity.upsert(id, Kind::Command, now, |entry| {
                entry.text = command;
                entry.state = Some(item_state(status, completed));
                entry.exit_code = exit_code.or(entry.exit_code);
                match output {
                    Some(output) => entry.detail = Some(output),
                    None if completed => {
                        if let Some(detail) = entry.detail.as_mut() {
                            let kept = detail.trim_end().len();
                            detail.truncate(kept);
                        }
                    }
                    None => {}
                }
                if status == "declined" && entry.detail.is_none() {
                    entry.detail = Some("Declined".to_string());
                }
            });
        }
        "fileChange" => {
            activity.upsert(id, Kind::File, now, |entry| {
                describe_changes(entry, item.get("changes"), cwd);
                entry.state = Some(item_state(status, completed));
            });
        }
        "mcpToolCall" => {
            let text = joined_name(text_at(item, "server"), text_at(item, "tool"));
            let detail = item
                .get("error")
                .and_then(|error| non_empty(text_at(error, "message").trim()))
                .map(str::to_string)
                .or_else(|| {
                    result_text(item.get("result").and_then(|result| result.get("content")))
                });
            tool_item(
                activity,
                id,
                text,
                item_state(status, completed),
                detail,
                now,
            );
        }
        "dynamicToolCall" => {
            let text = joined_name(text_at(item, "namespace"), text_at(item, "tool"));
            let detail = result_text(item.get("contentItems"));
            tool_item(
                activity,
                id,
                text,
                item_state(status, completed),
                detail,
                now,
            );
        }
        "collabAgentToolCall" => {
            let prompt =
                non_empty(text_at(item, "prompt").trim()).map(|prompt| clip(prompt, HINT_CHARS));
            let text = labeled(&format!("Agent {}", text_at(item, "tool")), prompt);
            tool_item(activity, id, text, item_state(status, completed), None, now);
        }
        "subAgentActivity" => {
            let kind = text_at(item, "kind");
            let state = match kind {
                "completed" => Some(State::Done),
                "interrupted" => Some(State::Failed),
                _ => None,
            };
            let text = format!("Subagent {} {kind}", text_at(item, "agentPath"));
            activity.upsert(id, Kind::Tool, now, |entry| {
                entry.text = text;
                entry.state = state;
            });
        }
        "webSearch" => {
            let text = web_search_text(item);
            tool_item(activity, id, text, item_state("", completed), None, now);
        }
        "imageView" => {
            let path = non_empty(text_at(item, "path")).map(|path| relative_path(path, cwd));
            tool_item(
                activity,
                id,
                labeled("View image", path),
                item_state("", completed),
                None,
                now,
            );
        }
        "imageGeneration" => {
            let prompt = non_empty(text_at(item, "revisedPrompt").trim()).map(str::to_string);
            let text = "Generate image".to_string();
            tool_item(
                activity,
                id,
                text,
                item_state(status, completed),
                prompt,
                now,
            );
        }
        "sleep" => {
            let seconds = item.get("durationMs").and_then(Value::as_u64).unwrap_or(0) / 1000;
            let text = format!("Wait {seconds}s");
            tool_item(activity, id, text, item_state("", completed), None, now);
        }
        "contextCompaction" => {
            activity.upsert(id, Kind::Status, now, |entry| {
                entry.text = if completed {
                    "Context compacted"
                } else {
                    "Compacting context"
                }
                .to_string();
                entry.state = Some(item_state("", completed));
            });
        }
        "enteredReviewMode" | "exitedReviewMode" => {
            let text = if text_at(item, "type") == "enteredReviewMode" {
                "Review started"
            } else {
                "Review finished"
            };
            activity.upsert(id, Kind::Status, now, |entry| entry.text = text.to_string());
        }
        other => {
            tool_item(
                activity,
                id,
                other.to_string(),
                item_state(status, completed),
                None,
                now,
            );
        }
    }
}

fn tool_item(
    activity: &mut Activity,
    id: &str,
    text: String,
    state: State,
    detail: Option<String>,
    now: u64,
) {
    activity.upsert(id, Kind::Tool, now, |entry| {
        entry.text = text;
        entry.state = Some(state);
        if detail.is_some() {
            entry.detail = detail;
        }
    });
}

fn item_state(status: &str, completed: bool) -> State {
    match status {
        "failed" | "declined" | "interrupted" => State::Failed,
        _ if completed => State::Done,
        "completed" => State::Done,
        _ => State::Running,
    }
}

fn append_text(activity: &mut Activity, params: &Value, kind: Kind, now: u64) {
    let (id, delta) = (text_at(params, "itemId"), text_at(params, "delta"));
    if !id.is_empty() && !delta.is_empty() {
        activity.upsert(id, kind, now, |item| item.text.push_str(delta));
    }
}

fn describe_changes(item: &mut Item, changes: Option<&Value>, cwd: &str) {
    let changes: Vec<(String, &str, Option<String>)> = changes
        .and_then(Value::as_array)
        .map(|changes| {
            changes
                .iter()
                .filter_map(|change| {
                    let path = non_empty(text_at(change, "path"))?;
                    let kind = change.get("kind").unwrap_or(&Value::Null);
                    let label = kind
                        .as_str()
                        .or_else(|| kind.get("type").and_then(Value::as_str))
                        .unwrap_or("update");
                    let moved =
                        non_empty(text_at(kind, "move_path")).map(|to| relative_path(to, cwd));
                    Some((relative_path(path, cwd), label, moved))
                })
                .collect()
        })
        .unwrap_or_default();
    if changes.is_empty() {
        if item.text.is_empty() {
            item.text = "File changes".to_string();
        }
        return;
    }
    let paths: Vec<&str> = changes.iter().map(|(path, _, _)| path.as_str()).collect();
    item.text = summarize_paths(&paths);
    item.detail = Some(
        changes
            .iter()
            .map(|(path, label, moved)| match moved {
                Some(to) => format!("{label} {path} → {to}"),
                None => format!("{label} {path}"),
            })
            .collect::<Vec<_>>()
            .join("\n"),
    );
}

fn summarize_paths(paths: &[&str]) -> String {
    match paths {
        [] => String::new(),
        [one] => one.to_string(),
        [first, second] => format!("{first}, {second}"),
        [first, second, rest @ ..] => format!("{first}, {second} (+{})", rest.len()),
    }
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum Step {
    Pending,
    Active,
    Completed,
}

fn plan_steps(list: Option<&Value>, field: &str) -> Vec<(String, Step)> {
    list.and_then(Value::as_array)
        .map(|steps| {
            steps
                .iter()
                .filter_map(|step| {
                    let text = non_empty(text_at(step, field).trim())?;
                    let state = match text_at(step, "status") {
                        "completed" => Step::Completed,
                        "inProgress" | "in_progress" => Step::Active,
                        _ => Step::Pending,
                    };
                    Some((text.to_string(), state))
                })
                .collect()
        })
        .unwrap_or_default()
}

fn record_plan(
    activity: &mut Activity,
    steps: &[(String, Step)],
    explanation: Option<&str>,
    now: u64,
) {
    let Some(last) = steps.last() else {
        return;
    };
    let done = steps
        .iter()
        .filter(|(_, step)| *step == Step::Completed)
        .count();
    let current = steps
        .iter()
        .find(|(_, step)| *step == Step::Active)
        .or_else(|| steps.iter().find(|(_, step)| *step == Step::Pending))
        .unwrap_or(last);
    let text = format!("{done}/{} · {}", steps.len(), current.0);
    let detail = explanation
        .map(str::to_string)
        .into_iter()
        .chain(steps.iter().map(|(text, step)| {
            let mark = if *step == Step::Completed {
                "✓"
            } else {
                "•"
            };
            format!("{mark} {text}")
        }))
        .collect::<Vec<_>>()
        .join("\n");
    activity.upsert(PLAN_ID, Kind::Plan, now, |item| {
        item.text = text;
        item.detail = Some(detail);
    });
}

fn web_search_text(item: &Value) -> String {
    let action = item.get("action").unwrap_or(&Value::Null);
    let first_query = action
        .get("queries")
        .and_then(Value::as_array)
        .and_then(|queries| {
            queries
                .iter()
                .filter_map(Value::as_str)
                .find(|query| !query.trim().is_empty())
        });
    let query = non_empty(text_at(item, "query").trim())
        .or_else(|| non_empty(text_at(action, "query").trim()))
        .or(first_query)
        .map(|query| clip(query.trim(), HINT_CHARS));
    let url = non_empty(text_at(action, "url")).map(|url| clip(url, HINT_CHARS));
    match text_at(action, "type") {
        "openPage" => labeled("Open", url),
        "findInPage" => {
            let pattern = non_empty(text_at(action, "pattern")).map(|pattern| match &url {
                Some(url) => format!("{pattern} in {url}"),
                None => pattern.to_string(),
            });
            labeled("Find", pattern)
        }
        _ => labeled("Search", query),
    }
}

fn record_claude(activity: &mut Activity, message: &Value, cwd: &str, now: u64) {
    match text_at(message, "type") {
        "assistant" => claude_assistant(activity, message, cwd, now),
        "user" => claude_results(activity, message, now),
        "result" => claude_result(activity, message, now),
        "system" => match text_at(message, "subtype") {
            "permission_denied" => {
                let text = match non_empty(text_at(message, "message").trim()) {
                    Some(text) => clip(text, LINE_CHARS),
                    None => match non_empty(text_at(message, "tool_name")) {
                        Some(tool) => format!("Permission denied: {tool}"),
                        None => "Permission denied".to_string(),
                    },
                };
                activity.push("error", Kind::Error, now, |item| item.text = text);
            }
            "compact_boundary" => activity.push("status", Kind::Status, now, |item| {
                item.text = "Context compacted".to_string();
            }),
            _ => {}
        },
        _ => {}
    }
}

fn claude_assistant(activity: &mut Activity, message: &Value, cwd: &str, now: u64) {
    let body = message.get("message").unwrap_or(&Value::Null);
    let Some(blocks) = body.get("content").and_then(Value::as_array) else {
        return;
    };
    let nested = message
        .get("parent_tool_use_id")
        .is_some_and(|parent| !parent.is_null());
    // Each content block arrives as its own event sharing the message id, so the uuid keys it.
    let base = non_empty(text_at(message, "uuid"))
        .or_else(|| non_empty(text_at(body, "id")))
        .unwrap_or("assistant");
    for (index, block) in blocks.iter().enumerate() {
        let block_type = text_at(block, "type");
        let (kind, text) = match block_type {
            "text" => (Kind::Message, text_at(block, "text")),
            "thinking" => (Kind::Reasoning, text_at(block, "thinking")),
            "tool_use" => {
                claude_tool_use(activity, block, cwd, now);
                continue;
            }
            _ => continue,
        };
        let text = text.trim();
        if nested || text.is_empty() {
            continue;
        }
        activity.upsert(&format!("{base}:{block_type}:{index}"), kind, now, |item| {
            item.text = text.to_string();
        });
    }
}

fn claude_tool_use(activity: &mut Activity, block: &Value, cwd: &str, now: u64) {
    let id = text_at(block, "id");
    if id.is_empty() {
        return;
    }
    let name = text_at(block, "name");
    let input = block.get("input").unwrap_or(&Value::Null);
    if name == "TodoWrite" {
        record_plan(
            activity,
            &plan_steps(input.get("todos"), "content"),
            None,
            now,
        );
        return;
    }
    let (kind, text) = claude_tool(name, input, cwd);
    activity.upsert(id, kind, now, |item| {
        item.text = text;
        item.state.get_or_insert(State::Running);
    });
}

fn claude_tool(name: &str, input: &Value, cwd: &str) -> (Kind, String) {
    let field = |key: &str| non_empty(text_at(input, key).trim());
    let path = |key: &str| field(key).map(|path| relative_path(path, cwd));
    let hint = |key: &str| field(key).map(|value| clip(value, HINT_CHARS));
    match name {
        "Bash" => (Kind::Command, field("command").unwrap_or(name).to_string()),
        "Edit" | "Write" | "MultiEdit" => (
            Kind::File,
            path("file_path").unwrap_or_else(|| name.to_string()),
        ),
        "NotebookEdit" => (
            Kind::File,
            path("notebook_path").unwrap_or_else(|| name.to_string()),
        ),
        "Read" => (Kind::Tool, labeled(name, path("file_path"))),
        "Grep" => {
            let pattern = hint("pattern").map(|pattern| match path("path") {
                Some(dir) => format!("{pattern} in {dir}"),
                None => pattern,
            });
            (Kind::Tool, labeled(name, pattern))
        }
        "Glob" => (Kind::Tool, labeled(name, hint("pattern"))),
        "WebFetch" => (Kind::Tool, labeled(name, hint("url"))),
        "WebSearch" => (Kind::Tool, labeled(name, hint("query"))),
        "Agent" | "Task" => (Kind::Tool, labeled("Agent", hint("description"))),
        _ => {
            if let Some((server, tool)) = name
                .strip_prefix("mcp__")
                .and_then(|rest| rest.split_once("__"))
            {
                return (Kind::Tool, joined_name(server, tool));
            }
            let summary = HINT_KEYS.iter().find_map(|key| hint(key));
            (
                Kind::Tool,
                labeled(non_empty(name).unwrap_or("Tool"), summary),
            )
        }
    }
}

fn claude_results(activity: &mut Activity, message: &Value, now: u64) {
    let Some(blocks) = message
        .get("message")
        .and_then(|body| body.get("content"))
        .and_then(Value::as_array)
    else {
        return;
    };
    for block in blocks
        .iter()
        .filter(|block| text_at(block, "type") == "tool_result")
    {
        let failed = block
            .get("is_error")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let output = result_text(block.get("content"));
        let exit_code = output.as_deref().filter(|_| failed).and_then(exit_code_of);
        activity.update(text_at(block, "tool_use_id"), now, |item| {
            item.state = Some(if failed { State::Failed } else { State::Done });
            item.exit_code = exit_code.or(item.exit_code);
            item.detail = output;
        });
    }
}

fn claude_result(activity: &mut Activity, message: &Value, now: u64) {
    let failed = message
        .get("is_error")
        .and_then(Value::as_bool)
        .unwrap_or(false);
    let reason = text_at(message, "terminal_reason");
    let (headline, state) = if matches!(reason, "aborted_streaming" | "aborted_tools") {
        ("Interrupted".to_string(), State::Failed)
    } else if failed {
        let why = non_empty(text_at(message, "result").trim())
            .map(|text| clip(text, LINE_CHARS))
            .or_else(|| {
                non_empty(reason)
                    .or_else(|| non_empty(text_at(message, "subtype")))
                    .map(|code| code.replace('_', " "))
            });
        let headline = match why {
            Some(why) => format!("Failed: {why}"),
            None => "Failed".to_string(),
        };
        (headline, State::Failed)
    } else {
        ("Completed".to_string(), State::Done)
    };
    let mut parts = vec![headline];
    if let Some(turns) = message.get("num_turns").and_then(Value::as_u64) {
        parts.push(format!(
            "{turns} {}",
            if turns == 1 { "turn" } else { "turns" }
        ));
    }
    if let Some(cost) = message
        .get("total_cost_usd")
        .and_then(Value::as_f64)
        .filter(|cost| cost.is_finite() && *cost > 0.0)
    {
        parts.push(if cost < 0.01 {
            format!("${cost:.4}")
        } else {
            format!("${cost:.2}")
        });
    }
    let text = parts.join(" · ");
    let apply = |item: &mut Item| {
        item.text = text;
        item.state = Some(state);
    };
    match non_empty(text_at(message, "uuid")) {
        Some(uuid) => activity.upsert(&format!("result:{uuid}"), Kind::Status, now, apply),
        None => activity.push("status", Kind::Status, now, apply),
    }
}

fn exit_code_of(output: &str) -> Option<i64> {
    output
        .trim_start()
        .strip_prefix("Exit code ")?
        .split(|c: char| !c.is_ascii_digit() && c != '-')
        .next()?
        .parse()
        .ok()
}

fn result_text(content: Option<&Value>) -> Option<String> {
    let joined;
    let text = match content? {
        Value::String(text) => text.as_str(),
        Value::Array(blocks) => {
            joined = blocks
                .iter()
                .filter_map(|block| block.get("text").and_then(Value::as_str))
                .collect::<Vec<_>>()
                .join("\n");
            joined.as_str()
        }
        _ => return None,
    };
    let text = clean_output(raw_tail(text)).trim().to_string();
    (!text.is_empty()).then_some(text)
}

fn paragraphs(list: Option<&Value>) -> Option<String> {
    let text = list?
        .as_array()?
        .iter()
        .filter_map(Value::as_str)
        .map(str::trim)
        .filter(|part| !part.is_empty())
        .collect::<Vec<_>>()
        .join("\n\n");
    (!text.is_empty()).then_some(text)
}

fn joined_name(namespace: &str, tool: &str) -> String {
    match (namespace.is_empty(), tool.is_empty()) {
        (false, false) => format!("{namespace}/{tool}"),
        (true, false) => tool.to_string(),
        (false, true) => namespace.to_string(),
        (true, true) => "Tool".to_string(),
    }
}

fn labeled(label: &str, value: Option<String>) -> String {
    match value {
        Some(value) => format!("{label} {value}"),
        None => label.to_string(),
    }
}

fn text_at<'a>(value: &'a Value, key: &str) -> &'a str {
    value.get(key).and_then(Value::as_str).unwrap_or_default()
}

fn non_empty(text: &str) -> Option<&str> {
    (!text.is_empty()).then_some(text)
}

fn relative_path(path: &str, cwd: &str) -> String {
    let base = cwd.trim_end_matches(['\\', '/']).as_bytes();
    let full = path.as_bytes();
    let separator = |byte: u8| byte == b'\\' || byte == b'/';
    let inside = !base.is_empty()
        && full.len() > base.len()
        && separator(full[base.len()])
        && full
            .iter()
            .zip(base)
            .all(|(a, b)| a.eq_ignore_ascii_case(b) || (separator(*a) && separator(*b)));
    if !inside {
        return path.to_string();
    }
    let rest = path[base.len()..].trim_start_matches(['\\', '/']);
    if rest.is_empty() {
        path.to_string()
    } else {
        rest.to_string()
    }
}

fn display_command(command: &str, actions: Option<&Value>) -> String {
    if let Some(script) = unwrap_shell(command) {
        return script;
    }
    let actions: Vec<&str> = actions
        .and_then(Value::as_array)
        .map(|actions| {
            actions
                .iter()
                .filter_map(|action| non_empty(text_at(action, "command").trim()))
                .collect()
        })
        .unwrap_or_default();
    match actions.as_slice() {
        [only] => only.to_string(),
        _ => command.trim().to_string(),
    }
}

// Codex hands over the wrapped argv, e.g. `"…\pwsh.exe" -Command 'cargo test'`.
fn unwrap_shell(command: &str) -> Option<String> {
    let (program, mut rest) = next_token(command)?;
    let name = program
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or_default()
        .to_ascii_lowercase();
    if !SHELLS.contains(&name.strip_suffix(".exe").unwrap_or(&name)) {
        return None;
    }
    loop {
        let (flag, after) = next_token(rest)?;
        if SCRIPT_FLAGS
            .iter()
            .any(|known| flag.eq_ignore_ascii_case(known))
        {
            let script = after.trim();
            return (!script.is_empty()).then(|| unquote(script));
        }
        if !flag.starts_with(['-', '/']) {
            return None;
        }
        rest = after;
    }
}

fn next_token(text: &str) -> Option<(String, &str)> {
    let text = text.trim_start();
    let quote = text.chars().next()?;
    if quote != '"' && quote != '\'' {
        let end = text.find(char::is_whitespace).unwrap_or(text.len());
        return Some((text[..end].to_string(), &text[end..]));
    }
    let mut escaped = false;
    for (index, ch) in text.char_indices().skip(1) {
        if escaped {
            escaped = false;
        } else if ch == '\\' && quote == '"' {
            escaped = true;
        } else if ch == quote {
            return Some((text[1..index].to_string(), &text[index + 1..]));
        }
    }
    None
}

fn unquote(script: &str) -> String {
    let double = script.starts_with('"');
    if double || script.starts_with('\'') {
        if let Some((inner, rest)) = next_token(script) {
            if rest.trim().is_empty() {
                return if double {
                    inner.replace("\\\"", "\"").replace("\\\\", "\\")
                } else {
                    inner
                };
            }
        }
    }
    script.to_string()
}

// An escape sequence cut off at the end is kept raw so the next chunk can complete it.
fn clean_output(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut start = 0;
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            0x1b => {
                out.push_str(&text[start..index]);
                let Some(end) = escape_end(bytes, index) else {
                    out.push_str(&text[index..]);
                    return out;
                };
                index = end;
                start = end;
            }
            b'\r' => {
                out.push_str(&text[start..index]);
                match bytes.get(index + 1) {
                    Some(b'\n') => {}
                    Some(_) => out.push('\n'),
                    None => out.push('\r'),
                }
                index += 1;
                start = index;
            }
            _ => index += 1,
        }
    }
    out.push_str(&text[start..]);
    out
}

fn escape_end(bytes: &[u8], at: usize) -> Option<usize> {
    match *bytes.get(at + 1)? {
        b'[' => (at + 2..bytes.len())
            .find(|&index| (0x40..=0x7e).contains(&bytes[index]))
            .map(|index| index + 1),
        b']' => (at + 2..bytes.len()).find_map(|index| match bytes[index] {
            0x07 => Some(index + 1),
            0x1b if bytes.get(index + 1) == Some(&b'\\') => Some(index + 2),
            _ => None,
        }),
        next if next.is_ascii() => Some(at + 2),
        _ => Some(at + 1),
    }
}

fn raw_tail(text: &str) -> &str {
    let Some(mut cut) = text.len().checked_sub(RAW_TAIL_BYTES) else {
        return text;
    };
    while !text.is_char_boundary(cut) {
        cut += 1;
    }
    &text[cut..]
}

fn clip(text: &str, limit: usize) -> String {
    match text.char_indices().nth(limit) {
        Some((cut, _)) => format!("{}…", &text[..cut]),
        None => text.to_string(),
    }
}

fn keep_head(text: &mut String, limit: usize) {
    if text.len() <= limit {
        return;
    }
    if let Some((cut, _)) = text.char_indices().nth(limit) {
        text.truncate(cut);
        text.push('…');
    }
}

fn keep_tail(text: &mut String, limit: usize) {
    if text.len() <= limit {
        return;
    }
    let count = text.chars().count();
    if count <= limit {
        return;
    }
    if let Some((cut, _)) = text.char_indices().nth(count - limit) {
        text.drain(..cut);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::time::Instant;

    const CWD: &str = r"D:\work\app";

    fn codex(activity: &mut Activity, message: Value) {
        record_codex(activity, &message, CWD, 1_000);
    }

    fn claude(activity: &mut Activity, message: Value) {
        record_claude(activity, &message, CWD, 1_000);
    }

    fn notify(method: &str, params: Value) -> Value {
        json!({ "method": method, "params": params })
    }

    fn item<'a>(activity: &'a Activity, id: &str) -> &'a Item {
        activity
            .items
            .iter()
            .find(|item| item.id == id)
            .unwrap_or_else(|| panic!("no item {id}"))
    }

    fn ids(items: &[Item]) -> Vec<&str> {
        items.iter().map(|item| item.id.as_str()).collect()
    }

    fn assistant(uuid: &str, parent: Option<&str>, block: Value) -> Value {
        json!({
            "type": "assistant",
            "message": { "id": "msg_01", "role": "assistant", "content": [block] },
            "parent_tool_use_id": parent,
            "uuid": uuid
        })
    }

    fn tool_result(id: &str, content: Value, is_error: Option<bool>) -> Value {
        let mut block = json!({ "type": "tool_result", "tool_use_id": id, "content": content });
        if let Some(is_error) = is_error {
            block["is_error"] = json!(is_error);
        }
        json!({ "type": "user", "message": { "role": "user", "content": [block] } })
    }

    #[test]
    fn a_codex_message_grows_with_its_deltas_in_one_item() {
        let mut activity = Activity::default();
        let started =
            json!({ "type": "agentMessage", "id": "msg_1", "text": "", "phase": "commentary" });
        codex(
            &mut activity,
            notify("item/started", json!({ "item": started, "turnId": "t1" })),
        );
        assert!(activity.items.is_empty());

        for delta in ["I", "’ll", " run", " the tests"] {
            codex(
                &mut activity,
                notify(
                    "item/agentMessage/delta",
                    json!({ "itemId": "msg_1", "delta": delta }),
                ),
            );
        }
        assert_eq!(activity.items.len(), 1);
        assert_eq!(item(&activity, "msg_1").kind, Kind::Message);
        assert_eq!(item(&activity, "msg_1").text, "I’ll run the tests");

        let completed =
            json!({ "type": "agentMessage", "id": "msg_1", "text": "I’ll run the tests.\n" });
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": completed })),
        );
        assert_eq!(activity.items.len(), 1);
        assert_eq!(item(&activity, "msg_1").text, "I’ll run the tests.");
        assert_eq!(item(&activity, "msg_1").seq, 1);
    }

    #[test]
    fn a_codex_command_streams_its_output_and_ends_with_its_exit_code() {
        let mut activity = Activity::default();
        let command = r#""C:\\Users\\me\\AppData\\Local\\Microsoft\\WindowsApps\\pwsh.exe" -Command 'echo hello-activity'"#;
        let started = json!({
            "type": "commandExecution",
            "id": "exec-1",
            "command": command,
            "cwd": CWD,
            "status": "inProgress",
            "commandActions": [{ "type": "unknown", "command": "echo hello-activity" }],
            "aggregatedOutput": null,
            "exitCode": null
        });
        codex(
            &mut activity,
            notify("item/started", json!({ "item": started.clone() })),
        );
        let running = item(&activity, "exec-1");
        assert_eq!(running.kind, Kind::Command);
        assert_eq!(running.text, "echo hello-activity");
        assert_eq!(running.state, Some(State::Running));
        assert_eq!(running.exit_code, None);

        for delta in ["hello-", "activity\r", "\n"] {
            codex(
                &mut activity,
                notify(
                    "item/commandExecution/outputDelta",
                    json!({ "itemId": "exec-1", "delta": delta }),
                ),
            );
        }
        assert_eq!(
            item(&activity, "exec-1").detail.as_deref(),
            Some("hello-activity\n")
        );

        let mut completed = started;
        completed["status"] = json!("completed");
        completed["exitCode"] = json!(0);
        completed["aggregatedOutput"] = json!("hello-activity\r\n");
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": completed })),
        );
        let done = item(&activity, "exec-1");
        assert_eq!(done.state, Some(State::Done));
        assert_eq!(done.exit_code, Some(0));
        assert_eq!(done.detail.as_deref(), Some("hello-activity"));

        let failing = json!({
            "type": "commandExecution",
            "id": "exec-2",
            "command": "/bin/bash -lc 'exit 3'",
            "status": "failed",
            "commandActions": [],
            "aggregatedOutput": null,
            "exitCode": 3
        });
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": failing })),
        );
        let failed = item(&activity, "exec-2");
        assert_eq!(failed.text, "exit 3");
        assert_eq!(failed.state, Some(State::Failed));
        assert_eq!(failed.exit_code, Some(3));
        assert_eq!(failed.detail, None);
    }

    #[test]
    fn a_codex_file_change_names_its_paths_and_their_kinds() {
        let mut activity = Activity::default();
        let changes = json!([
            { "path": r"D:\work\app\src\a.ts", "kind": { "type": "update", "move_path": null }, "diff": "" },
            { "path": r"D:\work\app\src\b.ts", "kind": { "type": "add" }, "diff": "" },
            { "path": r"D:\work\app\src\c.ts", "kind": { "type": "delete" }, "diff": "" },
            { "path": r"D:\work\app\old.ts", "kind": { "type": "update", "move_path": r"D:\work\app\new.ts" }, "diff": "" }
        ]);
        let patch = json!({ "type": "fileChange", "id": "patch-1", "changes": changes, "status": "inProgress" });
        codex(
            &mut activity,
            notify("item/started", json!({ "item": patch.clone() })),
        );
        let running = item(&activity, "patch-1");
        assert_eq!(running.kind, Kind::File);
        assert_eq!(running.text, r"src\a.ts, src\b.ts (+2)");
        assert_eq!(
            running.detail.as_deref(),
            Some("update src\\a.ts\nadd src\\b.ts\ndelete src\\c.ts\nupdate old.ts → new.ts")
        );
        assert_eq!(running.state, Some(State::Running));

        let mut completed = patch;
        completed["status"] = json!("completed");
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": completed })),
        );
        assert_eq!(item(&activity, "patch-1").state, Some(State::Done));
        assert_eq!(activity.items.len(), 1);
    }

    #[test]
    fn a_codex_plan_is_one_item_updated_in_place() {
        let mut activity = Activity::default();
        let steps = [
            "Read the code",
            "Write the fix",
            "Add a test",
            "Run the tests",
            "Report",
        ];
        let plan = |statuses: [&str; 5]| {
            let plan: Vec<Value> = steps
                .iter()
                .zip(statuses)
                .map(|(step, status)| json!({ "step": step, "status": status }))
                .collect();
            notify(
                "turn/plan/updated",
                json!({ "turnId": "t1", "explanation": null, "plan": plan }),
            )
        };
        codex(
            &mut activity,
            plan(["completed", "completed", "inProgress", "pending", "pending"]),
        );
        let first = item(&activity, PLAN_ID);
        assert_eq!(first.kind, Kind::Plan);
        assert_eq!(first.text, "2/5 · Add a test");
        assert_eq!(
            first.detail.as_deref(),
            Some("✓ Read the code\n✓ Write the fix\n• Add a test\n• Run the tests\n• Report")
        );

        codex(&mut activity, plan(["completed"; 5]));
        assert_eq!(activity.items.len(), 1);
        assert_eq!(item(&activity, PLAN_ID).text, "5/5 · Report");
        assert_eq!(item(&activity, PLAN_ID).seq, 1);
    }

    #[test]
    fn codex_turns_and_errors_become_status_and_error_items() {
        let mut activity = Activity::default();
        codex(
            &mut activity,
            notify(
                "turn/started",
                json!({ "turn": { "id": "t1", "status": "inProgress" } }),
            ),
        );
        codex(
            &mut activity,
            notify(
                "turn/completed",
                json!({ "turn": { "id": "t1", "status": "failed", "error": { "message": "boom" } } }),
            ),
        );
        codex(
            &mut activity,
            notify(
                "turn/completed",
                json!({ "turn": { "id": "t2", "status": "completed" } }),
            ),
        );
        codex(
            &mut activity,
            notify(
                "error",
                json!({ "error": { "message": "stream disconnected" }, "willRetry": true, "turnId": "t3" }),
            ),
        );
        codex(
            &mut activity,
            json!({ "id": 3, "error": { "code": -32600, "message": "unknown model" } }),
        );
        codex(
            &mut activity,
            json!({ "id": 7, "method": "item/commandExecution/requestApproval", "params": { "command": "rm" } }),
        );

        assert_eq!(
            ids(&activity.items()),
            [
                "turn:t1:started",
                "turn:t1:ended",
                "turn:t2:ended",
                "error-4",
                "error-5"
            ]
        );
        assert_eq!(item(&activity, "turn:t1:started").text, "Turn started");
        assert_eq!(item(&activity, "turn:t1:started").state, None);
        assert_eq!(item(&activity, "turn:t1:ended").text, "Turn failed: boom");
        assert_eq!(item(&activity, "turn:t1:ended").state, Some(State::Failed));
        assert_eq!(item(&activity, "turn:t2:ended").text, "Turn completed");
        assert_eq!(item(&activity, "turn:t2:ended").state, Some(State::Done));
        assert_eq!(item(&activity, "error-4").kind, Kind::Error);
        assert_eq!(
            item(&activity, "error-4").text,
            "stream disconnected (retrying)"
        );
        assert_eq!(item(&activity, "error-5").text, "unknown model");
        assert_eq!(
            item(&activity, "error-5").detail.as_deref(),
            Some("code -32600")
        );
    }

    #[test]
    fn codex_reasoning_shows_its_summary_as_it_streams() {
        let mut activity = Activity::default();
        let reasoning = json!({ "type": "reasoning", "id": "rs_1", "summary": [], "content": [] });
        codex(
            &mut activity,
            notify("item/started", json!({ "item": reasoning })),
        );
        assert!(activity.items.is_empty());

        let delta = |text: &str| {
            notify(
                "item/reasoning/summaryTextDelta",
                json!({ "itemId": "rs_1", "delta": text, "summaryIndex": 0 }),
            )
        };
        codex(&mut activity, delta("Looking at"));
        codex(&mut activity, delta(" the parser"));
        codex(
            &mut activity,
            notify(
                "item/reasoning/summaryPartAdded",
                json!({ "itemId": "rs_1", "summaryIndex": 1 }),
            ),
        );
        codex(&mut activity, delta("Then the tests"));
        assert_eq!(item(&activity, "rs_1").kind, Kind::Reasoning);
        assert_eq!(
            item(&activity, "rs_1").text,
            "Looking at the parser\n\nThen the tests"
        );

        let completed = json!({
            "type": "reasoning",
            "id": "rs_1",
            "summary": ["Looking at the parser", "Then the tests"],
            "content": []
        });
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": completed })),
        );
        assert_eq!(
            item(&activity, "rs_1").text,
            "Looking at the parser\n\nThen the tests"
        );
        assert_eq!(activity.items.len(), 1);
    }

    #[test]
    fn a_codex_mcp_call_is_a_tool_item_with_its_result() {
        let mut activity = Activity::default();
        let call = json!({
            "type": "mcpToolCall",
            "id": "call-1",
            "server": "github",
            "tool": "search_issues",
            "status": "inProgress",
            "arguments": { "query": "crash" }
        });
        codex(
            &mut activity,
            notify("item/started", json!({ "item": call.clone() })),
        );
        assert_eq!(item(&activity, "call-1").kind, Kind::Tool);
        assert_eq!(item(&activity, "call-1").text, "github/search_issues");
        assert_eq!(item(&activity, "call-1").state, Some(State::Running));

        codex(
            &mut activity,
            notify(
                "item/mcpToolCall/progress",
                json!({ "itemId": "call-1", "message": "page 2" }),
            ),
        );
        assert_eq!(item(&activity, "call-1").detail.as_deref(), Some("page 2"));

        let mut completed = call.clone();
        completed["status"] = json!("completed");
        completed["result"] = json!({ "content": [{ "type": "text", "text": "3 issues" }] });
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": completed })),
        );
        assert_eq!(item(&activity, "call-1").state, Some(State::Done));
        assert_eq!(
            item(&activity, "call-1").detail.as_deref(),
            Some("3 issues")
        );

        let mut failed = call;
        failed["id"] = json!("call-2");
        failed["status"] = json!("failed");
        failed["error"] = json!({ "message": "rate limited" });
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": failed })),
        );
        assert_eq!(item(&activity, "call-2").state, Some(State::Failed));
        assert_eq!(
            item(&activity, "call-2").detail.as_deref(),
            Some("rate limited")
        );
    }

    #[test]
    fn claude_tool_calls_run_until_their_results_come_back() {
        let mut activity = Activity::default();
        claude(
            &mut activity,
            assistant(
                "u1",
                None,
                json!({ "type": "thinking", "thinking": "", "signature": "s" }),
            ),
        );
        claude(
            &mut activity,
            assistant(
                "u2",
                None,
                json!({ "type": "text", "text": "Running it now." }),
            ),
        );
        claude(
            &mut activity,
            assistant(
                "u3",
                None,
                json!({ "type": "tool_use", "id": "toolu_1", "name": "Bash", "input": { "command": "echo hello-activity", "description": "Print" } }),
            ),
        );
        assert_eq!(item(&activity, "toolu_1").state, Some(State::Running));
        claude(
            &mut activity,
            tool_result("toolu_1", json!("hello-activity"), Some(false)),
        );
        claude(
            &mut activity,
            assistant(
                "u4",
                None,
                json!({ "type": "tool_use", "id": "toolu_2", "name": "Read", "input": { "file_path": r"D:\work\app\notes.txt" } }),
            ),
        );
        claude(
            &mut activity,
            tool_result("toolu_2", json!("1\tline one\n2\tline two\n3\t"), None),
        );
        claude(
            &mut activity,
            assistant(
                "u5",
                None,
                json!({ "type": "tool_use", "id": "toolu_3", "name": "Bash", "input": { "command": "exit 3" } }),
            ),
        );
        claude(
            &mut activity,
            tool_result("toolu_3", json!("Exit code 3"), Some(true)),
        );
        claude(
            &mut activity,
            assistant(
                "u6",
                None,
                json!({ "type": "tool_use", "id": "toolu_4", "name": "Edit", "input": { "file_path": r"D:\work\app\src\main.rs", "old_string": "a", "new_string": "b" } }),
            ),
        );
        claude(
            &mut activity,
            tool_result(
                "toolu_4",
                json!([{ "type": "text", "text": "The file was updated." }]),
                None,
            ),
        );

        assert_eq!(
            ids(&activity.items()),
            ["u2:text:0", "toolu_1", "toolu_2", "toolu_3", "toolu_4"]
        );
        assert_eq!(item(&activity, "u2:text:0").kind, Kind::Message);
        assert_eq!(item(&activity, "u2:text:0").text, "Running it now.");

        let echo = item(&activity, "toolu_1");
        assert_eq!(
            (echo.kind, echo.text.as_str()),
            (Kind::Command, "echo hello-activity")
        );
        assert_eq!((echo.state, echo.exit_code), (Some(State::Done), None));
        assert_eq!(echo.detail.as_deref(), Some("hello-activity"));

        let read = item(&activity, "toolu_2");
        assert_eq!(
            (read.kind, read.text.as_str()),
            (Kind::Tool, "Read notes.txt")
        );
        assert_eq!(read.state, Some(State::Done));
        assert_eq!(read.detail.as_deref(), Some("1\tline one\n2\tline two\n3"));

        let exit = item(&activity, "toolu_3");
        assert_eq!((exit.state, exit.exit_code), (Some(State::Failed), Some(3)));
        assert_eq!(exit.detail.as_deref(), Some("Exit code 3"));

        let edit = item(&activity, "toolu_4");
        assert_eq!(
            (edit.kind, edit.text.as_str()),
            (Kind::File, r"src\main.rs")
        );
        assert_eq!(edit.state, Some(State::Done));
        assert_eq!(edit.detail.as_deref(), Some("The file was updated."));
    }

    #[test]
    fn claude_todos_results_denials_and_subagents_map_to_their_kinds() {
        let mut activity = Activity::default();
        let todos = json!({
            "type": "tool_use",
            "id": "toolu_t",
            "name": "TodoWrite",
            "input": { "todos": [
                { "content": "Read", "status": "completed", "activeForm": "Reading" },
                { "content": "Fix", "status": "in_progress", "activeForm": "Fixing" },
                { "content": "Test", "status": "pending", "activeForm": "Testing" }
            ] }
        });
        claude(&mut activity, assistant("u1", None, todos));
        claude(
            &mut activity,
            tool_result("toolu_t", json!("Todos have been modified"), None),
        );
        assert_eq!(ids(&activity.items()), [PLAN_ID]);
        assert_eq!(item(&activity, PLAN_ID).text, "1/3 · Fix");
        assert_eq!(
            item(&activity, PLAN_ID).detail.as_deref(),
            Some("✓ Read\n• Fix\n• Test")
        );

        claude(
            &mut activity,
            assistant(
                "u2",
                Some("toolu_agent"),
                json!({ "type": "text", "text": "subagent chatter" }),
            ),
        );
        claude(
            &mut activity,
            assistant(
                "u3",
                Some("toolu_agent"),
                json!({ "type": "tool_use", "id": "toolu_sub", "name": "Grep", "input": { "pattern": "fn main", "path": r"D:\work\app\src" } }),
            ),
        );
        assert_eq!(item(&activity, "toolu_sub").text, "Grep fn main in src");

        claude(
            &mut activity,
            json!({ "type": "system", "subtype": "permission_denied", "tool_name": "Bash", "tool_use_id": "toolu_x", "message": "Permission to use Bash has been denied." }),
        );
        claude(
            &mut activity,
            json!({ "type": "result", "subtype": "success", "is_error": false, "num_turns": 4, "total_cost_usd": 0.0315464, "result": "done", "terminal_reason": "completed", "uuid": "r1" }),
        );
        claude(
            &mut activity,
            json!({ "type": "result", "subtype": "error_max_turns", "is_error": true, "num_turns": 1, "terminal_reason": "max_turns", "uuid": "r2" }),
        );
        claude(
            &mut activity,
            json!({ "type": "result", "subtype": "error_during_execution", "is_error": true, "terminal_reason": "aborted_streaming", "uuid": "r3" }),
        );

        assert_eq!(
            ids(&activity.items()),
            [
                PLAN_ID,
                "toolu_sub",
                "error-3",
                "result:r1",
                "result:r2",
                "result:r3"
            ]
        );
        assert_eq!(item(&activity, "error-3").kind, Kind::Error);
        assert_eq!(
            item(&activity, "error-3").text,
            "Permission to use Bash has been denied."
        );
        assert_eq!(
            item(&activity, "result:r1").text,
            "Completed · 4 turns · $0.03"
        );
        assert_eq!(item(&activity, "result:r1").state, Some(State::Done));
        assert_eq!(
            item(&activity, "result:r2").text,
            "Failed: max turns · 1 turn"
        );
        assert_eq!(item(&activity, "result:r2").state, Some(State::Failed));
        assert_eq!(item(&activity, "result:r3").text, "Interrupted");
    }

    #[test]
    fn the_buffer_keeps_the_newest_items_within_its_caps() {
        let mut activity = Activity::default();
        for n in 0..MAX_ITEMS + 10 {
            activity.push("status", Kind::Status, n as u64, |item| {
                item.text = format!("step {n}")
            });
        }
        assert_eq!(activity.items.len(), MAX_ITEMS);
        assert_eq!(
            activity.items.front().map(|item| item.text.as_str()),
            Some("step 10")
        );
        assert_eq!(
            activity.items.back().map(|item| item.seq),
            Some((MAX_ITEMS + 10) as u64)
        );

        let mut heavy = Activity::default();
        for n in 0..100 {
            heavy.upsert(&format!("msg-{n}"), Kind::Message, 0, |item| {
                item.text = "x".repeat(TEXT_CHARS)
            });
        }
        assert!(heavy.bytes <= MAX_BYTES);
        assert_eq!(
            heavy.bytes,
            heavy.items.iter().map(Item::weight).sum::<usize>()
        );
        assert_eq!(heavy.items.len(), MAX_BYTES / TEXT_CHARS);
        assert_eq!(
            heavy.items.back().map(|item| item.id.as_str()),
            Some("msg-99")
        );

        let mut tight = Activity::default();
        tight.upsert(PLAN_ID, Kind::Plan, 0, |item| {
            item.text = "plan".to_string()
        });
        for n in 0..MAX_BYTES / TEXT_CHARS {
            tight.upsert(&format!("msg-{n}"), Kind::Message, 0, |item| {
                item.text = "x".repeat(TEXT_CHARS)
            });
        }
        assert_eq!(tight.items.len(), MAX_BYTES / TEXT_CHARS + 1);
        tight.update(PLAN_ID, 0, |item| item.text = "y".repeat(TEXT_CHARS));
        assert_eq!(
            tight.items.front().map(|item| item.id.as_str()),
            Some(PLAN_ID)
        );
        assert!(tight.position("msg-0").is_none());
        assert!(tight.bytes <= MAX_BYTES);
    }

    #[test]
    fn long_texts_are_cut_at_character_boundaries() {
        let mut activity = Activity::default();
        for _ in 0..3 {
            codex(
                &mut activity,
                notify(
                    "item/agentMessage/delta",
                    json!({ "itemId": "m", "delta": "ã€😀".repeat(1500) }),
                ),
            );
        }
        let message = item(&activity, "m");
        assert_eq!(message.text.chars().count(), TEXT_CHARS);
        assert!(message.text.ends_with("ã€😀"));

        let long = format!("echo {}", "é".repeat(TEXT_CHARS));
        let started = json!({ "type": "commandExecution", "id": "c", "command": long, "status": "inProgress" });
        codex(
            &mut activity,
            notify("item/started", json!({ "item": started })),
        );
        let command = item(&activity, "c");
        assert_eq!(command.text.chars().count(), TEXT_CHARS + 1);
        assert!(command.text.starts_with("echo é") && command.text.ends_with('…'));

        for _ in 0..5 {
            let delta = format!("{}\n", "ç".repeat(1000));
            codex(
                &mut activity,
                notify(
                    "item/commandExecution/outputDelta",
                    json!({ "itemId": "c", "delta": delta }),
                ),
            );
        }
        let output = item(&activity, "c").detail.clone().unwrap_or_default();
        assert_eq!(output.chars().count(), DETAIL_CHARS);
        assert!(output.ends_with("ç\n"));

        let completed = json!({ "type": "commandExecution", "id": "c", "command": "x", "status": "completed", "exitCode": 0 });
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": completed })),
        );
        assert!(item(&activity, "c")
            .detail
            .as_deref()
            .is_some_and(|detail| detail.ends_with('ç')));

        let huge = format!("{}end\n", "€".repeat(500_000));
        let completed = json!({ "type": "commandExecution", "id": "big", "command": "x", "status": "completed", "exitCode": 0, "aggregatedOutput": huge });
        codex(
            &mut activity,
            notify("item/completed", json!({ "item": completed })),
        );
        let big = item(&activity, "big").detail.clone().unwrap_or_default();
        assert_eq!(big.chars().count(), DETAIL_CHARS);
        assert!(big.ends_with("€end"));

        claude(
            &mut activity,
            assistant(
                "u1",
                None,
                json!({ "type": "tool_use", "id": "toolu_r", "name": "Read", "input": {} }),
            ),
        );
        claude(
            &mut activity,
            tool_result("toolu_r", json!(format!("é{}", "😀".repeat(300_000))), None),
        );
        assert_eq!(
            item(&activity, "toolu_r")
                .detail
                .as_deref()
                .map(|detail| detail.chars().count()),
            Some(DETAIL_CHARS)
        );
        assert_eq!(
            activity.bytes,
            activity.items.iter().map(Item::weight).sum::<usize>()
        );
    }

    #[test]
    fn identical_items_are_not_emitted_again_or_given_a_new_timestamp() {
        let mut activity = Activity::default();
        let message = notify(
            "item/completed",
            json!({ "item": { "id": "m", "type": "agentMessage", "text": "Done" } }),
        );
        record_codex(&mut activity, &message, CWD, 10);
        let first = activity.take_changed();
        assert_eq!(first.len(), 1);
        record_codex(&mut activity, &message, CWD, 20);
        assert!(!activity.dirty);
        assert!(activity.take_changed().is_empty());
        assert_eq!(item(&activity, "m").at, 10);

        record_codex(
            &mut activity,
            &notify(
                "item/completed",
                json!({ "item": { "id": "m", "type": "agentMessage", "text": "Corrected" } }),
            ),
            CWD,
            30,
        );
        let changed = activity.take_changed();
        assert_eq!(changed.len(), 1);
        assert_eq!(changed[0].text, "Corrected");
        assert_eq!(changed[0].at, 30);
        assert_eq!(changed[0].seq, first[0].seq);
    }

    #[test]
    fn only_items_changed_since_the_last_take_are_handed_out() {
        let mut activity = Activity::default();
        codex(
            &mut activity,
            notify("turn/started", json!({ "turn": { "id": "t1" } })),
        );
        codex(
            &mut activity,
            notify(
                "item/agentMessage/delta",
                json!({ "itemId": "m", "delta": "Hi" }),
            ),
        );
        assert!(activity.dirty);
        assert_eq!(ids(&activity.take_changed()), ["turn:t1:started", "m"]);
        assert!(!activity.dirty);
        assert!(activity.take_changed().is_empty());

        codex(
            &mut activity,
            notify(
                "item/agentMessage/delta",
                json!({ "itemId": "m", "delta": " there" }),
            ),
        );
        let changed = activity.take_changed();
        assert_eq!(ids(&changed), ["m"]);
        assert_eq!((changed[0].text.as_str(), changed[0].seq), ("Hi there", 2));

        codex(
            &mut activity,
            notify(
                "turn/completed",
                json!({ "turn": { "id": "t1", "status": "completed" } }),
            ),
        );
        assert_eq!(ids(&activity.take_changed()), ["turn:t1:ended"]);
        assert_eq!(activity.items.len(), 3);
    }

    #[test]
    fn the_hub_hands_each_job_its_own_changes_and_its_full_buffer() {
        let hub = Hub::default();
        hub.record(
            "job-01",
            CWD,
            false,
            &notify("turn/started", json!({ "turn": { "id": "t1" } })),
        );
        hub.record(
            "job-02",
            CWD,
            true,
            &assistant(
                "u1",
                None,
                json!({ "type": "tool_use", "id": "toolu_1", "name": "Bash", "input": { "command": "ls x" } }),
            ),
        );
        hub.record(
            "job-02",
            CWD,
            true,
            &tool_result(
                "toolu_1",
                json!("Exit code 2\nls: x: No such file"),
                Some(true),
            ),
        );

        let (observer, updates) = hub.drain();
        assert!(observer.is_none());
        let jobs: Vec<(&str, usize)> = updates
            .iter()
            .map(|update| (update.job_id.as_str(), update.items.len()))
            .collect();
        assert_eq!(jobs, [("job-01", 1), ("job-02", 1)]);
        assert!(hub.drain().1.is_empty());

        let status = hub.snapshot("job-01");
        assert_eq!(status["jobId"], "job-01");
        let keys: Vec<&str> = status["items"][0]
            .as_object()
            .map(|item| item.keys().map(String::as_str).collect())
            .unwrap_or_default();
        assert_eq!(keys, ["id", "seq", "at", "kind", "text"]);
        assert_eq!(status["items"][0]["kind"], "status");

        let command = &hub.snapshot("job-02")["items"][0];
        assert_eq!(command["kind"], "command");
        assert_eq!(command["state"], "failed");
        assert_eq!(command["exitCode"], 2);
        assert_eq!(command["detail"], "Exit code 2\nls: x: No such file");
        assert!(command["at"].as_u64().is_some_and(|at| at > 0));

        assert_eq!(
            hub.snapshot("job-99"),
            json!({ "jobId": "job-99", "items": [] })
        );
    }

    #[test]
    fn the_hub_forgets_the_least_recently_active_job_past_its_limit() {
        let hub = Hub::default();
        for n in 0..=MAX_JOBS {
            hub.record(
                &format!("job-{n:02}"),
                CWD,
                false,
                &notify("turn/started", json!({ "turn": { "id": "t" } })),
            );
        }
        {
            let state = guard(&hub.state);
            assert_eq!(state.jobs.len(), MAX_JOBS);
            assert!(!state.jobs.contains_key("job-00"));
            assert!(state.jobs.contains_key(&format!("job-{MAX_JOBS:02}")));
            assert!(!state.pending.iter().any(|id| id == "job-00"));
        }

        let error = json!({ "error": { "message": "back again" } });
        hub.record("job-00", CWD, false, &notify("error", error));
        let revived = hub.snapshot("job-00");
        assert_eq!(revived["items"][0]["id"], "error-2");
        assert_eq!(revived["items"][0]["seq"], 2);
    }

    #[test]
    fn the_flush_thread_batches_a_burst_into_few_updates() {
        let hub = Arc::new(Hub::default());
        let seen: Arc<Mutex<Vec<Value>>> = Arc::default();
        let sink = Arc::clone(&seen);
        Hub::set_observer(&hub, Arc::new(move |update| guard(&sink).push(update)));
        for n in 0..50 {
            let delta = format!("{n} ");
            hub.record(
                "job-01",
                CWD,
                false,
                &notify(
                    "item/agentMessage/delta",
                    json!({ "itemId": "m", "delta": delta }),
                ),
            );
        }
        let deadline = Instant::now() + Duration::from_secs(5);
        while guard(&seen).is_empty() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        thread::sleep(FLUSH_EVERY * 3);
        let seen = guard(&seen);
        assert!(
            !seen.is_empty() && seen.len() <= 3,
            "{} updates",
            seen.len()
        );
        let last = seen.last().cloned().unwrap_or_default();
        assert_eq!(last["jobId"], "job-01");
        assert!(last["items"][0]["text"]
            .as_str()
            .is_some_and(|text| text.ends_with("49 ")));
    }

    #[test]
    fn the_core_serves_and_emits_the_activity_its_workers_recorded() {
        let core = super::super::Core::default();
        let emitted: Arc<Mutex<Vec<Value>>> = Arc::default();
        let sink = Arc::clone(&emitted);
        core.set_activity_observer(Arc::new(move |update| guard(&sink).push(update)));
        core.activity.record(
            "job-01",
            CWD,
            false,
            &notify("turn/started", json!({ "turn": { "id": "t1" } })),
        );
        let served = core.job_activity("job-01");
        assert_eq!(served["jobId"], "job-01");
        assert_eq!(served["items"][0]["text"], "Turn started");
        assert_eq!(
            core.job_activity("job-02"),
            json!({ "jobId": "job-02", "items": [] })
        );

        let deadline = Instant::now() + Duration::from_secs(5);
        while guard(&emitted).is_empty() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert_eq!(guard(&emitted).first(), Some(&served));
    }

    #[test]
    fn command_output_loses_terminal_escapes_and_carriage_returns() {
        assert_eq!(clean_output("\u{1b}[32mok\u{1b}[0m\r\nnext"), "ok\nnext");
        assert_eq!(clean_output("\u{1b}]0;title\u{7}done"), "done");
        assert_eq!(clean_output("50%\r100%"), "50%\n100%");
        assert_eq!(clean_output("line\r"), "line\r");
        assert_eq!(clean_output("half\u{1b}[3"), "half\u{1b}[3");
        assert_eq!(
            clean_output(&format!("{}2mgreen", clean_output("half\u{1b}[3"))),
            "halfgreen"
        );
        assert_eq!(clean_output("a\u{1b}ébc"), "aébc");
    }

    #[test]
    fn a_wrapped_shell_command_is_shown_as_the_script_it_runs() {
        assert_eq!(
            display_command(
                r#""C:\\Program Files\\PowerShell\\7\\pwsh.exe" -Command 'cargo test'"#,
                None
            ),
            "cargo test"
        );
        assert_eq!(
            display_command(
                r#"powershell.exe -NoProfile -Command "Set-Content -Path a.txt -Value 'x'""#,
                None
            ),
            "Set-Content -Path a.txt -Value 'x'"
        );
        assert_eq!(
            display_command(r#"/bin/bash -lc "echo \"hi\" && ls""#, None),
            r#"echo "hi" && ls"#
        );
        assert_eq!(display_command("cmd.exe /c dir /b", None), "dir /b");
        assert_eq!(display_command("cargo build", None), "cargo build");
        assert_eq!(
            display_command(
                r"C:\tools\run.exe --flag",
                Some(&json!([{ "type": "unknown", "command": "run --flag" }]))
            ),
            "run --flag"
        );
        assert_eq!(
            display_command("bash -lc 'it'\"'\"'s'", None),
            "'it'\"'\"'s'"
        );
    }

    #[test]
    fn paths_inside_the_worker_folder_are_shown_relative_to_it() {
        assert_eq!(relative_path(r"D:\work\app\src\a.ts", CWD), r"src\a.ts");
        assert_eq!(relative_path("d:/WORK/app/src/a.ts", CWD), "src/a.ts");
        assert_eq!(
            relative_path(r"D:\work\application\a.ts", CWD),
            r"D:\work\application\a.ts"
        );
        assert_eq!(
            relative_path("/home/me/app/lib.rs", "/home/me/app/"),
            "lib.rs"
        );
        assert_eq!(relative_path("README.md", CWD), "README.md");
    }
}
