use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};

use super::orchestrator_core::{handle_mcp_body, Core, Launcher, OrchestrationSettings, ShellHost};

pub(crate) fn rpc(core: &Core, id: u32, method: &str, params: Value) -> Value {
    rpc_as(core, None, id, method, params)
}

/// The request as the agent terminal registered as `planner` sends it.
pub(crate) fn rpc_as(
    core: &Core,
    planner: Option<&str>,
    id: u32,
    method: &str,
    params: Value,
) -> Value {
    let body = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
    let raw = handle_mcp_body(core, &body.to_string(), planner).expect("a response");
    serde_json::from_str(&raw).expect("valid json")
}

pub(crate) fn call(core: &Core, name: &str, arguments: Value) -> Value {
    call_as(core, None, name, arguments)
}

/// Like `call`, but on behalf of a named planner - for tools whose behaviour depends on which
/// planner is calling, such as `alethe_open_shell` adopting an already-running shell.
pub(crate) fn call_as(core: &Core, planner: Option<&str>, name: &str, arguments: Value) -> Value {
    let response = rpc_as(
        core,
        planner,
        10,
        "tools/call",
        json!({ "name": name, "arguments": arguments }),
    );
    let text = response["result"]["content"][0]["text"]
        .as_str()
        .expect("tool text")
        .to_string();
    if response["result"]["isError"] == json!(true) {
        return json!({ "error": text });
    }
    serde_json::from_str(&text).unwrap_or_else(|_| json!({ "raw": text }))
}

#[derive(Default)]
pub(crate) struct FakeShellHost {
    pub(crate) calls: Mutex<Vec<String>>,
    pub(crate) printed: Mutex<String>,
    pub(crate) refuse_open: bool,
}

impl ShellHost for FakeShellHost {
    fn open(&self, pty_id: &str, run: u64, command_line: &str, cwd: &str) -> Result<(), String> {
        self.calls
            .lock()
            .expect("calls")
            .push(format!("open {pty_id} run={run} {command_line} @ {cwd}"));
        if self.refuse_open {
            Err("the folder does not exist".to_string())
        } else {
            Ok(())
        }
    }

    fn output(&self, pty_id: &str, _max_bytes: usize) -> Result<String, String> {
        self.calls
            .lock()
            .expect("calls")
            .push(format!("output {pty_id}"));
        Ok(self.printed.lock().expect("printed").clone())
    }

    fn stop(&self, pty_id: &str) -> Result<(), String> {
        self.calls
            .lock()
            .expect("calls")
            .push(format!("stop {pty_id}"));
        Ok(())
    }
}

pub(crate) fn shell_core() -> (Core, Arc<FakeShellHost>) {
    let core = Core::default();
    let host = Arc::new(FakeShellHost::default());
    core.set_shell_host(host.clone());
    (core, host)
}

pub(crate) fn workspace(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-orch-{tag}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("workspace");
    dir
}

pub(crate) fn job_field(core: &Core, job_id: &str, key: &str) -> Value {
    let snapshot = core.snapshot();
    let jobs = snapshot["jobs"].as_array().expect("jobs");
    let job = jobs
        .iter()
        .find(|job| job["id"] == job_id)
        .unwrap_or_else(|| panic!("no {job_id} in {snapshot}"));
    job[key].clone()
}

/// A worker that starts, holds its pipes open and never speaks the protocol. It exercises the
/// watchdog without spending a real Codex turn. Registered under the "codex" kind: `alethe_delegate`
/// defaults a job's agent to "codex" when the call does not name one, same as these tests do.
pub(crate) fn silent_launcher() -> Launcher {
    #[cfg(windows)]
    let (program, args): (&str, Vec<String>) = (
        "cmd",
        vec![
            "/c".into(),
            "ping".into(),
            "-n".into(),
            "60".into(),
            "127.0.0.1".into(),
        ],
    );
    #[cfg(not(windows))]
    let (program, args): (&str, Vec<String>) = ("sleep", vec!["60".into()]);
    Launcher {
        kind: "codex".into(),
        program: PathBuf::from(program),
        args,
        env: Vec::new(),
    }
}

