use super::restart_tests::finished_job;
use super::*;

fn job(id: &str, planner: &str, status: &str) -> Job {
    Job {
        id: id.into(),
        planner_id: Some(planner.into()),
        status: status.into(),
        ended_at: None,
        ..finished_job(None, "\"never\"", Some(900_000))
    }
}

fn core_with(jobs: Vec<Job>) -> Core {
    let core = Core::default();
    {
        let mut inner = guard(&core.inner);
        for job in jobs {
            inner.job_counter = inner.job_counter.max(trailing_number(&job.id));
            if job.status == STATUS_QUEUED {
                inner.queue.push_back(job.id.clone());
            }
            inner.order.push(job.id.clone());
            inner.jobs.insert(job.id.clone(), job);
        }
    }
    core
}

// The spawn guard in process/child_env.rs reads everything outside a test module as production
// code, so the helper that starts a process sits in one.
#[cfg(test)]
mod spawn {
    use super::*;

    pub(super) fn holding_stdin() -> (Child, Arc<Mutex<ChildStdin>>) {
        #[cfg(windows)]
        let mut command = {
            let mut command = Command::new("cmd");
            command.args(["/c", "ping -n 30 127.0.0.1 >NUL"]);
            command
        };
        #[cfg(not(windows))]
        let mut command = {
            let mut command = Command::new("sh");
            command.args(["-c", "sleep 30"]);
            command
        };
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .spawn()
            .expect("a process to hold");
        let stdin = child.stdin.take().expect("stdin");
        (child, Arc::new(Mutex::new(stdin)))
    }
}
use spawn::holding_stdin;

fn args(value: Value) -> Map<String, Value> {
    value.as_object().expect("arguments").clone()
}

#[test]
fn a_codex_turn_is_judged_by_its_status_not_its_method() {
    let turn = |status: &str| json!({ "turn": { "id": "t1", "status": status } });
    assert_eq!(
        codex_turn_outcome("turn/completed", &turn("completed")),
        (STATUS_DONE, "succeeded")
    );
    assert_eq!(
        codex_turn_outcome("turn/completed", &turn("failed")),
        (STATUS_FAILED, "failed")
    );
    assert_eq!(
        codex_turn_outcome("turn/completed", &turn("interrupted")),
        (STATUS_CANCELLED, "interrupted")
    );
    assert_eq!(
        codex_turn_outcome("turn/failed", &Value::Null),
        (STATUS_FAILED, "failed")
    );
    assert_eq!(
        codex_turn_outcome("turn/completed", &Value::Null),
        (STATUS_DONE, "succeeded")
    );
}

#[test]
fn a_planner_collects_only_its_own_deliveries_and_waits_only_on_its_own_workers() {
    let core = core_with(vec![
        job("job-01", "planner-a", STATUS_DONE),
        job("job-02", "planner-b", STATUS_DONE),
        job("job-03", "planner-b", STATUS_RUNNING),
    ]);
    {
        let mut inner = guard(&core.inner);
        inner.push_delivery(
            DELIVERY_DONE,
            "job-01",
            Some("succeeded".into()),
            "a".into(),
        );
        inner.push_delivery(
            DELIVERY_DONE,
            "job-02",
            Some("succeeded".into()),
            "b".into(),
        );
    }

    let checked = dispatch_tool(
        &core,
        "alethe_check",
        &args(json!({ "wait": true, "timeoutMs": 2000 })),
        Some("planner-a"),
    )
    .expect("check");
    let deliveries = checked["deliveries"].as_array().expect("deliveries");
    assert_eq!(deliveries.len(), 1, "{checked}");
    assert_eq!(deliveries[0]["jobId"], "job-01");
    assert_eq!(
        checked["workersStillBusy"],
        json!(0),
        "another planner's worker: {checked}"
    );
    let ack = checked["ack"].clone();

    dispatch_tool(
        &core,
        "alethe_check",
        &args(json!({ "ack": ack })),
        Some("planner-a"),
    )
    .expect("ack");
    let inner = guard(&core.inner);
    let left: Vec<&str> = inner.deliveries.iter().map(|d| d.job_id.as_str()).collect();
    assert_eq!(
        left,
        ["job-02"],
        "an ack must not drop another planner's delivery"
    );
    drop(inner);

    let other =
        dispatch_tool(&core, "alethe_check", &args(json!({})), Some("planner-b")).expect("check");
    assert_eq!(
        other["deliveries"].as_array().map(Vec::len),
        Some(1),
        "{other}"
    );
    assert_eq!(other["workersStillBusy"], json!(1), "{other}");
}

