use alethe_proto::model::{Approval, Decision, ItemBody, StepState};

use super::*;

#[test]
fn ordinals_grow_and_older_ranges_sort_below() {
    let mut timeline = Timeline::default();
    let mut out = Vec::new();
    timeline.user_message("u1", None, 1_000, "hello", 0, &mut out);
    timeline.agent_text("a1", None, 1_200, "hi", &mut out);
    let first = timeline.first_ordinal().unwrap();
    let mut older = Timeline::default();
    older.user_message("u0", None, 10, "earlier", 0, &mut Vec::new());
    assert!(older.first_ordinal().unwrap() < first);
    timeline.prepend(older);
    let ids: Vec<&str> = timeline.items().map(|item| item.id.as_str()).collect();
    assert_eq!(ids, ["u0", "u1", "a1"]);
    let ordinals: Vec<u64> = timeline.items().map(|item| item.ordinal).collect();
    assert!(ordinals.windows(2).all(|pair| pair[0] < pair[1]));
}

#[test]
fn a_hook_item_and_the_next_line_keep_ordinals_growing() {
    let mut timeline = Timeline::default();
    let mut out = Vec::new();
    timeline.agent_text("a1", None, 500, "one", &mut out);
    let approval = Approval {
        approval_id: "h1".into(),
        title: "Run".into(),
        command: "ls".into(),
        explanation: String::new(),
        chips: Vec::new(),
        change: None,
        decision: None,
    };
    timeline.approval("approval:h1", None, 500, approval, &mut out);
    timeline.agent_text("a2", None, 520, "two", &mut out);
    let ordinals: Vec<u64> = timeline.items().map(|item| item.ordinal).collect();
    assert!(ordinals.windows(2).all(|pair| pair[0] < pair[1]));
    assert!(timeline.has_pending_approval());
    timeline.approval_settled("approval:h1", Some(Decision::Deny), &mut out);
    assert!(!timeline.has_pending_approval());
}

#[test]
fn tool_calls_in_a_row_share_one_group() {
    let mut timeline = Timeline::default();
    let mut out = Vec::new();
    timeline.tool_started("t1", None, 10, "Read a.rs".into(), &mut out);
    timeline.tool_started("t2", None, 20, "Read b.rs".into(), &mut out);
    timeline.tool_finished("t1", true, None, &mut out);
    timeline.tool_finished("t2", false, Some("boom".into()), &mut out);
    assert_eq!(timeline.len(), 1);
    let Some(ItemBody::Steps(steps)) = timeline.items().next().map(|item| &item.body) else {
        panic!("a steps item");
    };
    assert_eq!(steps.steps.len(), 2);
    assert_eq!(steps.steps[1].state, StepState::Failed);
    assert_eq!(steps.title, "2 steps, 1 failed");
    timeline.agent_text("a", None, 30, "done", &mut out);
    timeline.tool_started("t3", None, 40, "Bash".into(), &mut out);
    assert_eq!(timeline.len(), 3);
}

#[test]
fn trimming_keeps_whole_lines_and_reports_older_items() {
    let mut timeline = Timeline::default();
    let mut out = Vec::new();
    for n in 0..(MAX_ITEMS as u64 + 5) {
        timeline.agent_text(&format!("a{n}"), None, n * 10, "x", &mut out);
    }
    timeline.trim();
    assert_eq!(timeline.len(), MAX_ITEMS);
    assert!(timeline.has_older);
    assert_eq!(timeline.items().next().unwrap().id, "a5");
}

#[test]
fn texts_are_cut_at_character_boundaries() {
    let long = "ã".repeat(MAX_TEXT_BYTES);
    let cut = cut_text(&long);
    assert!(cut.len() <= MAX_TEXT_BYTES);
    assert!(cut.chars().all(|c| c == 'ã'));
    assert_eq!(clip("abcdef", 4), "abc…");
    assert_eq!(one_line("\n  first line\nsecond"), "first line");
}
