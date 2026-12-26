use std::path::PathBuf;
use std::process::Command;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};

use super::common::{call, workspace};
use super::orchestrator_core::{Core, Launcher};

/// One check blocks for at most 45 seconds, so waiting on real workers means calling again,
/// acknowledging what already arrived, until nothing is left running.
fn check_until_settled(core: &Core) -> (Value, Vec<Value>) {
    let mut deliveries = Vec::new();
    let mut ack = Value::Null;
    loop {
        let checked = call(core, "alethe_check", json!({ "wait": true, "ack": ack }));
        deliveries.extend(
            checked["deliveries"]
                .as_array()
                .expect("deliveries")
                .iter()
                .cloned(),
        );
        ack = checked["ack"].clone();
        if checked["workersStillBusy"] == json!(0) {
            return (checked, deliveries);
        }
    }
}

fn codex_launcher() -> Launcher {
    let output = Command::new("where")
        .arg("codex")
        .output()
        .expect("where codex");
    let found = String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .find(|line| line.to_ascii_lowercase().ends_with(".cmd"))
        .map(ToOwned::to_owned)
        .expect("codex on PATH");
    Launcher::codex_app_server(PathBuf::from(found))
}

struct PeakWatcher {
    peak: Arc<Mutex<usize>>,
    stop: Arc<Mutex<bool>>,
    handle: Option<thread::JoinHandle<()>>,
}

impl PeakWatcher {
    fn start(core: Core) -> Self {
        let peak = Arc::new(Mutex::new(0usize));
        let stop = Arc::new(Mutex::new(false));
        let sampled = Arc::clone(&peak);
        let stopped = Arc::clone(&stop);
        let handle = thread::spawn(move || loop {
            let (running, _) = core.counts();
            {
                let mut peak = sampled.lock().expect("peak");
                *peak = (*peak).max(running);
            }
            if *stopped.lock().expect("stop") {
                break;
            }
            thread::sleep(Duration::from_millis(50));
        });
        Self {
            peak,
            stop,
            handle: Some(handle),
        }
    }

    fn finish(mut self) -> usize {
        *self.stop.lock().expect("stop") = true;
        if let Some(handle) = self.handle.take() {
            let _ = handle.join();
        }
        let peak = *self.peak.lock().expect("peak");
        peak
    }
}

// The Orchestration settings list the models Codex offers. Codex shuts down on end of input, so
// asking and closing at once never got an answer ("codex did not list its models in time").
#[test]
#[ignore = "spawns the real codex app-server"]
fn the_installed_codex_lists_its_models() {
    let core = Core::default();
    core.set_launcher(codex_launcher());
    let models = core.list_codex_models().expect("a model list");
    let listed = models.as_array().expect("a list");
    assert!(!listed.is_empty(), "{models}");
    assert!(
        listed.iter().all(|model| model["efforts"].is_array()),
        "{models}"
    );
}