#[test]
fn running_is_counted_from_the_workers_so_it_cannot_drift() {
    let core = core_with(vec![
        job("job-01", "p", STATUS_RUNNING),
        job("job-02", "p", STATUS_BLOCKED),
        job("job-03", "p", STATUS_QUEUED),
        job("job-04", "p", STATUS_DONE),
    ]);
    assert_eq!(core.counts(), (2, 1));
    guard(&core.inner).jobs.get_mut("job-02").unwrap().status = STATUS_RELEASED.into();
    assert_eq!(core.counts(), (1, 1));
}

#[test]
fn clearing_history_drops_only_settled_workers_of_the_planner() {
    let core = core_with(vec![
        job("job-01", "p", STATUS_RUNNING),
        job("job-02", "p", STATUS_DONE),
        job("job-03", "p", STATUS_INTERRUPTED),
        job("job-04", "q", STATUS_FAILED),
    ]);
    assert_eq!(core.clear_settled_jobs(Some("p")), vec!["job-02", "job-03"]);
    assert_eq!(guard(&core.inner).order, vec!["job-01", "job-04"]);
    assert_eq!(core.clear_settled_jobs(None), vec!["job-04"]);
    assert_eq!(guard(&core.inner).order, vec!["job-01"]);
}

#[test]
fn releasing_a_blocked_worker_gives_its_slot_back() {
    let core = core_with(vec![job("job-01", "p", STATUS_BLOCKED)]);
    dispatch_tool(
        &core,
        "alethe_release",
        &args(json!({ "jobIds": ["job-01"] })),
        Some("p"),
    )
    .expect("release");
    let inner = guard(&core.inner);
    assert_eq!(inner.jobs["job-01"].status, STATUS_RELEASED);
    assert_eq!(inner.running(), 0);
}

#[test]
fn releasing_a_queued_worker_takes_it_out_of_the_queue() {
    let core = core_with(vec![
        job("job-01", "p", STATUS_RUNNING),
        job("job-02", "p", STATUS_QUEUED),
    ]);
    guard(&core.inner).max_concurrent = 1;
    dispatch_tool(
        &core,
        "alethe_release",
        &args(json!({ "jobIds": ["job-02"] })),
        Some("p"),
    )
    .expect("release");
    let inner = guard(&core.inner);
    assert_eq!(inner.jobs["job-02"].status, STATUS_RELEASED);
    assert!(inner.queue.is_empty(), "{:?}", inner.queue);
}

#[test]
fn two_messages_to_a_revived_worker_queue_it_once() {
    let core = core_with(vec![
        job("job-01", "p", STATUS_RUNNING),
        job("job-02", "p", STATUS_CANCELLED),
    ]);
    guard(&core.inner).max_concurrent = 1;
    for message in ["first", "second"] {
        dispatch_tool(
            &core,
            "alethe_send",
            &args(json!({ "jobId": "job-02", "message": message })),
            Some("p"),
        )
        .expect("send");
    }
    let inner = guard(&core.inner);
    assert_eq!(inner.queue.iter().filter(|id| *id == "job-02").count(), 1);
    assert_eq!(inner.jobs["job-02"].inbox.len(), 2);
    assert_eq!(inner.jobs["job-02"].status, STATUS_QUEUED);
}

#[test]
fn a_follow_up_turn_carries_the_workers_own_approval_policy() {
    let (mut child, stdin) = holding_stdin();
    let core = core_with(vec![Job {
        agent: "codex".into(),
        stdin: Some(stdin),
        approval_policy: json!({ "granular": { "sandbox_approval": true } }).to_string(),
        ..job("job-01", "p", STATUS_DONE)
    }]);

    let (_, request) = {
        let mut inner = guard(&core.inner);
        stage_turn_start(&mut inner, "job-01", "thread-1", "more").expect("staged")
    };
    assert_eq!(
        request["params"]["approvalPolicy"],
        json!({ "granular": { "sandbox_approval": true } })
    );
    assert_eq!(
        guard(&core.inner).jobs["job-01"].turn_request_id,
        request["id"].as_i64()
    );

    kill_tree(&mut child);
    let _ = child.wait();
}

