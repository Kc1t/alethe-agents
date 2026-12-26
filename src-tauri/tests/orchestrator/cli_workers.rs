//! OpenCode and Antigravity workers, against stand-ins that replay what the real CLIs print.

use std::path::Path;

use serde_json::{json, Value};

use super::cli_stand_ins::{antigravity_turn, events, opencode_turn};
use super::common::{call, job_field, silent_launcher, workspace};
use super::orchestrator_core::{Core, Launcher};

/// Prints a fixed transcript and exits.
fn replay(kind: &str, dir: &Path, transcript: &str) -> Launcher {
    let path = dir.join("transcript.jsonl");
    std::fs::write(&path, transcript).expect("write transcript");
    let path = path.to_string_lossy().into_owned();
    let (program, args) = if cfg!(windows) {
        ("cmd", vec!["/c".into(), "type".into(), path])
    } else {
        ("sh", vec!["-c".into(), format!("cat '{path}'")])
    };
    Launcher {
        kind: kind.into(),
        program: program.into(),
        args,
        env: Vec::new(),
    }
}

fn delegate(core: &Core, dir: &Path, agent: &str) -> Value {
    call(
        core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": ["write b.txt"], "agent": agent }),
    )
}

fn delivered(core: &Core) -> Vec<Value> {
    let checked = call(
        core,
        "alethe_check",
        json!({ "wait": true, "timeoutMs": 45000 }),
    );
    checked["deliveries"]
        .as_array()
        .expect("deliveries")
        .clone()
}

#[test]
fn an_opencode_worker_delivers_its_last_message_when_its_process_ends() {
    let dir = workspace("opencode-done");
    let core = Core::default();
    core.set_launcher(replay("opencode", &dir, &opencode_turn("Created b.txt.")));

    delegate(&core, &dir, "opencode");
    let deliveries = delivered(&core);

    assert_eq!(deliveries.len(), 1, "{deliveries:?}");
    assert_eq!(deliveries[0]["outcome"], "succeeded");
    assert_eq!(deliveries[0]["text"], "Created b.txt.");
    assert_eq!(job_field(&core, "job-01", "threadId"), "ses_1");
    let tokens = job_field(&core, "job-01", "tokens");
    assert_eq!(tokens["total"]["totalTokens"], 1125, "{tokens}");
    assert_eq!(tokens["total"]["outputTokens"], 25, "{tokens}");
    assert_eq!(job_field(&core, "job-01", "costUsd"), Value::Null);
}

#[test]
fn an_opencode_error_fails_the_worker_and_says_why() {
    let dir = workspace("opencode-error");
    let core = Core::default();
    let transcript = events(&[json!({
        "type": "error", "sessionID": "ses_1",
        "error": { "type": "provider.no-route", "message": "Model unavailable: nope/none" }
    })]);
    core.set_launcher(replay("opencode", &dir, &transcript));

    delegate(&core, &dir, "opencode");
    let deliveries = delivered(&core);

    assert_eq!(deliveries[0]["outcome"], "failed", "{deliveries:?}");
    let text = deliveries[0]["text"].as_str().unwrap_or_default();
    assert!(text.starts_with("Model unavailable: nope/none"), "{text}");
}

#[test]
fn an_antigravity_error_fails_the_worker_and_says_why() {
    let dir = workspace("agy-error");
    let core = Core::default();
    let transcript = events(&[json!({ "event": "result", "result": {
        "conversation_id": "conv-1", "status": "ERROR", "response": "", "error": "model not found"
    } })]);
    core.set_launcher(replay("antigravity", &dir, &transcript));

    delegate(&core, &dir, "antigravity");
    let deliveries = delivered(&core);

    assert_eq!(deliveries[0]["outcome"], "failed", "{deliveries:?}");
    assert_eq!(deliveries[0]["text"], "model not found");
}

#[test]
fn agy_is_another_name_for_antigravity() {
    let dir = workspace("agy-alias");
    let core = Core::default();
    core.set_launcher(replay("antigravity", &dir, &antigravity_turn("ok", 10)));

    delegate(&core, &dir, "agy");

    assert_eq!(delivered(&core)[0]["outcome"], "succeeded");
    assert_eq!(job_field(&core, "job-01", "agent"), "antigravity");
}

