//! What transcript lines and permission holds do to a timeline.

use alethe_proto::model::{
    Answered, Approval, Decision, FileChange, ItemBody, Progress, Question, Status, StatusKind,
    Step, StepState, Steps, TimelineChange,
};

use super::{
    cut_text, one_line, steps_title, Phase, QuestionSet, StepSlot, Timeline, MAX_STEPS_PER_GROUP,
};

impl Timeline {
    pub(crate) fn user_message(
        &mut self,
        id: &str,
        at: Option<u64>,
        offset: u64,
        text: &str,
        image_count: u32,
        out: &mut Vec<TimelineChange>,
    ) {
        self.open_steps = None;
        self.abandon_questions();
        self.work(at);
        let text = cut_text(text.trim());
        if self.preview.is_empty() {
            self.preview = one_line(&text);
        }
        if self.title.is_none() {
            self.title = Some(one_line(&text)).filter(|title| !title.is_empty());
        }
        let body = ItemBody::UserMessage(alethe_proto::model::UserMessage { text, image_count });
        out.push(self.put(id, at, offset, body));
    }

    pub(crate) fn agent_text(
        &mut self,
        id: &str,
        at: Option<u64>,
        offset: u64,
        text: &str,
        out: &mut Vec<TimelineChange>,
    ) {
        let text = cut_text(text.trim());
        if text.is_empty() {
            return;
        }
        self.open_steps = None;
        self.preview = one_line(&text);
        let body = ItemBody::AgentText(alethe_proto::model::AgentText {
            text,
            streaming: false,
        });
        out.push(self.put(id, at, offset, body));
    }

    /// A tool call starts. Calls in a row share one steps item.
    pub(crate) fn tool_started(
        &mut self,
        call: &str,
        at: Option<u64>,
        offset: u64,
        title: String,
        out: &mut Vec<TimelineChange>,
    ) {
        if self.steps.contains_key(call) {
            return;
        }
        // A call is no run's first line: with nothing read before it, the run began earlier.
        let start = at.filter(|_| self.phase != Phase::Unknown);
        self.work(start);
        let step = Step {
            title,
            detail: None,
            state: StepState::Running,
        };
        let group = self.open_steps.clone().filter(|group| {
            matches!(self.item(group).map(|item| &item.body),
                Some(ItemBody::Steps(steps)) if steps.steps.len() < MAX_STEPS_PER_GROUP)
        });
        let (group, index) = match group {
            Some(group) => {
                let mut index = 0;
                let change = self.update(&group, |body| {
                    if let ItemBody::Steps(steps) = body {
                        index = steps.steps.len();
                        steps.steps.push(step);
                        steps.title = steps_title(&steps.steps);
                    }
                });
                out.extend(change);
                (group, index)
            }
            None => {
                let group = format!("steps:{call}");
                let steps = vec![step];
                let body = ItemBody::Steps(Steps {
                    title: steps_title(&steps),
                    steps,
                });
                out.push(self.put(&group, at, offset, body));
                self.open_steps = Some(group.clone());
                (group, 0)
            }
        };
        self.steps
            .insert(call.to_owned(), StepSlot { group, index });
    }

    /// A tool call ended. Unknown calls (started before what is in memory) are ignored.
    pub(crate) fn tool_finished(
        &mut self,
        call: &str,
        ok: bool,
        detail: Option<String>,
        out: &mut Vec<TimelineChange>,
    ) {
        let Some(slot) = self.steps.get(call).cloned() else {
            return;
        };
        let change = self.update(&slot.group, |body| {
            if let ItemBody::Steps(steps) = body {
                if let Some(step) = steps.steps.get_mut(slot.index) {
                    step.state = if ok {
                        StepState::Done
                    } else {
                        StepState::Failed
                    };
                    step.detail = detail.or(step.detail.take());
                }
                steps.title = steps_title(&steps.steps);
            }
        });
        out.extend(change);
    }

    /// Marks every running step done: the turn ended, so nothing it started still runs.
    fn settle_steps(&mut self, state: StepState, out: &mut Vec<TimelineChange>) {
        let groups: Vec<String> = self
            .entries
            .iter()
            .filter(|entry| {
                matches!(&entry.item.body, ItemBody::Steps(steps)
                if steps.steps.iter().any(|step| step.state == StepState::Running))
            })
            .map(|entry| entry.item.id.clone())
            .collect();
        for group in groups {
            let change = self.update(&group, |body| {
                if let ItemBody::Steps(steps) = body {
                    for step in &mut steps.steps {
                        if step.state == StepState::Running {
                            step.state = state.clone();
                        }
                    }
                    steps.title = steps_title(&steps.steps);
                }
            });
            out.extend(change);
        }
        self.open_steps = None;
    }

    pub(crate) fn file_change(
        &mut self,
        id: &str,
        at: Option<u64>,
        offset: u64,
        change: FileChange,
        out: &mut Vec<TimelineChange>,
    ) {
        if !self.index.contains_key(id) {
            self.diff.added += change.added;
            self.diff.removed += change.removed;
        }
        // Later calls start a new group below the change, so the timeline reads in order.
        self.open_steps = None;
        out.push(self.put(id, at, offset, ItemBody::FileChange(change)));
    }

