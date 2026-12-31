use super::*;

pub(super) fn finished_job(
    worktree: Option<&str>,
    approval_policy: &str,
    timeout_ms: Option<u64>,
) -> Job {
    Job {
        id: "job-07".into(),
        planner_id: Some("planner-a".into()),
        agent: "claude".into(),
        run_id: "run-03".into(),
        run_label: Some("fix the parser".into()),
        spec: "Make the parser accept trailing commas.".into(),
        cwd: worktree.unwrap_or("C:/repo/app").into(),
        status: STATUS_FAILED.into(),
        thread_id: Some("thread-1".into()),
        active_turn_id: None,
        reply: String::new(),
        report: String::new(),
        plan: Vec::new(),
        diff: None,
        tokens: None,
        cost_usd: None,
        quota: None,
        outcome: Some("failed".into()),
        started_at: Some(1),
        ended_at: Some(2),
        worktree: worktree.map(Into::into),
        timeout_ms,
        approval_policy: approval_policy.into(),
        sandbox: "workspace-write".into(),
        web_search: true,
        pending: None,
        child: None,
        stdin: None,
        inbox: VecDeque::new(),
        routing: None,
        awaiting_steer: false,
        run: 0,
        next_request_id: 10,
        superseded_by: None,
        turn: 0,
        turn_request_id: None,
        role: None,
        model: None,
        running_model: None,
        effort: None,
        rules_name: None,
        playbook: None,
    }
}

// The board's Restart runs the same request again as a new worker (#242).
#[test]
fn restart_repeats_the_original_request() {
    let arguments = restart_arguments(&finished_job(None, "\"never\"", Some(900_000)));

    assert_eq!(
        arguments["tasks"],
        json!(["Make the parser accept trailing commas."])
    );
    assert_eq!(arguments["agent"], json!("claude"));
    assert_eq!(arguments["cwd"], json!("C:/repo/app"));
    assert_eq!(arguments["label"], json!("fix the parser"));
    assert_eq!(arguments["isolate"], json!(false));
    assert_eq!(arguments["askForApproval"], json!(false));
    assert_eq!(arguments["webSearch"], json!(true));
    assert_eq!(arguments["timeoutSeconds"], json!(900));
}

#[test]
fn restart_of_an_isolated_worker_gets_a_fresh_worktree_of_the_same_repository() {
    let worktree = PathBuf::from("C:/repo")
        .join(".alethe")
        .join("worktrees")
        .join("job-07");
    let arguments = restart_arguments(&finished_job(
        Some(&worktree.to_string_lossy()),
        "{\"granular\":{\"sandbox_approval\":true}}",
        None,
    ));

    assert_eq!(
        arguments["cwd"],
        json!(PathBuf::from("C:/repo").to_string_lossy())
    );
    assert_eq!(arguments["isolate"], json!(true));
    assert_eq!(arguments["askForApproval"], json!(true));
    assert_eq!(arguments["timeoutSeconds"], json!(0));
}

// A worker restarts on the model, effort and sandbox it was delegated with, or on its role.
#[test]
fn restart_keeps_the_model_effort_read_only_or_role_of_the_worker() {
    let delegated = Job {
        agent: "codex".into(),
        model: Some("gpt-6-astra".into()),
        effort: Some("high".into()),
        sandbox: SANDBOX_READ_ONLY.into(),
        ..finished_job(None, "\"never\"", Some(900_000))
    };
    let arguments = restart_arguments(&delegated);
    assert_eq!(arguments["agent"], json!("codex"));
    assert_eq!(arguments["model"], json!("gpt-6-astra"));
    assert_eq!(arguments["effort"], json!("high"));
    assert_eq!(arguments["readOnly"], json!(true));

    let reviewer = Job {
        role: Some("reviewer".into()),
        ..delegated
    };
    let arguments = restart_arguments(&reviewer);
    assert_eq!(arguments["role"], json!("reviewer"));
    for field in ROLE_FIELDS {
        assert!(
            !arguments.contains_key(field),
            "{field} is the role's to set"
        );
    }
}