#[test]
fn what_these_clis_cannot_do_is_refused_before_a_worker_exists() {
    let dir = workspace("cli-refusals");
    let core = Core::default();
    for (agent, option, value) in [
        ("opencode", "readOnly", json!(true)),
        ("antigravity", "readOnly", json!(true)),
        ("opencode", "askForApproval", json!(true)),
        ("agy", "askForApproval", json!(true)),
        ("opencode", "effort", json!("high")),
    ] {
        let mut arguments =
            json!({ "cwd": dir.to_string_lossy(), "tasks": ["look"], "agent": agent });
        arguments[option] = value;
        let refused = call(&core, "alethe_delegate", arguments);
        let error = refused["error"].as_str().unwrap_or_default();
        assert!(error.contains(option), "{agent} {option}: {refused}");
    }
    assert_eq!(core.counts(), (0, 0));
}

#[test]
fn a_call_without_an_agent_runs_on_a_cli_that_is_installed() {
    let dir = workspace("default-agent");
    let core = Core::default();
    core.set_launcher(replay("opencode", &dir, &opencode_turn("ok")));
    let task = json!({ "cwd": dir.to_string_lossy(), "tasks": ["look"] });
    call(&core, "alethe_delegate", task.clone());
    assert_eq!(job_field(&core, "job-01", "agent"), "opencode");

    core.set_launcher(silent_launcher());
    call(&core, "alethe_delegate", task);
    assert_eq!(job_field(&core, "job-02", "agent"), "codex");
    call(&core, "alethe_cancel", json!({ "jobIds": ["job-02"] }));
}

/// These need a stand-in that reads its input and keeps a log.
mod scripted {
    use std::time::{Duration, Instant};

    use super::super::cli_stand_ins::{
        antigravity, antigravity_stuck_at_first, opencode, refuses, FirstRun,
    };
    use super::super::common::wait_for_status;
    use super::*;

    /// Room for a Windows runner to start PowerShell.
    const LIMIT: Duration = Duration::from_secs(45);

    fn log(dir: &Path) -> Vec<String> {
        std::fs::read_to_string(dir.join("log"))
            .unwrap_or_default()
            .lines()
            .map(ToOwned::to_owned)
            .collect()
    }

    fn wait_for_log(dir: &Path, lines: usize) -> Vec<String> {
        wait_until("the stand-in's log", || log(dir).len() >= lines);
        log(dir)
    }

