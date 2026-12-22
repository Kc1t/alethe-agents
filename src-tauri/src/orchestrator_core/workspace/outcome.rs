//! How an agent's turn ended, the report it writes, and the lines Alethe adds or types about them.

use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

const REPORT_CHARACTERS: usize = 2_000;
const NAME_CHARACTERS: usize = 60;
/// How the line under a message one agent sends another begins. Titles leave it out by this text.
const SIGNATURE_OPENING: &str = "\n\n[Sent through Alethe by ";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Outcome {
    Done,
    Question,
    Blocked,
    TurnOver,
    NeedsPerson,
    Stopped,
    Closed,
    Unreachable,
}

impl Outcome {
    const ALL: [Self; 8] = [
        Self::Done,
        Self::Question,
        Self::Blocked,
        Self::TurnOver,
        Self::NeedsPerson,
        Self::Stopped,
        Self::Closed,
        Self::Unreachable,
    ];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Done => "done",
            Self::Question => "question",
            Self::Blocked => "blocked",
            Self::TurnOver => "turn_over",
            Self::NeedsPerson => "needs_person",
            Self::Stopped => "stopped",
            Self::Closed => "closed",
            Self::Unreachable => "unreachable",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL
            .into_iter()
            .find(|outcome| outcome.as_str() == name)
    }

    fn phrase(self) -> &'static str {
        match self {
            Self::Done => "is done",
            Self::Question => "has a question for you",
            Self::Blocked => "is blocked",
            Self::TurnOver => "ended its turn",
            Self::NeedsPerson => "is waiting for the person's answer",
            Self::Stopped => "stopped running",
            Self::Closed => "was closed",
            Self::Unreachable => "cannot be reached",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum ReportStatus {
    Working,
    Done,
    Question,
    Blocked,
}

impl ReportStatus {
    pub const ALL: [Self; 4] = [Self::Working, Self::Done, Self::Question, Self::Blocked];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Working => "working",
            Self::Done => "done",
            Self::Question => "question",
            Self::Blocked => "blocked",
        }
    }

    pub fn named(name: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|status| status.as_str() == name)
    }
}

/// Where an agent said it stands.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct AgentReport {
    status: ReportStatus,
    text: String,
    at: String,
}

impl AgentReport {
    pub(super) fn new(status: ReportStatus, text: &str) -> Self {
        let seconds = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_secs())
            .unwrap_or_default();
        Self {
            status,
            text: text.chars().take(REPORT_CHARACTERS).collect(),
            at: iso8601(seconds),
        }
    }

    /// `None` for one that says it is still working.
    pub(super) fn outcome(&self) -> Option<Outcome> {
        Outcome::named(self.status.as_str())
    }

    pub(super) fn to_json(&self) -> Value {
        json!({ "status": self.status.as_str(), "text": self.text, "at": self.at })
    }
}

/// Seconds since 1970 as `2026-01-02T03:04:05Z`.
pub(super) fn iso8601(seconds: u64) -> String {
    let (days, rest) = (seconds / 86_400, seconds % 86_400);
    // Years are counted from March, so that a leap day is the last day of one. An era is 400 years.
    let shifted = days + 719_468;
    let (era, day_of_era) = (shifted / 146_097, shifted % 146_097);
    let year_of_era =
        (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let month_from_march = (5 * day_of_year + 2) / 153;
    let day = day_of_year - (153 * month_from_march + 2) / 5 + 1;
    let month = (month_from_march + 2) % 12 + 1;
    let year = era * 400 + year_of_era + u64::from(month <= 2);
    let (hour, minute, second) = (rest / 3_600, rest / 60 % 60, rest % 60);
    format!("{year:04}-{month:02}-{day:02}T{hour:02}:{minute:02}:{second:02}Z")
}

/// What Alethe types into a planner's terminal. It never carries text another agent wrote: only
/// places, ids and outcomes, one agent on each line.
pub(super) fn notice<'a>(news: impl IntoIterator<Item = (&'a str, &'a str, Outcome)>) -> String {
    let mut lines = vec![
        "[Automatic notice from Alethe, not typed by the person] News from agents you put to work:"
            .to_string(),
    ];
    for (place, terminal, outcome) in news {
        // An id from a linked computer is text that computer chose.
        let terminal = one_line(terminal);
        lines.push(format!(
            "- the agent in {place} ({terminal}) {}",
            outcome.phrase()
        ));
    }
    lines.push("Call alethe_wait to read it, then carry on.".to_string());
    lines.join("\n")
}

/// Tells the agent who reads a message where it came from, and to say how its turn ends.
pub(super) fn signed(message: &str, sender: &str) -> String {
    format!(
        "{message}{SIGNATURE_OPENING}{sender}, on the person's behalf. Before you end your turn, \
         call the alethe_report tool with done, question or blocked and a line or two; if you do \
         not have that tool, just end your turn. The answer to a question arrives as your next \
         message.]"
    )
}

/// The message without that line, for a title made from it.
pub fn without_signature(message: &str) -> &str {
    message
        .split_once(SIGNATURE_OPENING)
        .map_or(message, |(text, _)| text)
}

/// A name cut to what fits a line, with nothing in it that could start another one.
pub(super) fn one_line(name: &str) -> String {
    name.chars()
        .map(|letter| match letter {
            '\u{2028}' | '\u{2029}' => ' ',
            other if other.is_control() => ' ',
            other => other,
        })
        .take(NAME_CHARACTERS)
        .collect()
}
