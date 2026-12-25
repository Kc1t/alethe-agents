//! OpenCode and Antigravity workers, against stand-ins that replay what the real CLIs print.

use std::path::Path;

use serde_json::{json, Value};

use super::common::{call, job_field, silent_launcher, workspace};
use super::orchestrator_core::{Core, Launcher};

fn events(list: &[Value]) -> String {
    list.iter().map(|event| format!("{event}\n")).collect()
}

fn opencode_turn(text: &str) -> String {
    events(&[
        json!({ "type": "step_start", "sessionID": "ses_1", "part": { "type": "step-start" } }),
        json!({ "type": "text", "sessionID": "ses_1", "part": { "id": "prt_1", "text": text } }),
        json!({ "type": "step_finish", "sessionID": "ses_1", "part": {
            "reason": "stop", "cost": 0,
            "tokens": { "input": 100, "output": 20, "reasoning": 5, "cache": { "read": 1000, "write": 0 } }
        } }),
    ])
}

fn antigravity_turn(text: &str, output_tokens: u64) -> String {
    events(&[
        json!({ "event": "init", "conversation_id": "conv-1", "init": {} }),
        json!({ "event": "result", "result": {
            "conversation_id": "conv-1", "status": "SUCCESS", "response": text,
            "usage": { "input_tokens": 100, "output_tokens": output_tokens, "cache_read_tokens": 0 }
        } }),
    ])
}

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
        json!({ "wait": true, "timeoutMs": 15000 }),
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

/// The rest needs a stand-in that reads its input and keeps a log, which `sh` writes simply.
#[cfg(unix)]
mod scripted {
    use std::time::Duration;

    use super::super::common::wait_for_status;
    use super::*;

    const LIMIT: Duration = Duration::from_secs(10);

    /// Runs `body` with `$log` set to a file that collects one line per thing worth asserting on.
    fn script(kind: &str, dir: &Path, body: &str) -> Launcher {
        let path = dir.join("cli.sh");
        let log = dir.join("log");
        std::fs::write(&path, format!("log='{}'\n{body}", log.display())).expect("write script");
        Launcher {
            kind: kind.into(),
            program: "sh".into(),
            args: vec![path.to_string_lossy().into_owned()],
            env: Vec::new(),
        }
    }

    fn log(dir: &Path) -> Vec<String> {
        std::fs::read_to_string(dir.join("log"))
            .unwrap_or_default()
            .lines()
            .map(ToOwned::to_owned)
            .collect()
    }

    fn wait_for_log(dir: &Path, lines: usize) -> Vec<String> {
        let deadline = std::time::Instant::now() + LIMIT;
        while log(dir).len() < lines && std::time::Instant::now() < deadline {
            std::thread::sleep(Duration::from_millis(30));
        }
        log(dir)
    }

    /// Whether a run continued the session with this message, after the budget notice it may carry.
    fn resumed_with(run: &str, message: &str) -> bool {
        run.contains("|--session ses_1|") && run.trim_end().ends_with(message)
    }

    /// Logs its arguments and prompt, then replays a turn; the first run takes a while.
    fn opencode_script(dir: &Path, first_run: &str) -> Launcher {
        std::fs::write(dir.join("turn.jsonl"), opencode_turn("done")).expect("write turn");
        script(
            "opencode",
            dir,
            &format!(
                "prompt=$(cat | tr '\\n' ' ')\nprintf '%s\\n' \"$PWD|$*|$prompt\" >> \"$log\"\n\
                 head -n 1 '{turn}'\n\
                 case \"$*\" in *--session*) ;; *) {first_run} ;; esac\n\
                 tail -n +2 '{turn}'\n",
                turn = dir.join("turn.jsonl").display()
            ),
        )
    }

    #[test]
    fn opencode_is_told_its_folder_and_reads_the_task_from_its_input() {
        let dir = workspace("opencode-folder");
        let core = Core::default();
        let mut launcher = opencode_script(&dir, "true");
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
        core.set_launcher(opencode_script(&dir, "true"));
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
        core.set_launcher(opencode_script(&dir, "sleep 1"));
        delegate(&core, &dir, "opencode");
        wait_for_log(&dir, 1);
        while job_field(&core, "job-01", "threadId").is_null() {
            std::thread::sleep(Duration::from_millis(20));
        }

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
        core.set_launcher(opencode_script(&dir, "sleep 30"));
        delegate(&core, &dir, "opencode");
        while job_field(&core, "job-01", "threadId").is_null() {
            std::thread::sleep(Duration::from_millis(20));
        }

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
        let late = dir.join("late.txt");
        // An npm install puts a launcher in front of the program that does the work.
        core.set_launcher(opencode_script(
            &dir,
            &format!("sh -c 'sleep 1; touch {}'", late.display()),
        ));
        delegate(&core, &dir, "opencode");
        wait_for_log(&dir, 1);
        call(&core, "alethe_cancel", json!({ "jobIds": ["job-01"] }));

        std::thread::sleep(Duration::from_millis(1800));
        assert_eq!(job_field(&core, "job-01", "status"), "cancelled");
        assert!(!late.exists(), "the program outlived the cancel");
    }

    #[test]
    fn an_exit_without_an_answer_reports_what_the_cli_said() {
        for agent in ["opencode", "antigravity"] {
            let dir = workspace(&format!("{agent}-exit"));
            let core = Core::default();
            core.set_launcher(script(
                agent,
                &dir,
                "echo 'not signed in: run login first' >&2\nexit 3\n",
            ));
            delegate(&core, &dir, agent);
            let deliveries = delivered(&core);

            assert_eq!(deliveries[0]["outcome"], "failed", "{deliveries:?}");
            let text = deliveries[0]["text"].as_str().unwrap_or_default();
            assert!(text.contains("code 3"), "{text}");
            assert!(text.contains("not signed in: run login first"), "{text}");
        }
    }

    /// Answers one turn per line, as the real CLI does, and never closes on its own.
    fn antigravity_script(dir: &Path) -> Launcher {
        std::fs::write(dir.join("1.jsonl"), antigravity_turn("first", 10)).expect("first");
        std::fs::write(dir.join("2.jsonl"), antigravity_turn("second", 25)).expect("second");
        script(
            "antigravity",
            dir,
            &format!(
                "n=0\nwhile read -r line; do n=$((n+1)); printf '%s\\n' \"$*|$line\" >> \"$log\"; \
                 cat '{}/'$n.jsonl; done\n",
                dir.display()
            ),
        )
    }

    #[test]
    fn an_antigravity_worker_takes_its_next_turn_on_the_same_process() {
        let dir = workspace("agy-turns");
        let core = Core::default();
        core.set_launcher(antigravity_script(&dir));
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
        core.set_launcher(antigravity_script(&dir));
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
