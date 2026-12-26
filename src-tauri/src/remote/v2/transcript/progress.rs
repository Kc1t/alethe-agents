//! The agent's plan as the phone's progress ("step 2 of 5"): Claude Code's `TodoWrite` list and
//! Codex's `update_plan` steps. Both mark each item `pending`, `in_progress` or `completed`. The
//! step is the item being worked on: the finished ones plus the one in progress.

use std::borrow::Cow;

use alethe_proto::model::Progress;
use serde::Deserialize;
use serde_json::value::RawValue;

const DONE: &str = "completed";
const WORKING: &str = "in_progress";

#[derive(Deserialize)]
struct Entry<'a> {
    #[serde(default, borrow)]
    status: Option<Cow<'a, str>>,
}

/// `TodoWrite` input: `{ todos: [{ content, status, activeForm }] }`.
#[derive(Deserialize)]
struct Todos<'a> {
    #[serde(default, borrow)]
    todos: Vec<Entry<'a>>,
}

/// `update_plan` arguments: `{ explanation?, plan: [{ step, status }] }`.
#[derive(Deserialize)]
struct Plan<'a> {
    #[serde(default, borrow)]
    plan: Vec<Entry<'a>>,
}

/// Claude Code's `TodoWrite` call. An empty list clears the progress.
pub(super) fn claude_todos(input: Option<&RawValue>) -> Option<Progress> {
    let todos: Todos<'_> = serde_json::from_str(input?.get()).ok()?;
    of(&todos.todos)
}

/// Codex's `update_plan` call.
pub(super) fn codex_plan(arguments: &str) -> Option<Progress> {
    let plan: Plan<'_> = serde_json::from_str(arguments).ok()?;
    of(&plan.plan)
}

fn of(entries: &[Entry<'_>]) -> Option<Progress> {
    let total = u32::try_from(entries.len())
        .ok()
        .filter(|total| *total > 0)?;
    let count = |status: &str| {
        entries
            .iter()
            .filter(|entry| entry.status.as_deref() == Some(status))
            .count() as u32
    };
    let step = (count(DONE) + count(WORKING).min(1)).min(total);
    Some(Progress { step, total })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(text: &str) -> Box<RawValue> {
        RawValue::from_string(text.to_owned()).unwrap()
    }

    #[test]
    fn the_step_is_the_item_being_worked_on() {
        let input = raw(r#"{"todos":[
                {"content":"Read","status":"completed","activeForm":"Reading"},
                {"content":"Fix","status":"in_progress","activeForm":"Fixing"},
                {"content":"Test","status":"pending","activeForm":"Testing"}]}"#);
        assert_eq!(
            claude_todos(Some(&input)),
            Some(Progress { step: 2, total: 3 })
        );
        let plan = r#"{"explanation":"x","plan":[
            {"step":"Read","status":"completed"},{"step":"Fix","status":"completed"},
            {"step":"Test","status":"pending"}]}"#;
        assert_eq!(codex_plan(plan), Some(Progress { step: 2, total: 3 }));
        let done = r#"{"plan":[{"step":"Read","status":"completed"}]}"#;
        assert_eq!(codex_plan(done), Some(Progress { step: 1, total: 1 }));
    }

    #[test]
    fn an_empty_or_unreadable_plan_gives_no_progress() {
        assert_eq!(claude_todos(Some(&raw(r#"{"todos":[]}"#))), None);
        assert_eq!(claude_todos(None), None);
        assert_eq!(codex_plan("not json"), None);
        assert_eq!(codex_plan(r#"{"plan":"soon"}"#), None);
    }
}
