use std::path::{Path, PathBuf};
use std::sync::RwLock;
use std::time::{Duration, Instant};

use super::launcher::find_windows_cli_launcher;

#[derive(serde::Serialize, Debug, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct InstallToolchain {
    pub node: Option<String>,
    pub npm: bool,
    pub winget: bool,
    pub scoop: bool,
    pub choco: bool,
    pub bun: bool,
    pub pnpm: bool,
}

const VERSION_PROBE_TIMEOUT: Duration = Duration::from_secs(5);
const MODELS_PROBE_TIMEOUT: Duration = Duration::from_secs(15);

pub(crate) struct ProcessOutput {
    pub success: bool,
    pub stdout: Vec<u8>,
    pub stderr: Vec<u8>,
}

/// Runs `command` without a console window or stdin, killing it once `timeout` passes.
pub(crate) fn output_with_timeout(
    mut command: std::process::Command,
    timeout: Duration,
) -> Option<ProcessOutput> {
    use std::io::Read;
    use std::process::Stdio;

    crate::git::control::hide_console(&mut command);
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .ok()?;

    let mut child_stdout = child.stdout.take()?;
    let mut child_stderr = child.stderr.take()?;
    let (out_sender, out_receiver) = std::sync::mpsc::channel();
    let (err_sender, err_receiver) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = child_stdout.read_to_end(&mut buffer);
        let _ = out_sender.send(buffer);
    });
    std::thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = child_stderr.read_to_end(&mut buffer);
        let _ = err_sender.send(buffer);
    });

    let deadline = Instant::now() + timeout;
    let Ok(stdout) = out_receiver.recv_timeout(timeout) else {
        crate::pty::kill_process_tree(child.id());
        let _ = child.kill();
        let _ = child.wait();
        return None;
    };
    let remaining = deadline.saturating_duration_since(Instant::now());
    let stderr = err_receiver.recv_timeout(remaining).unwrap_or_default();
    let success = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.success(),
            Ok(None) => {}
            Err(_) => return None,
        }
        if Instant::now() >= deadline {
            crate::pty::kill_process_tree(child.id());
            let _ = child.kill();
            let _ = child.wait();
            return None;
        }
        std::thread::sleep(Duration::from_millis(20));
    };

    Some(ProcessOutput {
        success,
        stdout,
        stderr,
    })
}

pub(super) fn list_models_output(bin_path: &str) -> Option<ProcessOutput> {
    list_models_output_in(bin_path, None)
}

/// Asks from `folder`, while it is there: a project may configure providers of its own.
pub(super) fn list_models_output_in(
    bin_path: &str,
    folder: Option<&Path>,
) -> Option<ProcessOutput> {
    let mut command = crate::process::child_env::command(bin_path);
    command.arg("models");
    if let Some(folder) = folder.filter(|folder| folder.is_dir()) {
        command.current_dir(folder);
    }
    output_with_timeout(command, MODELS_PROBE_TIMEOUT)
}

pub(super) static NODE_VERSION: RwLock<Option<(PathBuf, Option<String>)>> = RwLock::new(None);

pub(super) fn node_version() -> Option<String> {
    let node = find_windows_cli_launcher("node")?;
    if let Ok(cached) = NODE_VERSION.read() {
        if let Some((_, version)) = cached.as_ref().filter(|(path, _)| *path == node) {
            return version.clone();
        }
    }
    let mut command = crate::process::child_env::command(&node);
    command.arg("--version");
    let version = output_with_timeout(command, VERSION_PROBE_TIMEOUT)
        .filter(|output| output.success)
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string())
        .filter(|version| !version.is_empty());
    if let Ok(mut cached) = NODE_VERSION.write() {
        *cached = Some((node, version.clone()));
    }
    version
}

/// Extracts the first dotted version out of `--version` output. Agents are not consistent here:
/// some print a bare `1.2.3`, others `codex-cli 1.2.3 (abc1234)` or a banner line first.
fn parse_version(raw: &str) -> Option<String> {
    raw.split(|c: char| !(c.is_ascii_digit() || c == '.'))
        .find(|token| token.contains('.') && token.starts_with(|c: char| c.is_ascii_digit()))
        .map(|token| token.trim_end_matches('.').to_string())
}

/// Flags tried in order. The agents disagree on this, and none of them documents it, so the probe
/// asks rather than assumes. Output is read from stdout and stderr because some print to stderr.
const VERSION_FLAGS: [&str; 3] = ["--version", "-v", "version"];

/// Version a CLI at a known path reports, or `None` when it answers nothing usable.
pub(crate) fn cli_version_at(bin: &std::path::Path) -> Option<String> {
    for flag in VERSION_FLAGS {
        let mut command = crate::process::child_env::command(bin);
        command.arg(flag);
        let Some(output) = output_with_timeout(command, VERSION_PROBE_TIMEOUT) else {
            continue;
        };
        let stdout = String::from_utf8_lossy(&output.stdout);
        if let Some(version) = parse_version(&stdout) {
            return Some(version);
        }
        let stderr = String::from_utf8_lossy(&output.stderr);
        if let Some(version) = parse_version(&stderr) {
            return Some(version);
        }
    }
    None
}
