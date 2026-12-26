use super::{
    permission_decision_body, require_main_window, PendingPermissions, PermissionBehavior,
    PermissionResponder, PERMISSION_HOLD,
};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

type Answers = Arc<Mutex<Vec<Option<String>>>>;

struct Recorder(Answers);

impl PermissionResponder for Recorder {
    fn answer(self: Box<Self>, body: Option<String>) {
        self.0.lock().unwrap().push(body);
    }
}

fn held(pending: &PendingPermissions, planner: &str, answers: &Answers, now: Instant) -> String {
    pending.hold_for(
        planner.to_string(),
        Box::new(Recorder(answers.clone())),
        now,
        false,
    )
}

#[test]
fn allow_answers_with_the_documented_decision_shape() {
    let body = permission_decision_body(PermissionBehavior::Allow, Some("ignored")).unwrap();
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(
        value["hookSpecificOutput"]["hookEventName"],
        "PermissionRequest"
    );
    assert_eq!(value["hookSpecificOutput"]["decision"]["behavior"], "allow");
    assert!(value["hookSpecificOutput"]["decision"]
        .get("message")
        .is_none());
}

#[test]
fn deny_carries_the_spoken_reason() {
    let body = permission_decision_body(PermissionBehavior::Deny, Some(" use pnpm ")).unwrap();
    let value: serde_json::Value = serde_json::from_str(&body).unwrap();
    assert_eq!(value["hookSpecificOutput"]["decision"]["behavior"], "deny");
    assert_eq!(
        value["hookSpecificOutput"]["decision"]["message"],
        "use pnpm"
    );
}

#[test]
fn defer_answers_with_no_decision() {
    assert_eq!(
        permission_decision_body(PermissionBehavior::Defer, None),
        None
    );
}

#[test]
fn a_decision_answers_the_held_request_once() {
    let pending = PendingPermissions::default();
    let answers: Answers = Arc::default();
    let id = held(&pending, "pty-1", &answers, Instant::now());

    pending
        .decide(&id, PermissionBehavior::Allow, None)
        .unwrap();
    assert_eq!(answers.lock().unwrap().len(), 1);
    assert!(answers.lock().unwrap()[0]
        .as_deref()
        .unwrap()
        .contains("allow"));
    assert!(pending.decide(&id, PermissionBehavior::Deny, None).is_err());
    assert_eq!(answers.lock().unwrap().len(), 1);
}

#[test]
fn an_unknown_id_is_refused() {
    let pending = PendingPermissions::default();
    assert!(pending
        .decide("nope", PermissionBehavior::Allow, None)
        .is_err());
}

#[test]
fn a_request_past_its_deadline_is_released_without_a_decision() {
    let pending = PendingPermissions::default();
    let answers: Answers = Arc::default();
    let start = Instant::now();
    let id = held(&pending, "pty-1", &answers, start);

    assert!(pending
        .release_expired(start + Duration::from_secs(10))
        .is_empty());
    let released = pending.release_expired(start + PERMISSION_HOLD);
    assert_eq!(released, vec![id]);
    assert_eq!(*answers.lock().unwrap(), vec![None]);
}

#[test]
fn hold_is_shorter_than_the_hook_timeout() {
    assert!(PERMISSION_HOLD.as_secs() < super::PERMISSION_HOOK_TIMEOUT_SECS);
}

#[test]
fn only_targeted_terminals_are_held_and_leaving_the_targets_releases() {
    let pending = PendingPermissions::default();
    let answers: Answers = Arc::default();
    assert!(!pending.is_target("pty-1"));
    assert!(pending.set_targets(vec!["pty-1".to_string()]).is_empty());
    assert!(pending.is_target("pty-1"));
    assert!(!pending.is_target("pty-2"));

    let id = held(&pending, "pty-1", &answers, Instant::now());
    let released = pending.set_targets(Vec::new());
    assert_eq!(released, vec![id]);
    assert_eq!(*answers.lock().unwrap(), vec![None]);
    assert!(!pending.is_target("pty-1"));
}

#[test]
fn a_phone_hold_outlives_the_voice_targets_and_the_voice_one_outlives_the_phone() {
    let pending = PendingPermissions::default();
    let answers: Answers = Arc::default();
    let hold = |planner: &str| {
        let responder = Box::new(Recorder(answers.clone()));
        pending.hold_for(planner.to_string(), responder, Instant::now(), true)
    };
    let phone_only = hold("pty-1");
    assert!(
        pending.set_targets(Vec::new()).is_empty(),
        "a phone still shows it"
    );
    pending.set_targets(vec!["pty-2".to_string()]);
    let both = hold("pty-2");
    let released = pending.release_remote(&[phone_only.clone(), both.clone()]);
    assert_eq!(released, vec![phone_only]);
    assert_eq!(*answers.lock().unwrap(), vec![None]);
    // The voice panel can still answer the one it shows.
    pending
        .decide(&both, PermissionBehavior::Allow, None)
        .expect("still held for the voice panel");
}

#[test]
fn shutdown_releases_everything() {
    let pending = PendingPermissions::default();
    let answers: Answers = Arc::default();
    held(&pending, "a", &answers, Instant::now());
    held(&pending, "b", &answers, Instant::now());
    assert_eq!(pending.release_all().len(), 2);
    assert_eq!(*answers.lock().unwrap(), vec![None, None]);
}

#[test]
fn only_the_main_window_may_decide() {
    assert!(require_main_window("main").is_ok());
    assert!(require_main_window("orchestration-x").is_err());
    assert!(require_main_window("voice-hud").is_err());
}

#[test]
fn behavior_parsing_refuses_unknown_values() {
    assert_eq!(
        PermissionBehavior::parse("allow").unwrap(),
        PermissionBehavior::Allow
    );
    assert_eq!(
        PermissionBehavior::parse("deny").unwrap(),
        PermissionBehavior::Deny
    );
    assert_eq!(
        PermissionBehavior::parse("defer").unwrap(),
        PermissionBehavior::Defer
    );
    assert!(PermissionBehavior::parse("yes").is_err());
}