    pub(crate) fn ask(
        &mut self,
        set: QuestionSet,
        at: Option<u64>,
        offset: u64,
        details: Vec<Question>,
        out: &mut Vec<TimelineChange>,
    ) {
        if self.questions.contains_key(&set.id) {
            return;
        }
        self.open_steps = None;
        for (id, question) in set.items.iter().zip(details) {
            out.push(self.put(id, at, offset, ItemBody::Question(question)));
        }
        if let Some(first) = set.questions.first() {
            self.preview = one_line(&first.prompt);
        }
        self.questions.insert(set.id.clone(), set);
    }

    /// Records the answers of a set; `answers` holds one entry per question, in order.
    pub(crate) fn answered(
        &mut self,
        set: &str,
        answers: &[Answered],
        out: &mut Vec<TimelineChange>,
    ) {
        let Some(entry) = self.questions.get_mut(set) else {
            return;
        };
        if entry.answered {
            return;
        }
        entry.answered = true;
        let items = entry.items.clone();
        for (index, id) in items.iter().enumerate() {
            let answer = answers.get(index).cloned().unwrap_or(Answered {
                option_ids: Vec::new(),
                text: None,
            });
            let change = self.update(id, |body| {
                if let ItemBody::Question(question) = body {
                    question.answered = Some(answer);
                }
            });
            out.extend(change);
        }
    }

    /// Records one question's answer before the whole set is sent.
    pub(crate) fn answer_one(
        &mut self,
        item: &str,
        answer: Answered,
        out: &mut Vec<TimelineChange>,
    ) {
        let change = self.update(item, |body| {
            if let ItemBody::Question(question) = body {
                question.answered = Some(answer);
            }
        });
        out.extend(change);
    }

    pub(crate) fn approval(
        &mut self,
        id: &str,
        at: Option<u64>,
        offset: u64,
        approval: Approval,
        out: &mut Vec<TimelineChange>,
    ) {
        if self.index.contains_key(id) {
            return;
        }
        self.open_steps = None;
        self.preview = one_line(&approval.title);
        self.pending_approvals.push(id.to_owned());
        out.push(self.put(id, at, offset, ItemBody::Approval(approval)));
    }

    /// Settles an approval. `None` means it moved back to the computer's own prompt.
    pub(crate) fn approval_settled(
        &mut self,
        id: &str,
        decision: Option<Decision>,
        out: &mut Vec<TimelineChange>,
    ) {
        let before = self.pending_approvals.len();
        self.pending_approvals.retain(|pending| pending != id);
        if self.pending_approvals.len() == before {
            return;
        }
        let change = self.update(id, |body| {
            if let ItemBody::Approval(approval) = body {
                match decision {
                    Some(decision) => approval.decision = Some(decision),
                    None => {
                        approval.chips.push("Answer on the computer".to_owned());
                    }
                }
            }
        });
        out.extend(change);
    }

    pub(crate) fn status(
        &mut self,
        id: &str,
        at: Option<u64>,
        offset: u64,
        text: &str,
        kind: StatusKind,
        out: &mut Vec<TimelineChange>,
    ) {
        self.open_steps = None;
        let body = ItemBody::Status(Status {
            text: text.to_owned(),
            kind,
        });
        out.push(self.put(id, at, offset, body));
    }

    /// The agent works. When it was not working already a run begins, at `start` when known,
    /// and the last run's end and plan no longer hold.
    pub(crate) fn work(&mut self, start: Option<u64>) {
        if self.phase != Phase::Working {
            self.run_started_at = start;
            self.finished_at = None;
            self.progress = None;
        }
        self.phase = Phase::Working;
    }

    /// The agent wrote its plan, which it does only while it works.
    pub(crate) fn planned(&mut self, at: Option<u64>, progress: Option<Progress>) {
        let start = at.filter(|_| self.phase != Phase::Unknown);
        self.work(start);
        self.progress = progress;
    }

    /// The turn ended in `phase`, at `at` (or with the last line read when the end has no time).
    /// Running steps end with it.
    pub(crate) fn turn_ended(
        &mut self,
        phase: Phase,
        at: Option<u64>,
        out: &mut Vec<TimelineChange>,
    ) {
        let state = match phase {
            Phase::Idle => StepState::Done,
            _ => StepState::Failed,
        };
        self.settle_steps(state, out);
        self.abandon_questions();
        self.phase = phase;
        self.finished_at = at.or((self.updated_at > 0).then_some(self.updated_at));
    }

    /// A new turn, or the end of one, leaves no question open: it was answered at the computer
    /// or dropped.
    fn abandon_questions(&mut self) {
        for set in self.questions.values_mut() {
            set.answered = true;
        }
    }

    /// Unfinished steps of a historical range are marked done: the session went on past them.
    pub(crate) fn close_history(&mut self) {
        let mut ignored = Vec::new();
        self.settle_steps(StepState::Done, &mut ignored);
    }
}
