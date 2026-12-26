//! One session's timeline as contract v2 items. The transcript mappers and the permission holds
//! change it only through these methods, and each one returns the wire change it made, so the
//! model and what phones see never drift apart.

use std::collections::HashMap;

use alethe_proto::model::{
    DiffStat, ItemBody, Progress, Step, StepState, TimelineChange, TimelineItem, Upsert,
};

mod ops;
#[cfg(test)]
mod tests;

/// Items kept in memory per session. Older ones are read again from the transcript on demand.
pub(crate) const MAX_ITEMS: usize = 2000;
/// Steps in one group before a new group starts, so one item never grows without bound.
const MAX_STEPS_PER_GROUP: usize = 40;
/// User and agent texts keep this many bytes, like the host's own limit.
const MAX_TEXT_BYTES: usize = 256 * 1024;
const PREVIEW_CHARS: usize = 140;
/// Ordinal room per transcript line: `offset << 4`, so items read from an older part of the file
/// always sort below the ones already in memory.
const ORDINAL_SHIFT: u32 = 4;

/// Where a session's agent is in its turn, as the transcript tells it.
#[derive(Debug, Clone, PartialEq, Eq, Default)]
pub(crate) enum Phase {
    /// Nothing read yet.
    #[default]
    Unknown,
    Working,
    /// The turn ended and the agent waits for the next message.
    Idle,
    /// The person interrupted the turn.
    Interrupted,
    Failed(String),
}

pub(crate) struct Entry {
    pub(crate) item: TimelineItem,
    /// Start of the transcript line the item came from. Items from a hook take the read offset.
    pub(crate) offset: u64,
}

#[derive(Clone)]
struct StepSlot {
    group: String,
    index: usize,
}

/// A question set as asked: one tool call with up to four questions.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct QuestionSet {
    /// The tool call id, which is also the set id.
    pub(crate) id: String,
    /// Item ids in order, one per question.
    pub(crate) items: Vec<String>,
    pub(crate) questions: Vec<AskedQuestion>,
    pub(crate) answered: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct AskedQuestion {
    /// A short header for the question, possibly empty.
    pub(crate) title: String,
    /// The text Claude keys its answers by.
    pub(crate) prompt: String,
    pub(crate) labels: Vec<String>,
    pub(crate) multiple: bool,
}

pub(crate) struct Timeline {
    entries: Vec<Entry>,
    index: HashMap<String, usize>,
    last_ordinal: u64,
    open_steps: Option<String>,
    steps: HashMap<String, StepSlot>,
    questions: HashMap<String, QuestionSet>,
    /// Approval item ids still waiting for a decision.
    pending_approvals: Vec<String>,
    pub(crate) phase: Phase,
    /// When the current or last run began: a turn that started while the agent was not working.
    /// Unknown when that start is not in what was read.
    pub(crate) run_started_at: Option<u64>,
    /// When the last turn ended, while no turn runs.
    pub(crate) finished_at: Option<u64>,
    /// The plan of the current run, as the agent last wrote it.
    pub(crate) progress: Option<Progress>,
    pub(crate) preview: String,
    pub(crate) updated_at: u64,
    pub(crate) title: Option<String>,
    /// The git branch the agent reported working on.
    pub(crate) branch: Option<String>,
    pub(crate) diff: DiffStat,
    /// Older items exist before the first entry (in the transcript or dropped from memory).
    pub(crate) has_older: bool,
}

impl Default for Timeline {
    fn default() -> Self {
        Timeline {
            entries: Vec::new(),
            index: HashMap::new(),
            last_ordinal: 0,
            open_steps: None,
            steps: HashMap::new(),
            questions: HashMap::new(),
            pending_approvals: Vec::new(),
            phase: Phase::default(),
            run_started_at: None,
            finished_at: None,
            progress: None,
            preview: String::new(),
            updated_at: 0,
            title: None,
            branch: None,
            diff: DiffStat {
                added: 0,
                removed: 0,
            },
            has_older: false,
        }
    }
}