// A restored worker restarts with the budget it was given, not the default one (#242).
#[test]
fn a_saved_worker_keeps_its_timeout() {
    for timeout_ms in [None, Some(1_800_000)] {
        let saved = finished_job(None, "\"never\"", timeout_ms).record();
        let restored = Job::from_record(&saved).expect("restore");
        assert_eq!(restored.timeout_ms, timeout_ms);
    }

    let mut legacy = finished_job(None, "\"never\"", None).record();
    legacy.as_object_mut().unwrap().remove("timeoutMs");
    let restored = Job::from_record(&legacy).expect("restore");
    assert_eq!(restored.timeout_ms, Some(DEFAULT_JOB_TIMEOUT_MS));
}

/// One slot, taken by a running worker, and a second worker waiting for it. The directory does
/// not exist and no launcher is registered, so nothing can really start if the queue drains.
fn core_with_a_queued_worker() -> Core {
    let core = Core::default();
    {
        let mut inner = guard(&core.inner);
        inner.max_concurrent = 1;
        for (id, status) in [("job-01", STATUS_RUNNING), ("job-02", STATUS_QUEUED)] {
            let job = Job {
                id: id.into(),
                status: status.into(),
                cwd: "Z:/alethe-test/missing".into(),
                worktree: None,
                ended_at: None,
                ..finished_job(None, "\"never\"", Some(900_000))
            };
            inner.jobs.insert(id.into(), job);
            inner.order.push(id.into());
        }
        inner.queue.push_back("job-02".into());
        inner.job_counter = 2;
    }
    core
}

// Stopping a worker that never got a slot must not free one, nor leave it in the queue (#242).
#[test]
fn stopping_a_queued_worker_does_not_start_it() {
    let core = core_with_a_queued_worker();
    let mut arguments = Map::new();
    arguments.insert("jobIds".into(), json!(["job-02"]));

    call_tool(&core, "alethe_cancel", &arguments, None).expect("cancel");

    let inner = guard(&core.inner);
    assert_eq!(inner.jobs["job-02"].status, STATUS_CANCELLED);
    assert_eq!(inner.running(), 1);
    assert!(inner.queue.is_empty());
}

#[test]
fn restarting_a_queued_worker_leaves_one_worker_waiting() {
    let core = core_with_a_queued_worker();

    restart_job(&core, "job-02").expect("restart");

    let inner = guard(&core.inner);
    assert_eq!(inner.jobs["job-02"].status, STATUS_CANCELLED);
    assert_eq!(inner.running(), 1);
    let waiting: Vec<&String> = inner.queue.iter().collect();
    assert_eq!(waiting.len(), 1);
    assert_ne!(waiting[0], "job-02");
    assert_eq!(inner.jobs[waiting[0].as_str()].status, STATUS_QUEUED);
}

// The board's Restart stops the old worker first, so it has to know that a new one can start.
#[test]
fn a_worker_whose_agent_was_turned_off_since_is_not_stopped_to_restart_it() {
    let core = core_with_a_queued_worker();
    core.apply_settings(
        serde_json::from_value(json!({
            "maxConcurrent": 1, "defaultTimeoutSeconds": 900, "turnedOff": ["claude"]
        }))
        .expect("settings"),
    );

    let refused = restart_job(&core, "job-02").unwrap_err();

    assert!(
        refused.contains("the person turned claude off"),
        "{refused}"
    );
    assert_eq!(guard(&core.inner).jobs["job-02"].status, STATUS_QUEUED);
}

use super::{
    codex_models, disable_plugins, guard, thread_resume_params, thread_start_params, Backend, Core,
    OrchestrationSettings,
};
use serde_json::json;

// The model, effort and sandbox a worker was delegated with reach its Codex thread (#252).
#[test]
fn a_codex_thread_starts_on_the_delegated_model_effort_and_sandbox() {
    let params = thread_start_params(
        "/repo",
        "\"never\"",
        "read-only",
        false,
        Some("gpt-6-astra"),
        Some("high"),
    );
    assert_eq!(params["model"], "gpt-6-astra");
    assert_eq!(params["config"]["model_reasoning_effort"], "high");
    assert_eq!(params["sandbox"], "read-only");
    assert_eq!(params["approvalPolicy"], "never");
    assert_eq!(params["config"]["tools"]["web_search"]["mode"], "disabled");
}