#[test]
fn abort_is_sent_to_codex_as_cancel_and_permissions_get_their_own_answer() {
    let command = json!({ "kind": "command" });
    assert_eq!(
        approval_result(&command, "abort"),
        json!({ "decision": "cancel" })
    );
    assert_eq!(
        approval_result(&command, "decline"),
        json!({ "decision": "decline" })
    );

    let asked = json!({ "network": { "enabled": true } });
    let permissions = json!({ "kind": "permissions", "permissions": asked });
    assert_eq!(
        approval_result(&permissions, "accept"),
        json!({ "permissions": asked, "scope": "turn" })
    );
    assert_eq!(
        approval_result(&permissions, "acceptForSession"),
        json!({ "permissions": asked, "scope": "session" })
    );
    assert_eq!(
        approval_result(&permissions, "cancel"),
        json!({ "permissions": {} })
    );
}

#[test]
fn a_planner_without_cwd_delegates_into_its_own_terminal_folder() {
    let dir = std::env::temp_dir().to_string_lossy().into_owned();
    let core = Core::default();
    core.register_planner(Planner {
        id: "p".into(),
        label: "lead".into(),
        agent: "claude".into(),
        cwd: Some(dir.clone()),
    });
    core.register_planner(Planner {
        id: "p".into(),
        label: "lead".into(),
        agent: "claude".into(),
        cwd: None,
    });
    dispatch_tool(
        &core,
        "alethe_delegate",
        &args(json!({ "tasks": ["x"] })),
        Some("p"),
    )
    .expect("delegated");
    assert_eq!(core.snapshot()["jobs"][0]["cwd"], json!(dir));

    let error = dispatch_tool(
        &core,
        "alethe_delegate",
        &args(json!({ "tasks": ["x"] })),
        Some("unknown-planner"),
    )
    .expect_err("no folder to run in");
    assert!(error.contains("cwd is required"), "{error}");
}

#[test]
fn the_status_lists_only_the_callers_planner_and_shells_unless_all() {
    let shell = |id: &str, owner: &str| json!({ "id": id, "status": SHELL_RUNNING, "owner": { "kind": "planner", "id": owner } });
    let mut planners: Vec<Value> = (0..30)
        .map(|n| json!({ "id": format!("other-{n}"), "agent": "codex", "seenAt": n }))
        .collect();
    planners.push(json!({ "id": "me", "agent": "claude", "seenAt": 0 }));
    let snapshot = json!({
        "jobs": [],
        "planners": planners,
        "shells": [shell("shell-01", "me"), shell("shell-02", "other-1")],
        "roles": [
            { "name": "any", "agent": "codex" },
            { "name": "mine", "agent": "codex", "orchestrator": "claude" },
            { "name": "theirs", "agent": "codex", "orchestrator": "codex" }
        ]
    });

    let mine = planner_status(snapshot.clone(), Some("me"), false);
    assert_eq!(mine["planners"].as_array().map(Vec::len), Some(1), "{mine}");
    assert_eq!(mine["planners"][0]["id"], "me");
    assert_eq!(mine["omittedPlanners"], json!(30));
    assert_eq!(mine["shells"].as_array().map(Vec::len), Some(1), "{mine}");
    assert_eq!(mine["shells"][0]["id"], "shell-01");
    assert_eq!(mine["omittedShells"], json!(1));
    let roles: Vec<&str> = mine["roles"]
        .as_array()
        .expect("roles")
        .iter()
        .filter_map(|role| role["name"].as_str())
        .collect();
    assert_eq!(roles, ["any", "mine"]);

    let all = planner_status(snapshot, Some("me"), true);
    let listed = all["planners"].as_array().expect("planners");
    assert_eq!(listed.len(), STATUS_PLANNERS_ALL);
    assert_eq!(listed[0]["id"], "me", "the caller comes first");
    assert_eq!(listed[1]["id"], "other-29", "then the most recently seen");
    assert_eq!(all["omittedPlanners"], json!(31 - STATUS_PLANNERS_ALL));
    assert_eq!(all["shells"].as_array().map(Vec::len), Some(2));
    assert_eq!(all["roles"].as_array().map(Vec::len), Some(3));
}