impl Timeline {
    #[cfg(test)]
    pub(crate) fn items(&self) -> impl DoubleEndedIterator<Item = &TimelineItem> + '_ {
        self.entries.iter().map(|entry| &entry.item)
    }

    pub(crate) fn len(&self) -> usize {
        self.entries.len()
    }

    /// Start of the oldest line still in memory, if any.
    pub(crate) fn first_offset(&self) -> Option<u64> {
        self.entries.first().map(|entry| entry.offset)
    }

    pub(crate) fn first_ordinal(&self) -> Option<u64> {
        self.entries.first().map(|entry| entry.item.ordinal)
    }

    pub(crate) fn item(&self, id: &str) -> Option<&TimelineItem> {
        self.index
            .get(id)
            .map(|position| &self.entries[*position].item)
    }

    pub(crate) fn question_set(&self, set: &str) -> Option<&QuestionSet> {
        self.questions.get(set)
    }

    /// The unanswered question set an item belongs to.
    pub(crate) fn question_set_of(&self, item_id: &str) -> Option<&QuestionSet> {
        self.questions
            .values()
            .find(|set| set.items.iter().any(|id| id == item_id))
    }

    /// Question sets nobody answered yet.
    pub(crate) fn pending_sets(&self) -> impl Iterator<Item = &QuestionSet> + '_ {
        self.questions.values().filter(|set| !set.answered)
    }

    /// The approval items still waiting, oldest first.
    pub(crate) fn pending_approvals(&self) -> &[String] {
        &self.pending_approvals
    }

    #[cfg(test)]
    pub(crate) fn has_pending_question(&self) -> bool {
        self.questions.values().any(|set| !set.answered)
    }

    pub(crate) fn has_pending_approval(&self) -> bool {
        !self.pending_approvals.is_empty()
    }

    /// The newest `limit` items, oldest first.
    pub(crate) fn newest(&self, limit: usize) -> Vec<TimelineItem> {
        let start = self.entries.len().saturating_sub(limit);
        self.entries[start..]
            .iter()
            .map(|entry| entry.item.clone())
            .collect()
    }

    /// Items with an ordinal below `before`, the newest `limit` of them, oldest first, and
    /// whether older ones remain in memory.
    pub(crate) fn before(&self, before: u64, limit: usize) -> (Vec<TimelineItem>, bool) {
        let end = self
            .entries
            .partition_point(|entry| entry.item.ordinal < before);
        let start = end.saturating_sub(limit);
        let items = self.entries[start..end]
            .iter()
            .map(|entry| entry.item.clone())
            .collect();
        (items, start > 0)
    }

    /// Puts items read from an older part of the transcript in front. Their ordinals come from
    /// lower offsets, so order holds; ids already present are skipped.
    pub(crate) fn prepend(&mut self, older: Timeline) {
        let mut merged: Vec<Entry> = older
            .entries
            .into_iter()
            .filter(|entry| !self.index.contains_key(&entry.item.id))
            .filter(|entry| {
                self.first_ordinal()
                    .is_none_or(|first| entry.item.ordinal < first)
            })
            .collect();
        merged.append(&mut self.entries);
        self.entries = merged;
        self.reindex();
    }

    /// Drops the oldest items past [`MAX_ITEMS`], whole lines at a time.
    pub(crate) fn trim(&mut self) {
        if self.entries.len() <= MAX_ITEMS {
            return;
        }
        let mut cut = self.entries.len() - MAX_ITEMS;
        let line = self.entries[cut - 1].offset;
        while cut < self.entries.len() && self.entries[cut].offset == line {
            cut += 1;
        }
        let dropped: Vec<String> = self.entries[..cut]
            .iter()
            .map(|entry| entry.item.id.clone())
            .collect();
        self.entries.drain(..cut);
        for id in &dropped {
            self.steps.retain(|_, slot| &slot.group != id);
            if self.open_steps.as_deref() == Some(id.as_str()) {
                self.open_steps = None;
            }
        }
        self.has_older = true;
        self.reindex();
    }

    fn reindex(&mut self) {
        self.index = self
            .entries
            .iter()
            .enumerate()
            .map(|(position, entry)| (entry.item.id.clone(), position))
            .collect();
    }

    fn next_ordinal(&mut self, offset: u64) -> u64 {
        let ordinal = (self.last_ordinal + 1).max(offset << ORDINAL_SHIFT);
        self.last_ordinal = ordinal;
        ordinal
    }

    /// Inserts or replaces an item. A new one gets the next ordinal; a known one keeps its own.
    fn put(&mut self, id: &str, at: Option<u64>, offset: u64, body: ItemBody) -> TimelineChange {
        if let Some(at) = at {
            self.updated_at = self.updated_at.max(at);
        }
        let item = match self.index.get(id) {
            Some(position) => {
                let entry = &mut self.entries[*position];
                entry.item.body = body;
                entry.item.clone()
            }
            None => {
                let item = TimelineItem {
                    id: id.to_owned(),
                    ordinal: self.next_ordinal(offset),
                    at,
                    body,
                };
                self.index.insert(id.to_owned(), self.entries.len());
                self.entries.push(Entry {
                    item: item.clone(),
                    offset,
                });
                item
            }
        };
        TimelineChange::Upsert(Upsert { item })
    }

    fn update(&mut self, id: &str, change: impl FnOnce(&mut ItemBody)) -> Option<TimelineChange> {
        let position = *self.index.get(id)?;
        let entry = &mut self.entries[position];
        change(&mut entry.item.body);
        Some(TimelineChange::Upsert(Upsert {
            item: entry.item.clone(),
        }))
    }
}

fn steps_title(steps: &[Step]) -> String {
    let running = steps
        .iter()
        .filter(|step| step.state == StepState::Running)
        .count();
    let failed = steps
        .iter()
        .filter(|step| step.state == StepState::Failed)
        .count();
    match (running, steps.len(), failed) {
        (0, 1, 0) => "1 step".to_owned(),
        (0, total, 0) => format!("{total} steps"),
        (0, total, failed) => format!("{total} steps, {failed} failed"),
        _ => "Working".to_owned(),
    }
}

/// Cuts text to [`MAX_TEXT_BYTES`] at a character boundary.
pub(crate) fn cut_text(text: &str) -> String {
    if text.len() <= MAX_TEXT_BYTES {
        return text.to_owned();
    }
    let mut end = MAX_TEXT_BYTES;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    text[..end].to_owned()
}

/// The first non-empty line, cut to [`PREVIEW_CHARS`].
pub(crate) fn one_line(text: &str) -> String {
    let line = text
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("");
    clip(line, PREVIEW_CHARS)
}

/// Cuts to `max_chars` characters, with an ellipsis when cut.
pub(crate) fn clip(text: &str, max_chars: usize) -> String {
    if text.chars().count() <= max_chars {
        return text.to_owned();
    }
    let mut clipped: String = text.chars().take(max_chars.saturating_sub(1)).collect();
    clipped.push('…');
    clipped
}
