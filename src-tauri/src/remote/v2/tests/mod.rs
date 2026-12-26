//! End to end through `alethe-host` over a real socket: a phone pairs with the words confirmed on
//! the computer, follows a Claude Code session built from its transcript (its row says what it
//! waits for and when its run started and ended), sends a message, decides an approval by id,
//! answers a question, and drives the terminal.

mod fake;
#[allow(dead_code)]
mod phone;

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;

use alethe_host::{Host, HostBackend, HostConfig, MemoryTrustStore};
use alethe_proto::messages::*;
use alethe_proto::model::*;
use alethe_proto::{Bytes, SessionId};
use serde_json::json;

use fake::FakeDesktop;
use phone::{Conn, Phone, Timeline, WAIT};

use super::desktop::{AgentKind, AgentTab, Desktop, Workspace, WorkspaceProject};
use super::engine::{Engine, HeldRequest};

const SESSION: &str = "tab-claude";
const PTY: &str = "pty-1";
const CWD: &str = "/work/app";
/// Every transcript line of the test has this time.
const LINE_TIME: &str = "2026-12-24T10:00:00.000Z";

fn record(kind: &str, uuid: &str, message: serde_json::Value) -> String {
    json!({
        "type": kind,
        "uuid": uuid,
        "sessionId": "conv-1",
        "cwd": CWD,
        "gitBranch": "main",
        "timestamp": LINE_TIME,
        "promptSource": "typed",
        "message": message,
    })
    .to_string()
}

fn user(uuid: &str, text: &str) -> String {
    record("user", uuid, json!({ "role": "user", "content": text }))
}

fn assistant(uuid: &str, content: serde_json::Value, stop: Option<&str>) -> String {
    let message = json!({
        "id": format!("msg_{uuid}"),
        "type": "message",
        "role": "assistant",
        "content": content,
        "stop_reason": stop,
    });
    record("assistant", uuid, message)
}

fn append(path: &Path, lines: &[String]) {
    let mut file = std::fs::OpenOptions::new()
        .append(true)
        .create(true)
        .open(path)
        .unwrap();
    for line in lines {
        writeln!(file, "{line}").unwrap();
    }
}

fn workspace() -> Workspace {
    Workspace {
        tabs: vec![AgentTab {
            id: SESSION.into(),
            project_id: "p1".into(),
            project: "App".into(),
            terminal_id: "t1".into(),
            agent: AgentKind::Claude,
            name: "Claude Code".into(),
            cwd: CWD.into(),
            pty_id: Some(PTY.into()),
            conversation: Some("conv-1".into()),
            last_used_at: None,
        }],
        projects: vec![WorkspaceProject {
            id: "p1".into(),
            info: ProjectInfo {
                name: "App".into(),
                folder: CWD.into(),
            },
        }],
    }
}

/// Polls `probe` until it finds something.
async fn eventually<T>(mut probe: impl FnMut() -> Option<T>) -> T {
    let deadline = tokio::time::Instant::now() + WAIT;
    loop {
        if let Some(found) = probe() {
            return found;
        }
        assert!(tokio::time::Instant::now() < deadline, "in time");
        tokio::time::sleep(Duration::from_millis(10)).await;
    }
}

/// Reads what was appended to the transcripts, as the worker does when the watcher fires.
async fn read(engine: &Arc<Engine>) {
    let engine = Arc::clone(engine);
    tokio::task::spawn_blocking(move || engine.read(None))
        .await
        .unwrap();
}

async fn snapshot(conn: &mut Conn) -> Timeline {
    conn.send(&ClientMessage::OpenTimeline(OpenTimeline {
        session: SessionId::new(SESSION),
        after: None,
        limit: None,
    }))
    .await;
    let snapshot = conn
        .until(|message| match message {
            HostMessage::TimelineSnapshot(snapshot) => Some(snapshot.clone()),
            _ => None,
        })
        .await;
    Timeline::from_snapshot(&snapshot)
}

fn ids(timeline: &Timeline) -> Vec<&str> {
    timeline.items.iter().map(|item| item.id.as_str()).collect()
}

fn needs(kind: NeedKind) -> SessionState {
    SessionState::NeedsYou(NeedsYou { kind })
}

fn approval<'a>(timeline: &'a Timeline, id: &str) -> Option<&'a Approval> {
    timeline.items.iter().find_map(|item| match &item.body {
        ItemBody::Approval(approval) if approval.approval_id == id => Some(approval),
        _ => None,
    })
}

async fn terminal_text(conn: &mut Conn, wanted: &str) -> String {
    let mut text = String::new();
    while !text.contains(wanted) {
        let data = conn
            .until(|message| match message {
                HostMessage::TerminalOutput(output) => Some(output.data.to_vec()),
                _ => None,
            })
            .await;
        text.push_str(&String::from_utf8_lossy(&data));
    }
    text
}

