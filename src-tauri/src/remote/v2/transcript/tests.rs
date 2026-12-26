use std::io::Write;
use std::path::PathBuf;

use alethe_proto::model::{
    ItemBody, Progress, StatusKind, StepState, TimelineChange, TimelineItem,
};

use super::{
    parse_time, read_before, Format, Mapper, Outcome, Tail, INITIAL_TAIL_BYTES, MAX_LINE_BYTES,
};
use crate::remote::v2::timeline::{Phase, Timeline};

/// Real-format transcripts: the record shapes Claude Code 2.1 and Codex 0.179 (and an older
/// Codex) write, with made-up content.
const CLAUDE: &str = include_str!("fixtures/claude.jsonl");
const CODEX: &str = include_str!("fixtures/codex.jsonl");
const CODEX_LEGACY: &str = include_str!("fixtures/codex_legacy.jsonl");
const CWD: &str = "/work/app";

fn map(format: Format, text: &str) -> (Timeline, Vec<TimelineChange>) {
    let mut mapper = Mapper::new(format, CWD);
    let mut timeline = Timeline::default();
    let mut out = Vec::new();
    let mut offset = 0;
    for line in text.split_inclusive('\n') {
        let bytes = line.trim_end_matches('\n').as_bytes();
        mapper.apply(&mut timeline, offset, bytes, &mut out);
        offset += line.len() as u64;
    }
    (timeline, out)
}

fn kind(item: &TimelineItem) -> &'static str {
    match &item.body {
        ItemBody::UserMessage(_) => "user",
        ItemBody::AgentText(_) => "agent",
        ItemBody::Steps(_) => "steps",
        ItemBody::FileChange(_) => "file",
        ItemBody::Question(_) => "question",
        ItemBody::Approval(_) => "approval",
        ItemBody::Status(_) => "status",
        ItemBody::Unknown(_) => "unknown",
    }
}

fn shape(timeline: &Timeline) -> Vec<(String, &'static str)> {
    timeline
        .items()
        .map(|item| (item.id.clone(), kind(item)))
        .collect()
}

fn find<'a>(timeline: &'a Timeline, id: &str) -> &'a ItemBody {
    &timeline
        .item(id)
        .unwrap_or_else(|| panic!("no item {id}"))
        .body
}

fn temp_path(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-v2-tail-{}", nanoid::nanoid!(10)));
    std::fs::create_dir_all(&dir).unwrap();
    dir.join(name)
}

fn append(path: &PathBuf, bytes: &[u8]) {
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(path)
        .unwrap();
    file.write_all(bytes).unwrap();
}

fn read_all(tail: &mut Tail) -> Vec<(u64, Vec<u8>)> {
    let mut lines = Vec::new();
    loop {
        let outcome = tail
            .read_new(|offset, line| lines.push((offset, line.to_vec())))
            .unwrap();
        if outcome != Outcome::More {
            return lines;
        }
    }
}