/// Plays back a fixed Claude stream-json transcript instead of spawning the real CLI. Arguments the
/// core appends (such as `--resume`) are ignored: `type` only complains on stderr, and after
/// `sh -c` they become unused positional parameters.
pub(crate) fn fake_claude_launcher(dir: &std::path::Path, transcript: &str) -> Launcher {
    let path = dir.join("transcript.jsonl");
    std::fs::write(&path, transcript).expect("write fake transcript");
    #[cfg(windows)]
    let (program, args): (&str, Vec<String>) = (
        "cmd",
        vec![
            "/c".into(),
            "type".into(),
            path.to_string_lossy().into_owned(),
        ],
    );
    #[cfg(not(windows))]
    let (program, args): (&str, Vec<String>) =
        ("sh", vec!["-c".into(), format!("cat '{}'", path.display())]);
    Launcher {
        kind: "claude".into(),
        program: PathBuf::from(program),
        args,
        env: Vec::new(),
    }
}

/// Plays `first`, waits about `pause_secs`, plays `then`, and holds the process open.
pub(crate) fn fake_claude_two_part_launcher(
    dir: &std::path::Path,
    first: &str,
    pause_secs: u32,
    then: &str,
) -> Launcher {
    let first_path = dir.join("first.jsonl");
    let then_path = dir.join("then.jsonl");
    std::fs::write(&first_path, first).expect("write first part");
    std::fs::write(&then_path, then).expect("write second part");
    #[cfg(windows)]
    let (program, args): (&str, Vec<String>) = {
        let script = dir.join("two-part.bat");
        std::fs::write(
            &script,
            format!(
                "@echo off
type \"{}\"
ping -n {} 127.0.0.1 >NUL
type \"{}\"
ping -n 60 127.0.0.1 >NUL
",
                first_path.to_string_lossy(),
                pause_secs + 1,
                then_path.to_string_lossy()
            ),
        )
        .expect("write two-part script");
        (
            "cmd",
            vec!["/c".into(), script.to_string_lossy().into_owned()],
        )
    };
    #[cfg(not(windows))]
    let (program, args): (&str, Vec<String>) = (
        "sh",
        vec![
            "-c".into(),
            format!(
                "cat '{}'; sleep {}; cat '{}'; sleep 60",
                first_path.display(),
                pause_secs,
                then_path.display()
            ),
        ],
    );
    Launcher {
        kind: "claude".into(),
        program: PathBuf::from(program),
        args,
        env: Vec::new(),
    }
}

/// Emits a transcript and then holds the process open, so the job stays mid-turn while the test
/// exercises a control message against it.
pub(crate) fn fake_claude_holding_launcher(dir: &std::path::Path, transcript: &str) -> Launcher {
    let path = dir.join("holding.jsonl");
    std::fs::write(&path, transcript).expect("write fake transcript");
    #[cfg(windows)]
    let (program, args): (&str, Vec<String>) = {
        let script = dir.join("holding.bat");
        std::fs::write(
            &script,
            format!(
                "@echo off
type \"{}\"
ping -n 60 127.0.0.1 >NUL
",
                path.to_string_lossy()
            ),
        )
        .expect("write holding script");
        (
            "cmd",
            vec!["/c".into(), script.to_string_lossy().into_owned()],
        )
    };
    #[cfg(not(windows))]
    let (program, args): (&str, Vec<String>) = (
        "sh",
        vec!["-c".into(), format!("cat '{}'; sleep 60", path.display())],
    );
    Launcher {
        kind: "claude".into(),
        program: PathBuf::from(program),
        args,
        env: Vec::new(),
    }
}

// Roles configured in Preferences decide what a delegated worker runs on (#254).
pub(crate) fn settings(value: Value) -> OrchestrationSettings {
    serde_json::from_value(value).expect("settings in the shape the app sends")
}

pub(crate) fn wait_for_status(core: &Core, job_id: &str, status: &str, limit: Duration) -> bool {
    let deadline = std::time::Instant::now() + limit;
    while std::time::Instant::now() < deadline {
        if job_field(core, job_id, "status") == status {
            return true;
        }
        thread::sleep(Duration::from_millis(50));
    }
    false
}