#[test]
fn a_codex_thread_without_options_keeps_the_cli_defaults() {
    let params = thread_start_params("/repo", "\"never\"", "workspace-write", true, None, None);
    assert!(params.get("model").is_none(), "{params}");
    assert!(
        params["config"].get("model_reasoning_effort").is_none(),
        "{params}"
    );
    assert_eq!(params["sandbox"], "workspace-write");
    assert_eq!(params["config"]["tools"]["web_search"]["mode"], "live");
}

// Plugins listed in the Orchestration settings are off in a worker's thread (#266).
#[test]
fn a_codex_worker_thread_starts_without_the_listed_plugins() {
    let mut params = thread_start_params("/repo", "\"never\"", "read-only", false, None, None);
    disable_plugins(&mut params, &["ecc@ecc".into(), "ponytail@ponytail".into()]);
    assert_eq!(params["config"]["plugins"]["ecc@ecc"]["enabled"], false);
    assert_eq!(
        params["config"]["plugins"]["ponytail@ponytail"]["enabled"],
        false
    );
    assert_eq!(params["config"]["tools"]["web_search"]["mode"], "disabled");

    let mut untouched = thread_start_params("/repo", "\"never\"", "read-only", false, None, None);
    disable_plugins(&mut untouched, &[]);
    assert!(untouched["config"].get("plugins").is_none(), "{untouched}");
}

#[test]
fn the_settings_carry_the_plugins_workers_start_without() {
    let core = Core::default();
    let settings: OrchestrationSettings = serde_json::from_value(json!({
        "maxConcurrent": 4,
        "defaultTimeoutSeconds": 900,
        "workerDisabledPlugins": ["ecc@ecc"]
    }))
    .expect("settings");
    core.apply_settings(settings);
    assert_eq!(
        guard(&core.inner).worker_disabled_plugins,
        vec!["ecc@ecc".to_string()]
    );

    // Settings saved before the list existed still parse.
    let older: OrchestrationSettings =
        serde_json::from_value(json!({ "maxConcurrent": 4, "defaultTimeoutSeconds": 900 }))
            .expect("older settings");
    assert!(older.worker_disabled_plugins.is_empty());
}

// A worker picked up again after its process died must not lose its read-only sandbox.
#[test]
fn a_resumed_codex_thread_keeps_its_model_effort_and_sandbox() {
    let params = thread_resume_params(
        "thread-1",
        "/repo",
        "\"never\"",
        "read-only",
        false,
        Some("gpt-6-astra"),
        Some("high"),
    );
    assert_eq!(params["threadId"], "thread-1");
    assert_eq!(params["model"], "gpt-6-astra");
    assert_eq!(params["config"]["model_reasoning_effort"], "high");
    assert_eq!(params["sandbox"], "read-only");
}

// Preferences list the models Codex reports, with the efforts each one accepts (#254).
#[test]
fn the_codex_model_list_keeps_visible_models_and_their_efforts() {
    let result = json!({
        "data": [
            {
                "id": "gpt-6.1-sol",
                "model": "gpt-6.1-sol",
                "displayName": "GPT-6.1 Sol",
                "defaultReasoningEffort": "low",
                "supportedReasoningEfforts": [
                    { "reasoningEffort": "low", "description": "fast" },
                    { "reasoningEffort": "high", "description": "deep" }
                ],
                "hidden": false
            },
            {
                "id": "internal",
                "model": "internal",
                "displayName": "Internal",
                "defaultReasoningEffort": "medium",
                "supportedReasoningEfforts": [],
                "hidden": true
            }
        ],
        "nextCursor": null
    });
    assert_eq!(
        codex_models(&result),
        json!([{
            "model": "gpt-6.1-sol",
            "name": "GPT-6.1 Sol",
            "defaultEffort": "low",
            "efforts": ["low", "high"]
        }])
    );
}

#[test]
fn a_claude_worker_is_launched_on_the_delegated_model() {
    assert_eq!(
        Backend::Claude.worker_args(Some("session-1"), Some("claude-sonnet-5-5"), Some("high")),
        [
            "--resume",
            "session-1",
            "--model",
            "claude-sonnet-5-5",
            "--effort",
            "high"
        ]
    );
    assert!(Backend::Claude.worker_args(None, None, None).is_empty());
}