/// The next session row the phone gets that `pick` accepts.
async fn row(conn: &mut Conn, mut pick: impl FnMut(&SessionSummary) -> bool) -> SessionSummary {
    conn.until(|message| match message {
        HostMessage::SessionUpsert(upsert) if pick(&upsert.session) => Some(upsert.session.clone()),
        _ => None,
    })
    .await
}

fn scratch() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-v2-e2e-{}", nanoid::nanoid!(8)));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn a_phone_pairs_follows_a_session_and_drives_it() {
    let dir = scratch();
    let transcript = dir.join("conv-1.jsonl");
    append(
        &transcript,
        &[
            user("u-1", "Fix the failing test"),
            assistant(
                "a-1",
                json!([{ "type": "text", "text": "Fixed it." }]),
                Some("end_turn"),
            ),
        ],
    );
    let desktop = Arc::new(FakeDesktop::default());
    *desktop.workspace.lock().unwrap() = workspace();
    desktop
        .transcripts
        .lock()
        .unwrap()
        .insert(SESSION.into(), transcript.clone());
    desktop.spawn_pty(PTY, b"boot\r\n");
    let engine = Engine::new(Arc::clone(&desktop) as Arc<dyn Desktop>);
    desktop.attach(&engine);
    engine.refresh();
    let config = HostConfig {
        listen: "127.0.0.1:0".parse().unwrap(),
        ..HostConfig::default()
    };
    let backend = Arc::clone(&engine) as Arc<dyn HostBackend>;
    let (host, handle) = Host::start(config, backend, Arc::new(MemoryTrustStore::new()))
        .await
        .expect("the host starts");

    // Pairing: the computer shows the same four words and the person approves.
    let offer = handle
        .open_pairing(&[host.local_addr()])
        .expect("pairing opens");
    let phone = Phone::default();
    let mut conn = phone.pair_qr(&offer.uri).await.expect("the handshake");
    conn.confirm(true).await;
    let pending = eventually(|| engine.pending_pairing()).await;
    let words: Vec<&str> = conn.words.to_vec();
    assert_eq!(pending.request.words.to_vec(), words);
    assert!(handle.resolve_pairing(pending.request.id, true));
    conn.until(|message| match message {
        HostMessage::PairResult(result) => Some(result.clone()),
        _ => None,
    })
    .await;
    let welcome = conn
        .until(|message| match message {
            HostMessage::Welcome(welcome) => Some(welcome.clone()),
            _ => None,
        })
        .await;
    assert_eq!(welcome.computer.name, "Test computer");
    assert_eq!(welcome.computer.kind, Some(ComputerKind::Laptop));
    assert_eq!(welcome.computer.projects[0].folder, CWD);
    eventually(|| engine.pending_pairing().is_none().then_some(())).await;

    // The session list and the timeline from the transcript.
    conn.send(&ClientMessage::WatchSessions(WatchSessions {}))
        .await;
    let sessions = conn
        .until(|message| match message {
            HostMessage::Sessions(list) => Some(list.sessions.clone()),
            _ => None,
        })
        .await;
    assert_eq!(sessions.len(), 1);
    assert_eq!(sessions[0].id.as_str(), SESSION);
    assert_eq!(sessions[0].branch.as_deref(), Some("main"));
    let line_time = crate::remote::v2::transcript::parse_time(LINE_TIME);
    assert_eq!(
        sessions[0].started_at, line_time,
        "the run began with the message"
    );
    assert_eq!(
        sessions[0].finished_at, line_time,
        "and ended with the turn"
    );
    assert!(sessions[0].pending.is_empty());
    let mut timeline = snapshot(&mut conn).await;
    assert_eq!(ids(&timeline), ["u-1", "a-1"]);
    assert_eq!(timeline.state, SessionState::Done);
    assert!(!timeline.has_older);

    // A message is typed into the agent's terminal; the transcript then streams the turn.
    let sent = conn
        .command(CommandBody::SendMessage(SendMessage {
            session: SessionId::new(SESSION),
            text: "Run the tests\nagain".into(),
            images: vec![],
        }))
        .await;
    conn.reply(sent).await.expect("the message is accepted");
    assert_eq!(desktop.typed_into(PTY), b"Run the tests again\r");
    append(
        &transcript,
        &[
            user("u-2", "Run the tests again"),
            assistant(
                "a-2",
                json!([{ "type": "text", "text": "Running them." }]),
                None,
            ),
        ],
    );
    read(&engine).await;
    conn.follow(&mut timeline, |timeline| {
        ids(timeline).contains(&"a-2") && timeline.state == SessionState::Running
    })
    .await;

    // An approval held by the hook listener is decided by id, once.
    eventually(|| engine.wants_permission(PTY, "Bash").then_some(())).await;
    desktop.present.store(true, Ordering::SeqCst);
    assert!(
        !engine.wants_permission(PTY, "Bash"),
        "the person is at the computer"
    );
    desktop.present.store(false, Ordering::SeqCst);
    assert!(!engine.wants_permission(PTY, "AskUserQuestion"));
    desktop.held.lock().unwrap().insert("hold-1".into());
    let request = HeldRequest {
        tool: "Bash".into(),
        input: Some(r#"{"command":"npm test","description":"Run the tests"}"#.into()),
        suggestions: None,
    };
    engine.permission_held(PTY, "hold-1", request);
    conn.follow(&mut timeline, |timeline| {
        approval(timeline, "hold-1").is_some() && timeline.state == needs(NeedKind::Approval)
    })
    .await;
    assert_eq!(approval(&timeline, "hold-1").unwrap().command, "npm test");
    let waiting = row(&mut conn, |row| !row.pending.is_empty()).await;
    let [Pending::Approval(held)] = waiting.pending.as_slice() else {
        panic!("one approval waits: {:?}", waiting.pending);
    };
    assert_eq!(
        (held.approval_id.as_str(), held.command.as_str()),
        ("hold-1", "npm test")
    );
    assert!(held.requested_at > 0);
    assert_eq!(
        waiting.finished_at, None,
        "a waiting session has not finished"
    );
    let decide = CommandBody::Decide(DecideApproval {
        session: SessionId::new(SESSION),
        approval_id: "hold-1".into(),
        decision: Decision::AllowOnce,
    });
    let decided = conn.command(decide.clone()).await;
    conn.reply(decided).await.expect("the decision is accepted");
    let answers = desktop.answers.lock().unwrap().clone();
    assert_eq!(answers.len(), 1);
    assert!(answers[0]
        .1
        .as_deref()
        .unwrap()
        .contains(r#""behavior":"allow""#));
    conn.follow(&mut timeline, |timeline| {
        approval(timeline, "hold-1").is_some_and(|it| it.decision == Some(Decision::AllowOnce))
            && timeline.state == SessionState::Running
    })
    .await;
    let again = conn.command(decide).await;
    let conflict = conn.reply(again).await.expect_err("already decided");
    assert_eq!(conflict.code, ErrorCode::Conflict);

    // A question is answered in the terminal, with the keys v1 types; a second answer conflicts.
    let question = json!([{
        "type": "tool_use",
        "id": "toolu_q",
        "name": "AskUserQuestion",
        "input": { "questions": [{
            "question": "Which suite?",
            "header": "Suite",
            "multiSelect": false,
            "options": [{ "label": "Unit" }, { "label": "End to end" }],
        }]},
    }]);
    append(&transcript, &[assistant("a-3", question, Some("tool_use"))]);
    read(&engine).await;
    conn.follow(&mut timeline, |timeline| {
        ids(timeline).contains(&"q:toolu_q:0") && timeline.state == needs(NeedKind::Question)
    })
    .await;
    let asking = row(&mut conn, |row| {
        matches!(row.pending.as_slice(), [Pending::Question(_)])
    })
    .await;
    let [Pending::Question(asked)] = asking.pending.as_slice() else {
        unreachable!();
    };
    assert_eq!(
        (asked.question_id.as_str(), asked.title.as_str()),
        ("q:toolu_q:0", "Suite")
    );
    assert_eq!(asked.options.len(), 2);
    assert_eq!(Some(asked.requested_at), line_time);
    let answer = CommandBody::Answer(AnswerQuestion {
        session: SessionId::new(SESSION),
        question_id: "q:toolu_q:0".into(),
        option_ids: vec!["1".into()],
        text: None,
    });
    let answered = conn.command(answer.clone()).await;
    conn.reply(answered).await.expect("the answer is accepted");
    let keys = format!("{}{}\r", "\x1b[A".repeat(4), "\x1b[B");
    assert!(desktop.typed_into(PTY).ends_with(keys.as_bytes()));
    conn.follow(&mut timeline, |timeline| {
        timeline.state == SessionState::Running
    })
    .await;
    let twice = conn.command(answer).await;
    let conflict = conn.reply(twice).await.expect_err("already answered");
    assert_eq!(conflict.code, ErrorCode::Conflict);

    // The terminal: its scrollback, live output, then input in control mode.
    conn.send(&ClientMessage::TerminalAttach(TerminalAttach {
        session: SessionId::new(SESSION),
        mode: TerminalMode::Control,
        after: None,
    }))
    .await;
    let attached = conn
        .until(|message| match message {
            HostMessage::TerminalAttached(attached) => Some(attached.clone()),
            _ => None,
        })
        .await;
    assert_eq!(attached.mode, TerminalMode::Control);
    assert!(terminal_text(&mut conn, "boot").await.contains("boot"));
    desktop.print(PTY, b"npm test\r\n");
    assert!(terminal_text(&mut conn, "npm test")
        .await
        .contains("npm test"));
    conn.send(&ClientMessage::TerminalInput(TerminalInput {
        session: SessionId::new(SESSION),
        data: Bytes(b"q".to_vec()),
    }))
    .await;
    eventually(|| desktop.typed_into(PTY).ends_with(b"q").then_some(())).await;

    conn.close().await;
    host.shutdown().await;
    engine.shutdown();
    let _ = std::fs::remove_dir_all(&dir);
}