    fn wait_until(what: &str, ready: impl Fn() -> bool) {
        let deadline = Instant::now() + LIMIT;
        while !ready() {
            assert!(Instant::now() < deadline, "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    fn wait_for_session(core: &Core) {
        wait_until("the session", || {
            !job_field(core, "job-01", "threadId").is_null()
        });
    }

    /// Whether a run continued the session with this message, after the budget notice it may carry.
    fn resumed_with(run: &str, message: &str) -> bool {
        run.contains("|--session ses_1|") && run.trim_end().ends_with(message)
    }

    #[cfg(unix)]
    #[test]
    fn opencode_is_told_its_folder_and_reads_the_task_from_its_input() {
        let dir = workspace("opencode-folder");
        let core = Core::default();
        let mut launcher = opencode(&dir, &FirstRun::Answers);
        // `sh` sets PWD itself, so the stand-in reports what it was given before that.
        launcher.args = vec![
            "-c".into(),
            format!("printenv PWD > '{}'", dir.join("pwd").display()),
        ];
        core.set_launcher(launcher);
        delegate(&core, &dir, "opencode");
        delivered(&core);

        let told = std::fs::read_to_string(dir.join("pwd")).unwrap_or_default();
        let same = |path: &str| Path::new(path).canonicalize().ok();
        assert_eq!(same(told.trim()), dir.canonicalize().ok(), "{told}");
    }

    #[test]
    fn more_work_for_an_opencode_worker_resumes_its_session() {
        let dir = workspace("opencode-send");
        let core = Core::default();
        core.set_launcher(opencode(&dir, &FirstRun::Answers));
        delegate(&core, &dir, "opencode");
        assert_eq!(delivered(&core).len(), 1);

        let sent = call(
            &core,
            "alethe_send",
            json!({ "jobId": "job-01", "message": "now c.txt" }),
        );
        assert_eq!(sent["revived"], "job-01", "{sent}");
        let runs = wait_for_log(&dir, 2);
        assert!(!runs[0].contains("--session"), "{runs:?}");
        assert!(runs[0].contains("write b.txt"), "{runs:?}");
        assert!(resumed_with(&runs[1], "now c.txt"), "{runs:?}");
        assert!(wait_for_status(&core, "job-01", "done", LIMIT));
    }

    #[test]
    fn a_message_for_a_busy_opencode_worker_waits_for_its_turn_to_end() {
        let dir = workspace("opencode-queued");
        let core = Core::default();
        core.set_launcher(opencode(&dir, &FirstRun::TakesSeconds(1)));
        delegate(&core, &dir, "opencode");
        wait_for_log(&dir, 1);
        wait_for_session(&core);

        let sent = call(
            &core,
            "alethe_send",
            json!({ "jobId": "job-01", "message": "now c.txt" }),
        );
        assert_eq!(sent["queued"], "job-01", "{sent}");
        let deliveries = delivered(&core);

        assert_eq!(deliveries.len(), 2, "one per turn: {deliveries:?}");
        let runs = log(&dir);
        assert!(resumed_with(&runs[1], "now c.txt"), "{runs:?}");
        assert_eq!(core.counts(), (0, 0));
    }

    #[test]
    fn steering_an_opencode_worker_restarts_it_on_the_correction_and_reports_once() {
        let dir = workspace("opencode-steer");
        let core = Core::default();
        core.set_launcher(opencode(&dir, &FirstRun::TakesSeconds(60)));
        delegate(&core, &dir, "opencode");
        wait_for_session(&core);

        let steered = call(
            &core,
            "alethe_steer",
            json!({ "jobId": "job-01", "message": "use c.txt instead" }),
        );
        assert_eq!(steered["steered"], "job-01", "{steered}");
        let deliveries = delivered(&core);

        assert_eq!(deliveries.len(), 1, "{deliveries:?}");
        assert_eq!(deliveries[0]["outcome"], "succeeded");
        let runs = log(&dir);
        assert_eq!(runs.len(), 2, "{runs:?}");
        assert!(resumed_with(&runs[1], "use c.txt instead"), "{runs:?}");
    }

    #[test]
    fn cancelling_an_opencode_worker_ends_what_its_launcher_started() {
        let dir = workspace("opencode-cancel");
        let core = Core::default();
        // An npm install puts a launcher in front of the program that does the work.
        core.set_launcher(opencode(&dir, &FirstRun::WritesLate));
        delegate(&core, &dir, "opencode");
        wait_for_session(&core);
        call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));

        std::thread::sleep(Duration::from_secs(if cfg!(windows) { 6 } else { 2 }));
        assert_eq!(job_field(&core, "job-01", "status"), "cancelled");
        assert!(
            !dir.join("late.txt").exists(),
            "the program outlived the cancel"
        );
    }

    /// The CLI is asked for its help before its first worker, which leaves room to cancel.
    #[cfg(unix)]
    #[test]
    fn a_worker_cancelled_while_its_cli_starts_never_works() {
        use std::os::unix::fs::PermissionsExt;
        let dir = workspace("opencode-cancel-early");
        let cli = dir.join("opencode");
        std::fs::write(
            &cli,
            format!(
                "#!/bin/sh\ncase \"$*\" in *--help*) touch '{dir}/asked'; sleep 1; exit ;; esac\n\
                 sleep 1; touch '{dir}/late.txt'\n",
                dir = dir.display()
            ),
        )
        .expect("write CLI");
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).expect("runnable");
        let core = Core::default();
        core.set_launcher(Launcher::opencode_run(cli));

