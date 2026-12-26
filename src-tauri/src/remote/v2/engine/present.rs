//! How a session looks from the phone: its state, its row in the session list (with what it
//! waits for and when its run started and finished), and the attention events its changes raise.

use alethe_proto::model::{
    Agent, Attention, AttentionKind, Failed, ItemBody, NeedKind, NeedsYou, Pending,
    PendingApproval, PendingQuestion, SessionState, SessionSummary, StateChange, TimelineChange,
};

use super::{Engine, Session};
use crate::remote::v2::desktop::AgentKind;
use crate::remote::v2::timeline::{clip, Phase};

/// Attention bodies are one short sentence.
const ATTENTION_BODY_CHARS: usize = 200;

impl Session {
    pub(super) fn state(&self) -> SessionState {
        let timeline = &self.timeline;
        if !self.alive {
            return match &timeline.phase {
                Phase::Failed(message) => failed(message),
                _ => SessionState::Stopped,
            };
        }
        if timeline.has_pending_approval() {
            return needs(NeedKind::Approval);
        }
        if timeline
            .pending_sets()
            .any(|set| !self.typed.contains(&set.id))
        {
            return needs(NeedKind::Question);
        }
        match &timeline.phase {
            Phase::Working => SessionState::Running,
            Phase::Idle | Phase::Unknown => SessionState::Done,
            Phase::Interrupted => SessionState::Stopped,
            Phase::Failed(message) => failed(message),
        }
    }

    pub(super) fn title(&self) -> String {
        self.timeline
            .title
            .clone()
            .filter(|title| !title.trim().is_empty())
            .unwrap_or_else(|| self.tab.name.clone())
    }

    /// The PTY started or exited.
    pub(super) fn set_alive(&mut self, alive: bool) {
        if alive != self.alive {
            self.exited_at = (!alive).then(crate::agents::provider_common::now_ms);
        }
        self.alive = alive;
    }

    /// When the session last finished: when its terminal exited, or else when its last turn
    /// ended, as the transcript tells.
    fn finished_at(&self) -> Option<u64> {
        match self.alive {
            true => self.timeline.finished_at,
            false => self.exited_at.or(self.timeline.finished_at),
        }
    }

    /// What the session waits for, oldest first: the open questions of sets not answered in the
    /// terminal yet, and the approvals held for a decision. `fallback_at` stands in for a missing
    /// time.
    fn pending(&self, fallback_at: u64) -> Vec<Pending> {
        let timeline = &self.timeline;
        let mut waiting: Vec<(u64, u64, Pending)> = Vec::new();
        let sets = timeline
            .pending_sets()
            .filter(|set| !self.typed.contains(&set.id));
        for set in sets {
            for (id, asked) in set.items.iter().zip(&set.questions) {
                let Some(item) = timeline.item(id) else {
                    continue;
                };
                let ItemBody::Question(question) = &item.body else {
                    continue;
                };
                if question.answered.is_some() {
                    continue;
                }
                let requested_at = item.at.unwrap_or(fallback_at);
                let pending = Pending::Question(PendingQuestion {
                    question_id: question.question_id.clone(),
                    title: asked.title.clone(),
                    prompt: question.prompt.clone(),
                    options: question.options.clone(),
                    multiple: question.multiple,
                    requested_at,
                });
                waiting.push((requested_at, item.ordinal, pending));
            }
        }
        for id in timeline.pending_approvals() {
            let Some(item) = timeline.item(id) else {
                continue;
            };
            let ItemBody::Approval(approval) = &item.body else {
                continue;
            };
            let requested_at = item.at.unwrap_or(fallback_at);
            let pending = Pending::Approval(PendingApproval {
                approval_id: approval.approval_id.clone(),
                title: approval.title.clone(),
                command: approval.command.clone(),
                explanation: approval.explanation.clone(),
                chips: approval.chips.clone(),
                requested_at,
            });
            waiting.push((requested_at, item.ordinal, pending));
        }
        waiting.sort_by_key(|(at, ordinal, _)| (*at, *ordinal));
        waiting.into_iter().map(|(_, _, pending)| pending).collect()
    }