#[test]
fn a_claude_transcript_maps_to_contract_items() {
    let (timeline, _) = map(Format::Claude, CLAUDE);
    let expected: Vec<(String, &str)> = [
        ("u-1", "user"),
        ("a-2", "agent"),
        ("steps:toolu_read", "steps"),
        ("file:toolu_edit", "file"),
        ("steps:toolu_bash", "steps"),
        ("q:toolu_ask:0", "question"),
        ("q:toolu_ask:1", "question"),
        ("steps:toolu_write", "steps"),
        ("file:toolu_write", "file"),
        ("a-8", "agent"),
        ("u-cmd", "status"),
        ("sys-2", "status"),
        ("u-7", "user"),
        ("steps:toolu_lint", "steps"),
        ("u-int", "status"),
    ]
    .iter()
    .map(|(id, kind)| (id.to_string(), *kind))
    .collect();
    assert_eq!(shape(&timeline), expected);

    let ItemBody::Steps(read) = find(&timeline, "steps:toolu_read") else {
        panic!("steps");
    };
    let titles: Vec<&str> = read.steps.iter().map(|step| step.title.as_str()).collect();
    assert_eq!(titles, ["Read src/lib.rs", "Edit src/lib.rs"]);
    assert!(read.steps.iter().all(|step| step.state == StepState::Done));
    assert_eq!(read.title, "2 steps");

    let ItemBody::FileChange(edit) = find(&timeline, "file:toolu_edit") else {
        panic!("file change");
    };
    assert_eq!(
        (edit.path.as_str(), edit.added, edit.removed),
        ("src/lib.rs", 1, 1)
    );
    assert_eq!(edit.lines[0].to_string(), "@@ -1,3 +1,3 @@");
    assert_eq!(edit.lines[2].to_string(), "-    a - b");

    let ItemBody::Steps(bash) = find(&timeline, "steps:toolu_bash") else {
        panic!("steps");
    };
    assert_eq!(bash.steps[0].title, "cargo test --lib");
    assert_eq!(bash.steps[0].state, StepState::Failed);
    assert!(bash.steps[0]
        .detail
        .as_deref()
        .unwrap()
        .contains("test failed"));

    let ItemBody::Question(fix) = find(&timeline, "q:toolu_ask:0") else {
        panic!("question");
    };
    assert_eq!(fix.prompt, "Which fix should I keep?");
    assert!(fix.options[0].recommended);
    assert_eq!(fix.answered.as_ref().unwrap().option_ids, ["0"]);
    let ItemBody::Question(checks) = find(&timeline, "q:toolu_ask:1") else {
        panic!("question");
    };
    assert!(checks.multiple);
    assert_eq!(checks.answered.as_ref().unwrap().option_ids, ["0", "1"]);
    assert!(!timeline.has_pending_question());

    let ItemBody::FileChange(write) = find(&timeline, "file:toolu_write") else {
        panic!("file change");
    };
    assert_eq!(
        (write.path.as_str(), write.added, write.removed),
        ("NOTES.md", 2, 0)
    );

    let ItemBody::Status(command) = find(&timeline, "u-cmd") else {
        panic!("status");
    };
    assert_eq!(command.text, "/compact keep the plan");
    let ItemBody::UserMessage(second) = find(&timeline, "u-7") else {
        panic!("user message");
    };
    assert_eq!(
        (second.text.as_str(), second.image_count),
        ("Now run the linter", 1)
    );
    let ItemBody::Steps(lint) = find(&timeline, "steps:toolu_lint") else {
        panic!("steps");
    };
    assert_eq!(lint.steps[0].title, "lint: run checks");
    assert_eq!(
        lint.steps[0].state,
        StepState::Failed,
        "the interrupt ends it"
    );
    let ItemBody::Status(interrupted) = find(&timeline, "u-int") else {
        panic!("status");
    };
    assert_eq!(interrupted.kind, StatusKind::Warning);

    assert_eq!(timeline.phase, Phase::Interrupted);
    assert_eq!(timeline.title.as_deref(), Some("Fix the add test"));
    assert_eq!(timeline.preview, "Fixed: `add` now adds.");
    assert_eq!((timeline.diff.added, timeline.diff.removed), (3, 1));
    assert!(timeline.updated_at >= 1_766_570_400_000);
}

#[test]
fn hidden_records_never_become_items() {
    let (timeline, _) = map(Format::Claude, CLAUDE);
    for hidden in ["u-meta", "u-out", "side-1", "a-1", "att-1", "u-2", "sys-1"] {
        assert!(
            timeline.item(hidden).is_none(),
            "{hidden} should stay hidden"
        );
    }
}

#[test]
fn ordinals_follow_the_file() {
    let (timeline, _) = map(Format::Claude, CLAUDE);
    let ordinals: Vec<u64> = timeline.items().map(|item| item.ordinal).collect();
    assert!(ordinals.windows(2).all(|pair| pair[0] < pair[1]));
}

#[test]
fn a_codex_rollout_maps_to_contract_items() {
    let (timeline, _) = map(Format::Codex, CODEX);
    let ids: Vec<(String, &str)> = shape(&timeline);
    let expected = [
        ("um-1", "user"),
        ("steps:call_ls", "steps"),
        ("fc-1:0", "file"),
        ("fc-1:1", "file"),
        ("steps:call_test", "steps"),
        ("q:call_q:0", "question"),
        ("am-q", "agent"),
        ("steps:mcp_1", "steps"),
        ("am-final", "agent"),
        ("um-2", "user"),
    ];
    for (position, (id, kind)) in expected.iter().enumerate() {
        assert_eq!((ids[position].0.as_str(), ids[position].1), (*id, *kind));
    }
    assert_eq!(ids.len(), expected.len() + 1);
    assert_eq!(ids.last().unwrap().1, "status");

    let ItemBody::UserMessage(first) = find(&timeline, "um-1") else {
        panic!("user message");
    };
    assert_eq!(first.image_count, 1);
    let ItemBody::Steps(looked) = find(&timeline, "steps:call_ls") else {
        panic!("steps");
    };
    let titles: Vec<&str> = looked
        .steps
        .iter()
        .map(|step| step.title.as_str())
        .collect();
    assert_eq!(titles, ["List", "Read main.rs"]);
    let ItemBody::FileChange(readme) = find(&timeline, "fc-1:0") else {
        panic!("file change");
    };
    assert_eq!((readme.path.as_str(), readme.added), ("README.md", 3));
    let ItemBody::FileChange(main) = find(&timeline, "fc-1:1") else {
        panic!("file change");
    };
    assert_eq!(
        (main.path.as_str(), main.added, main.removed),
        ("src/main.rs", 2, 1)
    );
    let ItemBody::Steps(test) = find(&timeline, "steps:call_test") else {
        panic!("steps");
    };
    assert_eq!(test.steps[0].state, StepState::Failed);
    assert!(test.steps[0]
        .detail
        .as_deref()
        .unwrap()
        .contains("expected 2"));
    let ItemBody::Question(license) = find(&timeline, "q:call_q:0") else {
        panic!("question");
    };
    assert_eq!(license.options.len(), 2);
    assert!(license.answered.is_some());
    let ItemBody::Steps(mcp) = find(&timeline, "steps:mcp_1") else {
        panic!("steps");
    };
    assert_eq!(mcp.steps[0].title, "docs: lookup license");
    assert_eq!(timeline.phase, Phase::Interrupted);
    assert_eq!((timeline.diff.added, timeline.diff.removed), (5, 1));
}