#[test]
#[ignore = "spawns real codex workers"]
fn two_workers_overlap_and_check_waits_for_both() {
    let core = Core::default();
    core.set_launcher(codex_launcher());
    let dir = workspace("parallel");
    let watcher = PeakWatcher::start(core.clone());

    let delegated = call(
        &core,
        "alethe_delegate",
        json!({
            "cwd": dir.to_string_lossy(),
            "tasks": [
                "Create a file ALPHA.txt whose entire content is the word ALPHA.",
                "Create a file BETA.txt whose entire content is the word BETA."
            ]
        }),
    );
    assert_eq!(delegated["accepted"], json!(2), "{delegated}");

    let (checked, deliveries) = check_until_settled(&core);
    let peak = watcher.finish();

    assert_eq!(
        checked["workersStillBusy"],
        json!(0),
        "untilAllSettled returned early: {checked}"
    );
    assert_eq!(
        deliveries.len(),
        2,
        "both workers must land: {deliveries:?}"
    );
    assert_eq!(peak, 2, "the workers never overlapped");
    assert!(
        dir.join("ALPHA.txt").exists(),
        "ALPHA.txt missing: {checked}"
    );
    assert!(dir.join("BETA.txt").exists(), "BETA.txt missing: {checked}");

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
#[ignore = "spawns real codex workers"]
fn the_queue_never_breaches_the_concurrency_limit() {
    let core = Core::default();
    core.set_launcher(codex_launcher());
    core.set_concurrency_limit(2);
    let dir = workspace("queue");
    let watcher = PeakWatcher::start(core.clone());

    let tasks: Vec<String> = (1..=4)
        .map(|index| {
            format!("Create a file Q{index}.txt whose entire content is the number {index}.")
        })
        .collect();
    let delegated = call(
        &core,
        "alethe_delegate",
        json!({ "cwd": dir.to_string_lossy(), "tasks": tasks }),
    );
    assert_eq!(delegated["accepted"], json!(4), "{delegated}");

    let (running, queued) = core.counts();
    assert!(running <= 2, "started {running} workers over the limit");
    assert_eq!(queued, 2, "the remainder must queue");

    let (_, deliveries) = check_until_settled(&core);
    let peak = watcher.finish();

    assert_eq!(peak, 2, "the limit was breached, peak was {peak}");
    assert_eq!(
        deliveries.len(),
        4,
        "every queued job must drain: {deliveries:?}"
    );

    let _ = std::fs::remove_dir_all(&dir);
}

/// The installed CLI, found the way a shell on this system would.
fn installed(cli: &str) -> PathBuf {
    let finder = if cfg!(windows) { "where" } else { "which" };
    let output = Command::new(finder).arg(cli).output().expect("a finder");
    let found = String::from_utf8_lossy(&output.stdout)
        .lines()
        .map(str::trim)
        .find(|line| !cfg!(windows) || line.to_ascii_lowercase().ends_with(".cmd"))
        .map(ToOwned::to_owned)
        .unwrap_or_else(|| panic!("{cli} on PATH"));
    PathBuf::from(found)
}

/// Delegates, corrects the worker mid-turn, then gives it more work: the whole life of a worker,
/// in the folder it was given and nowhere else.
fn a_real_worker_works_is_corrected_and_continues(agent: &str, model: &str, launcher: Launcher) {
    let core = Core::default();
    core.set_launcher(launcher);
    let dir = workspace(&format!("real-{agent}"));
    call(
        &core,
        "alethe_delegate",
        json!({
            "cwd": dir.to_string_lossy(), "agent": agent, "model": model,
            "tasks": ["Run the shell command `sleep 20`, wait for it, and then create a file named \
                       blue.txt containing hi. Do nothing else."]
        }),
    );
    let deadline = std::time::Instant::now() + Duration::from_secs(40);
    let running = |core: &Core| {
        core.job_activity("job-01")["items"]
            .as_array()
            .is_some_and(|items| items.iter().any(|item| item["kind"] == "command"))
    };
    // OpenCode names a command only once it ended, so for it a while on its session has to do.
    let started = std::time::Instant::now();
    while !running(&core) && std::time::Instant::now() < deadline {
        let known = !super::common::job_field(&core, "job-01", "threadId").is_null();
        if agent == "opencode" && known && started.elapsed() > Duration::from_secs(8) {
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    let steered = call(
        &core,
        "alethe_steer",
        json!({ "jobId": "job-01", "message": "Change of plan: do not sleep and do not create \
                 blue.txt. Create red.txt containing hi instead, right now." }),
    );
    assert_eq!(steered["steered"], "job-01", "{steered}");
    let (_, deliveries) = check_until_settled(&core);
    assert_eq!(deliveries.len(), 1, "{deliveries:#?}");
    assert_eq!(deliveries[0]["outcome"], "succeeded", "{deliveries:#?}");
    assert!(dir.join("red.txt").exists(), "{deliveries:#?}");
    assert!(!dir.join("blue.txt").exists(), "{deliveries:#?}");

    call(
        &core,
        "alethe_send",
        json!({ "jobId": "job-01", "message": "Now create green.txt with the name of the other \
                 file you created in it." }),
    );
    let (_, deliveries) = check_until_settled(&core);
    assert_eq!(deliveries[0]["outcome"], "succeeded", "{deliveries:#?}");
    let green = std::fs::read_to_string(dir.join("green.txt")).expect("green.txt");
    assert!(green.contains("red"), "it kept its context: {green}");

    let board = core.snapshot();
    println!("{agent}: {}", board["jobs"][0]["tokens"]);
    println!("{agent}: {}", core.job_activity("job-01")["items"]);
    call(&core, "alethe_release", json!({ "jobIds": ["job-01"] }));
    thread::sleep(Duration::from_millis(300));
    assert!(!dir.join("blue.txt").exists());
}

#[test]
#[ignore = "spawns a real opencode worker"]
fn a_real_opencode_worker_is_corrected_and_continues() {
    let launcher = Launcher::opencode_run(installed("opencode"));
    a_real_worker_works_is_corrected_and_continues(
        "opencode",
        "opencode/deepseek-v4.1-flash-free",
        launcher,
    );
}

#[test]
#[ignore = "spawns a real antigravity worker"]
fn a_real_antigravity_worker_is_corrected_and_continues() {
    let launcher = Launcher::antigravity_headless(installed("agy"));
    a_real_worker_works_is_corrected_and_continues("antigravity", "gemini-helium-low", launcher);
}