    pub(super) fn summary(&self, state: SessionState) -> SessionSummary {
        let timeline = &self.timeline;
        let updated = timeline.updated_at.max(self.tab.last_used_at.unwrap_or(0));
        let updated_at = if updated == 0 { self.seen_at } else { updated };
        let diff = timeline.diff;
        let running = matches!(state, SessionState::Running | SessionState::NeedsYou(_));
        let finished = matches!(
            state,
            SessionState::Done | SessionState::Stopped | SessionState::Failed(_)
        );
        // A session whose terminal is gone waits for nothing.
        let pending = match self.alive {
            true => self.pending(updated_at),
            false => Vec::new(),
        };
        SessionSummary {
            id: self.id(),
            title: self.title(),
            agent: match self.tab.agent {
                AgentKind::Claude => Agent::Claude,
                AgentKind::Codex => Agent::Codex,
            },
            project: self.tab.project.clone(),
            branch: timeline.branch.clone(),
            state,
            preview: timeline.preview.clone(),
            updated_at,
            started_at: timeline.run_started_at,
            progress: timeline.progress.filter(|_| running),
            diff: (diff.added > 0 || diff.removed > 0).then_some(diff),
            pending,
            finished_at: self.finished_at().filter(|_| finished),
        }
    }

    /// The attention a move from `previous` to `next` raises, if any.
    fn attention(&self, previous: &SessionState, next: &SessionState) -> Option<Attention> {
        let (kind, body, item) = match next {
            SessionState::NeedsYou(NeedsYou {
                kind: NeedKind::Question,
            }) if !is_need(previous, NeedKind::Question) => {
                let set = self
                    .timeline
                    .pending_sets()
                    .find(|set| !self.typed.contains(&set.id))?;
                let prompt = set
                    .questions
                    .first()
                    .map(|question| question.prompt.clone());
                (
                    AttentionKind::Question,
                    prompt.unwrap_or_default(),
                    set.items.first().cloned(),
                )
            }
            SessionState::NeedsYou(NeedsYou {
                kind: NeedKind::Approval,
            }) if !is_need(previous, NeedKind::Approval) => {
                let item = self.timeline.pending_approvals().last()?.clone();
                let body = match self.timeline.item(&item).map(|item| &item.body) {
                    Some(ItemBody::Approval(approval)) if !approval.command.is_empty() => {
                        format!("{}: {}", approval.title, approval.command)
                    }
                    Some(ItemBody::Approval(approval)) => approval.title.clone(),
                    _ => String::new(),
                };
                (AttentionKind::Approval, body, Some(item))
            }
            SessionState::Done if *previous == SessionState::Running => {
                (AttentionKind::Done, self.timeline.preview.clone(), None)
            }
            SessionState::Failed(failed) if !matches!(previous, SessionState::Failed(_)) => {
                (AttentionKind::Failed, failed.message.clone(), None)
            }
            _ => return None,
        };
        Some(Attention {
            id: nanoid::nanoid!(16),
            session: self.id(),
            kind,
            title: self.title(),
            body: clip(body.trim(), ATTENTION_BODY_CHARS),
            at: crate::agents::provider_common::now_ms(),
            item,
        })
    }
}

impl Engine {
    /// Pushes the session's state and list row when they changed. `announce` lets the change
    /// raise an attention event; loading history never does. Call with the state lock held.
    pub(super) fn publish(&self, session: &mut Session, announce: bool) {
        let Some(handle) = self.handle.get() else {
            return;
        };
        let state = session.state();
        if session.pushed_state.as_ref() != Some(&state) {
            let previous = session.pushed_state.replace(state.clone());
            let change = TimelineChange::State(StateChange {
                state: state.clone(),
            });
            handle.timeline_event(&session.id(), self.clock.next(), change);
            if let Some(previous) = previous.filter(|_| announce) {
                if let Some(attention) = session.attention(&previous, &state) {
                    handle.attention(attention);
                }
            }
        }
        let summary = session.summary(state);
        if session.pushed.as_ref() != Some(&summary) {
            handle.upsert_session(summary.clone());
            session.pushed = Some(summary);
        }
    }
}

fn needs(kind: NeedKind) -> SessionState {
    SessionState::NeedsYou(NeedsYou { kind })
}

fn is_need(state: &SessionState, kind: NeedKind) -> bool {
    matches!(state, SessionState::NeedsYou(need) if need.kind == kind)
}

fn failed(message: &str) -> SessionState {
    SessionState::Failed(Failed {
        message: message.to_owned(),
    })
}
