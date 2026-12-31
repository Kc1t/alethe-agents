use std::collections::{HashMap, VecDeque};
use std::sync::{Arc, Condvar, Mutex, PoisonError};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::{guard, now_ms, Backend, Observer};
use antigravity::record_antigravity;
use claude::record_claude;
use codex::record_codex;
use opencode::record_opencode;
use text::{keep_head, keep_tail};

mod antigravity;
mod claude;
mod codex;
mod opencode;
mod retention;
mod text;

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
    pub(super) fn record(&self, job_id: &str, cwd: &str, backend: Backend, message: &Value) {
        let now = now_ms();
        let recorder = match backend {
            Backend::Codex => record_codex,
            Backend::Claude => record_claude,
            Backend::OpenCode => record_opencode,
            Backend::Antigravity => record_antigravity,
        };
        self.change(job_id, |activity| recorder(activity, message, cwd, now));
    }

    /// Something Alethe itself found out about the worker, not a message from it.
    pub fn note(&self, job_id: &str, text: &str) {
        let now = now_ms();
        self.change(job_id, |activity| {
            activity.push("status", Kind::Status, now, |item| {
                item.text = text.to_string();
            });
        });
    }

    fn change(&self, job_id: &str, change: impl FnOnce(&mut Activity)) {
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
        change(activity);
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

#[cfg(test)]
mod tests;
