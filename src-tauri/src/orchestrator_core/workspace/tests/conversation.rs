use super::super::conversation::{asked_wait, prompt_refusal, LONGEST_WAIT};
use super::*;

fn prompt(control: &WorkspaceControl, id: &str) -> Result<Value, String> {
    call(
        control,
        "alethe_prompt_terminal",
        json!({ "terminalId": id, "message": "go on" }),
    )
}

#[test]
fn a_message_reaches_an_idle_agent_and_says_whether_it_started() {
    let host = Arc::new(FakeHost::new(shop()));
    *host.upcoming.lock().expect("upcoming") =
        vec![Activity::Idle, Activity::Idle, Activity::Working];
    let mut patient = control(&host);
    // Time for three looks even where a short sleep takes long. It ends as soon as one sees work.
    patient.pace.start = Duration::from_secs(10);
    let answer = prompt(&patient, "idle").expect("sent");
    assert_eq!(answer["resumed"], false);
    assert_eq!(answer["started"], true);
    assert_eq!(
        host.calls(),
        ["send idle go on\n\n[Sent through Alethe by the agent in \"Shop\", on the person's behalf. Before you end your turn, call the alethe_report tool with done, question or blocked and a line or two; if you do not have that tool, just end your turn. The answer to a question arrives as your next message.]"]
    );

    let host = Arc::new(FakeHost::new(shop()));
    let answer = prompt(&control(&host), "idle").expect("sent");
    assert_eq!(answer["started"], false);
}

#[test]
fn a_suspended_agent_is_resumed_with_the_message() {
    let host = Arc::new(FakeHost::new(shop()));
    let answer = prompt(&control(&host), "asleep").expect("sent");
    assert_eq!(answer["resumed"], true);
    assert!(host.calls()[0].starts_with("send asleep go on\n\n[Sent through Alethe by "));
}

#[test]
fn never_types_into_an_agent_that_has_no_conversation_yet() {
    let host = Arc::new(FakeHost::new(shop()));
    host.messages.lock().expect("messages").clear();
    let refused = prompt(&control(&host), "idle").expect_err("refused");
    assert_eq!(
        refused,
        "it has no conversation yet and may be asking the person something: open a new terminal with your message instead"
    );
    assert!(host.calls().is_empty());
}

#[test]
fn refuses_to_interrupt_or_answer_for_the_person() {
    let idle = shop().terminal("idle").expect("idle");
    assert_eq!(prompt_refusal(&idle, "me"), None);
    type Change = fn(&mut ControlledTerminal);
    let cases: [(Change, &str); 7] = [
        (
            |t| t.planner_id = Some("me".into()),
            "that is your own terminal",
        ),
        (
            |t| t.is_shell = true,
            "that is a shell, not an agent: run commands in your own terminal",
        ),
        (
            |t| t.activity = Some(Activity::NeedsInput),
            "that agent is waiting for the person's answer: tell them, only they can give it",
        ),
        (
            |t| t.activity = Some(Activity::Working),
            "that agent is working: call alethe_read_terminal with wait true, then send it",
        ),
        (
            |t| t.activity = Some(Activity::Starting),
            "that agent is working: call alethe_read_terminal with wait true, then send it",
        ),
        (
            |t| t.is_in_use = true,
            "the person is using that terminal right now",
        ),
        (
            |t| t.is_being_typed = true,
            "the person left unsent text in that terminal",
        ),
    ];
    for (change, expected) in cases {
        let mut terminal = idle.clone();
        change(&mut terminal);
        assert_eq!(prompt_refusal(&terminal, "me"), Some(expected));
    }
}

#[test]
fn waiting_ends_once_the_agent_stays_calm() {
    let host = Arc::new(FakeHost::new(shop()));
    *host.upcoming.lock().expect("upcoming") = vec![
        Activity::Working,
        Activity::Working,
        Activity::Idle,
        Activity::Working,
        Activity::Done,
    ];
    let answer = call(
        &control(&host),
        "alethe_read_terminal",
        json!({ "terminalId": "idle", "wait": true }),
    )
    .expect("read");
    assert!(host.upcoming.lock().expect("upcoming").is_empty());
    assert_eq!(answer["terminal"]["activity"], "done");
    assert_eq!(answer["note"], "its turn is over");
    assert_eq!(
        answer["messages"],
        json!([{ "role": "assistant", "text": "ready" }])
    );
    assert!(answer.get("screen").is_none());
}

#[test]
fn a_wait_that_runs_out_says_the_agent_still_works() {
    let host = Arc::new(FakeHost::new(shop()));
    host.change("idle", |terminal| {
        terminal.activity = Some(Activity::Working)
    });
    let answer = call(
        &control(&host),
        "alethe_read_terminal",
        json!({ "terminalId": "idle", "wait": true, "timeoutMs": 5 }),
    )
    .expect("read");
    assert_eq!(
        answer["note"],
        "still working: call alethe_read_terminal with wait true again"
    );
}

#[test]
fn shows_the_screen_when_the_person_is_being_asked_or_nothing_was_said() {
    let host = Arc::new(FakeHost::new(shop()));
    let read = |host: &Arc<FakeHost>| {
        call(
            &control(host),
            "alethe_read_terminal",
            json!({ "terminalId": "idle", "wait": true }),
        )
        .expect("read")
    };
    host.change("idle", |terminal| {
        terminal.activity = Some(Activity::NeedsInput);
    });
    let answer = read(&host);
    assert_eq!(answer["screen"], "the screen");
    assert_eq!(
        answer["note"],
        "it is waiting for the person's answer: tell them"
    );

    host.change("idle", |terminal| terminal.activity = Some(Activity::Idle));
    host.messages.lock().expect("messages").clear();
    let answer = read(&host);
    assert!(answer.get("messages").is_none());
    assert_eq!(answer["screen"], "the screen");
}

#[test]
fn cannot_wait_for_itself_and_never_waits_past_the_limit() {
    let host = Arc::new(FakeHost::new(shop()));
    let refused = call(
        &control(&host),
        "alethe_read_terminal",
        json!({ "terminalId": "me", "wait": true }),
    );
    assert_eq!(
        refused,
        Err("you cannot wait for your own terminal".to_string())
    );
    for (arguments, expected) in [
        (json!({}), LONGEST_WAIT),
        (json!({ "timeoutMs": 600_000 }), LONGEST_WAIT),
        (json!({ "timeoutMs": 1_500 }), Duration::from_millis(1_500)),
        (json!({ "timeoutMs": -1 }), Duration::ZERO),
    ] {
        assert_eq!(asked_wait(arguments.as_object().expect("map")), expected);
    }
}

#[test]
fn a_long_message_is_cut_on_a_whole_character() {
    let message = Message {
        role: "user".into(),
        text: "é".repeat(8_001),
    };
    let text = message.to_json()["text"]
        .as_str()
        .expect("text")
        .to_string();
    assert_eq!(text.chars().count(), 8_000 + "\n[cut]".len());
    assert!(text.ends_with("é\n[cut]"));
}