        let (starting, folder) = (core.clone(), dir.clone());
        let start = std::thread::spawn(move || delegate(&starting, &folder, "opencode"));
        wait_until("the help", || dir.join("asked").exists());
        call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));
        start.join().expect("delegated");

        std::thread::sleep(Duration::from_secs(2));
        assert_eq!(job_field(&core, "job-01", "status"), "cancelled");
        assert!(
            !dir.join("late.txt").exists(),
            "the cancelled worker worked"
        );
    }

    #[test]
    fn a_stopped_process_that_ends_late_does_not_end_the_one_after_it() {
        let dir = workspace("agy-late-exit");
        let core = Core::default();
        core.set_launcher(antigravity_stuck_at_first(&dir));
        delegate(&core, &dir, "antigravity");
        wait_for_session(&core);

        call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));
        let sent = call(
            &core,
            "alethe_send",
            json!({ "jobId": "job-01", "message": "try again" }),
        );
        assert_eq!(sent["revived"], "job-01", "{sent}");
        assert!(wait_for_status(&core, "job-01", "done", LIMIT));
        std::thread::sleep(Duration::from_secs(1));

        // Still there and still reachable, so the next message goes to the same process.
        let sent = call(
            &core,
            "alethe_send",
            json!({ "jobId": "job-01", "message": "more" }),
        );
        assert_eq!(sent["sent"], "job-01", "{sent}");
        call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));
    }

    #[test]
    fn steering_an_antigravity_worker_restarts_it_on_the_correction() {
        let dir = workspace("agy-steer");
        let core = Core::default();
        core.set_launcher(antigravity_stuck_at_first(&dir));
        delegate(&core, &dir, "antigravity");
        wait_for_session(&core);

        let steered = call(
            &core,
            "alethe_steer",
            json!({ "jobId": "job-01", "message": "use c.txt instead" }),
        );
        assert_eq!(steered["steered"], "job-01", "{steered}");
        let deliveries = delivered(&core);

        assert_eq!(deliveries.len(), 1, "{deliveries:?}");
        assert_eq!(deliveries[0]["text"], "second try");
        let runs = log(&dir);
        assert!(runs[1].starts_with("--conversation conv-1|"), "{runs:?}");
        assert!(runs[1].contains("use c.txt instead"), "{runs:?}");
        call(&core, "alethe_release", json!({ "jobIds": ["job-01"] }));
    }

    #[test]
    fn an_exit_without_an_answer_reports_what_the_cli_said() {
        for agent in ["opencode", "antigravity"] {
            let dir = workspace(&format!("{agent}-exit"));
            let core = Core::default();
            core.set_launcher(refuses(agent, &dir, "not signed in: run login first"));
            delegate(&core, &dir, agent);
            let deliveries = delivered(&core);

            assert_eq!(deliveries[0]["outcome"], "failed", "{deliveries:?}");
            let text = deliveries[0]["text"].as_str().unwrap_or_default();
            assert!(text.contains("code 3"), "{text}");
            assert!(text.contains("not signed in: run login first"), "{text}");
        }
    }

    #[test]
    fn an_antigravity_worker_takes_its_next_turn_on_the_same_process() {
        let dir = workspace("agy-turns");
        let core = Core::default();
        core.set_launcher(antigravity(&dir));
        delegate(&core, &dir, "antigravity");
        let first = delivered(&core);
        assert_eq!(first[0]["text"], "first", "{first:?}");

        let sent = call(
            &core,
            "alethe_send",
            json!({ "jobId": "job-01", "message": "again" }),
        );
        assert_eq!(sent["sent"], "job-01", "{sent}");
        assert!(wait_for_status(&core, "job-01", "done", LIMIT));

        let lines = log(&dir);
        assert_eq!(lines.len(), 2, "{lines:?}");
        assert!(lines.iter().all(|line| line.starts_with('|')), "{lines:?}");
        assert!(lines[1].contains(r#""event":"user""#), "{lines:?}");
        assert!(lines[1].contains(r#""text":"again""#), "{lines:?}");
        // The CLI counts from the start of the conversation, so the second total is not added.
        let tokens = job_field(&core, "job-01", "tokens");
        assert_eq!(tokens["total"]["outputTokens"], 25, "{tokens}");
        assert_eq!(tokens["last"]["outputTokens"], 15, "{tokens}");
        call(&core, "alethe_release", json!({ "jobIds": ["job-01"] }));
    }

    #[test]
    fn the_model_the_effort_and_the_session_reach_the_command_line() {
        let dir = workspace("agy-args");
        let core = Core::default();
        core.set_launcher(antigravity(&dir));
        call(
            &core,
            "alethe_delegate",
            json!({
                "cwd": dir.to_string_lossy(), "tasks": ["look"], "agent": "agy",
                "model": "gemini-helium-high", "effort": "high"
            }),
        );
        delivered(&core);

        let lines = log(&dir);
        assert!(
            lines[0].starts_with("--model gemini-helium-high --effort high|"),
            "{lines:?}"
        );
        call(&core, "alethe_release", json!({ "jobIds": ["job-01"] }));
    }
}