#[test]
fn an_older_codex_rollout_maps_too() {
    let (timeline, _) = map(Format::Codex, CODEX_LEGACY);
    let kinds: Vec<&str> = shape(&timeline).iter().map(|(_, kind)| *kind).collect();
    assert_eq!(kinds, ["user", "agent", "steps", "question", "agent"]);
    let ItemBody::Steps(steps) = find(&timeline, "steps:call_1") else {
        panic!("steps");
    };
    assert_eq!(steps.steps[0].title, "cargo test");
    assert_eq!(steps.steps[0].state, StepState::Done);
    assert!(!timeline.has_pending_question(), "the turn ended past it");
    assert_eq!(timeline.phase, Phase::Idle);
}

#[test]
fn lines_arriving_in_pieces_map_the_same() {
    let (whole, _) = map(Format::Claude, CLAUDE);
    let path = temp_path("pieces.jsonl");
    append(&path, b"");
    let mut tail = Tail::open(&path).unwrap();
    let mut mapper = Mapper::new(Format::Claude, CWD);
    let mut timeline = Timeline::default();
    let mut out = Vec::new();
    let bytes = CLAUDE.as_bytes();
    let mut written = 0;
    let mut step = 1;
    while written < bytes.len() {
        let end = (written + step * 37).min(bytes.len());
        append(&path, &bytes[written..end]);
        written = end;
        step = step % 7 + 1;
        for (offset, line) in read_all(&mut tail) {
            mapper.apply(&mut timeline, offset, &line, &mut out);
        }
    }
    assert_eq!(shape(&timeline), shape(&whole));
    let ordinals =
        |timeline: &Timeline| -> Vec<u64> { timeline.items().map(|item| item.ordinal).collect() };
    assert_eq!(ordinals(&timeline), ordinals(&whole));
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn the_tail_starts_at_a_whole_line_and_pages_back_to_the_start() {
    let path = temp_path("long.jsonl");
    let mut all = Vec::new();
    let mut text = String::new();
    for n in 0..24_000 {
        let line = format!("{{\"n\":{n},\"pad\":\"{}\"}}", "x".repeat(n % 50));
        text.push_str(&line);
        text.push('\n');
        all.push(line);
    }
    assert!(text.len() as u64 > INITIAL_TAIL_BYTES * 2);
    append(&path, text.as_bytes());

    let mut tail = Tail::open(&path).unwrap();
    let mut lines: Vec<(u64, Vec<u8>)> = read_all(&mut tail);
    assert_eq!(tail.loaded_from(), lines[0].0);
    let mut start = tail.loaded_from();
    assert!(start > 0);
    while start > 0 {
        let mut older = Vec::new();
        let next = read_before(&path, start, |offset, line| {
            older.push((offset, line.to_vec()))
        })
        .unwrap();
        assert!(next < start);
        start = next;
        older.append(&mut lines);
        lines = older;
    }
    let read: Vec<String> = lines
        .iter()
        .map(|(_, line)| String::from_utf8(line.clone()).unwrap())
        .collect();
    assert_eq!(read, all);
    for (offset, line) in &lines {
        let start = *offset as usize;
        assert_eq!(&text.as_bytes()[start..start + line.len()], line.as_slice());
    }
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn only_appended_bytes_are_read() {
    let path = temp_path("grow.jsonl");
    append(&path, b"{\"a\":1}\n{\"b\":");
    let mut tail = Tail::open(&path).unwrap();
    let first = read_all(&mut tail);
    assert_eq!(first, [(0, b"{\"a\":1}".to_vec())]);
    append(&path, b"2}\n");
    assert_eq!(read_all(&mut tail), [(8, b"{\"b\":2}".to_vec())]);
    assert_eq!(
        tail.read_new(|_, _| panic!("nothing new")).unwrap(),
        Outcome::Unchanged
    );
    std::fs::write(&path, b"{}\n").unwrap();
    assert_eq!(tail.read_new(|_, _| {}).unwrap(), Outcome::Replaced);
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

#[test]
fn an_oversized_line_is_skipped_whole() {
    let path = temp_path("huge.jsonl");
    append(&path, b"{\"before\":1}\n");
    let mut tail = Tail::open(&path).unwrap();
    assert_eq!(read_all(&mut tail).len(), 1);
    let huge = vec![b'x'; MAX_LINE_BYTES + 1024];
    append(&path, &huge[..huge.len() / 2]);
    assert!(read_all(&mut tail).is_empty());
    append(&path, &huge[huge.len() / 2..]);
    append(&path, b"\n{\"after\":1}\n");
    let lines = read_all(&mut tail);
    assert_eq!(lines.len(), 1);
    assert_eq!(lines[0].1, b"{\"after\":1}");
    let _ = std::fs::remove_dir_all(path.parent().unwrap());
}

const PLAN_LINE: &str = r#"{"type":"assistant","uuid":"a-plan","timestamp":"2026-12-24T10:00:01.000Z","message":{"role":"assistant","content":[{"type":"tool_use","id":"toolu_plan","name":"TodoWrite","input":{"todos":[{"content":"Read","status":"completed","activeForm":"Reading"},{"content":"Fix","status":"in_progress","activeForm":"Fixing"},{"content":"Test","status":"pending","activeForm":"Testing"}]}}],"stop_reason":"tool_use"}}"#;

fn claude_user(uuid: &str, at: &str) -> String {
    format!(
        r#"{{"type":"user","uuid":"{uuid}","timestamp":"{at}","message":{{"role":"user","content":"Go on"}}}}"#
    )
}

#[test]
fn a_run_starts_with_the_message_that_began_it_and_ends_with_its_turn() {
    let (claude, _) = map(Format::Claude, CLAUDE);
    // The last run: the message with a picture, then the interrupt.
    assert_eq!(
        claude.run_started_at,
        parse_time("2026-12-24T10:02:00.000Z")
    );
    assert_eq!(claude.finished_at, parse_time("2026-12-24T10:02:05.000Z"));
    let asked = claude.question_set("toolu_ask").expect("the question set");
    assert_eq!(asked.questions[0].title, "Fix");

    let (codex, _) = map(Format::Codex, CODEX);
    assert_eq!(codex.run_started_at, parse_time("2026-12-24T11:01:00.000Z"));
    assert_eq!(codex.finished_at, parse_time("2026-12-24T11:01:02.000Z"));
}

#[test]
fn the_plan_gives_the_progress_of_its_own_run() {
    let first = [
        claude_user("u-1", "2026-12-24T10:00:00.000Z"),
        PLAN_LINE.to_owned(),
    ]
    .join("\n");
    let (timeline, _) = map(Format::Claude, &first);
    assert_eq!(timeline.progress, Some(Progress { step: 2, total: 3 }));
    assert_eq!(
        timeline.run_started_at,
        parse_time("2026-12-24T10:00:00.000Z")
    );
    assert_eq!(timeline.finished_at, None);

    let end = r#"{"type":"system","subtype":"turn_duration","uuid":"s-1","timestamp":"2026-12-24T10:05:00.000Z"}"#;
    let next = claude_user("u-2", "2026-12-24T10:06:00.000Z");
    let (timeline, _) = map(Format::Claude, &[first, end.to_owned(), next].join("\n"));
    assert_eq!(timeline.progress, None, "a new run starts without a plan");
    assert_eq!(
        timeline.run_started_at,
        parse_time("2026-12-24T10:06:00.000Z")
    );
    assert_eq!(timeline.finished_at, None);

    // Read from the middle of a run, the plan is known but not when the run began.
    let (timeline, _) = map(Format::Claude, PLAN_LINE);
    assert_eq!(timeline.progress, Some(Progress { step: 2, total: 3 }));
    assert_eq!(timeline.run_started_at, None);

    let codex = r#"{"timestamp":"2026-12-24T11:00:01.000Z","type":"response_item","payload":{"type":"function_call","name":"update_plan","arguments":"{\"plan\":[{\"step\":\"Read\",\"status\":\"completed\"},{\"step\":\"Fix\",\"status\":\"pending\"}]}","call_id":"call_plan"}}"#;
    let (timeline, _) = map(Format::Codex, codex);
    assert_eq!(timeline.progress, Some(Progress { step: 1, total: 2 }));
    assert_eq!(timeline.run_started_at, None);
}