#[test]
fn planners_long_gone_with_nothing_left_are_pruned() {
    let core = core_with(vec![job("job-01", "busy", STATUS_DONE)]);
    let mut inner = guard(&core.inner);
    for id in ["busy", "idle", "fresh"] {
        inner.planners.insert(
            id.into(),
            Planner {
                id: id.into(),
                label: id.into(),
                agent: "claude".into(),
                cwd: None,
            },
        );
    }
    let now = PLANNER_STALE_MS * 10;
    inner.planner_seen.insert("fresh".into(), now - 1000);
    inner.prune_planners(now);
    let mut kept: Vec<&str> = inner.planners.keys().map(String::as_str).collect();
    kept.sort();
    assert_eq!(kept, ["busy", "fresh"]);
}

#[test]
fn the_concurrency_limit_comes_back_from_the_store_before_any_settings_arrive() {
    let dir = std::env::temp_dir().join(format!("alethe-limit-{}", std::process::id()));
    let store = dir.join("orchestrator.json");
    let first = Core::default();
    first.set_store(store.clone());
    first.set_concurrency_limit(2);

    let second = Core::default();
    second.set_store(store);
    second.restore();
    second.set_launcher(Launcher::codex_app_server(PathBuf::from("codex")));
    assert_eq!(second.snapshot()["concurrencyLimit"], json!(2));
    assert!(planner_instructions(&second, None).contains("Up to 2 run at once"));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn only_a_chat_planner_can_offer_a_new_chat() {
    let core = Core::default();
    let named = |list: Value| {
        list.as_array()
            .unwrap()
            .iter()
            .any(|tool| tool["name"] == "alethe_offer_chat")
    };
    assert!(named(tools_for(&core, Some("chat-abc"))));
    assert!(!named(tools_for(&core, Some("pty-1"))));
    assert!(planner_instructions(&core, Some("chat-abc")).contains("alethe_offer_chat"));
    assert!(!planner_instructions(&core, None).contains("alethe_offer_chat"));

    let offer = |planner, arguments: Value| {
        dispatch_tool(
            &core,
            "alethe_offer_chat",
            arguments.as_object().unwrap(),
            planner,
        )
    };
    let good = json!({ "title": "Login form", "brief": "Build the login form" });
    assert_eq!(
        offer(Some("chat-abc"), good.clone()).unwrap()["offered"],
        json!(true)
    );
    assert!(offer(Some("pty-1"), good).is_err());
    assert!(offer(Some("chat-abc"), json!({ "title": "x", "brief": "  " })).is_err());
    assert!(offer(
        Some("chat-abc"),
        json!({ "title": "x", "brief": "y", "agent": "gemini" })
    )
    .is_err());
    assert!(offer(
        Some("chat-abc"),
        json!({ "title": "x", "brief": "y", "agent": "antigravity" })
    )
    .is_ok());
}

#[test]
fn a_restored_blocked_worker_holds_no_slot() {
    let record = Job {
        status: STATUS_BLOCKED.into(),
        ..finished_job(None, "\"never\"", None)
    }
    .record();
    let restored = Job::from_record(&record).expect("restore");
    assert_eq!(restored.status, STATUS_INTERRUPTED);
}

#[test]
fn a_body_that_is_not_json_gets_a_parse_error() {
    let raw = handle_mcp_body(&Core::default(), "{not json", None).expect("a response");
    let response: Value = serde_json::from_str(&raw).expect("json");
    assert_eq!(response["error"]["code"], json!(-32700));
    assert_eq!(response["id"], Value::Null);
}

#[test]
fn worktree_suffixes_differ_between_calls() {
    let first = worktree_suffix();
    assert_eq!(first.len(), 6);
    assert!((0..8).any(|_| worktree_suffix() != first));
}
