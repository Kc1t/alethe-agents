//! Shell commands typed with a leading `!` in the chat composer. Each one runs once, without a
//! terminal, in the chat's folder and with the same shell a new terminal would start, and hands
//! back what it printed. The chat shows it and passes it to the agent with the next prompt.

use serde::Serialize;
use std::collections::HashMap;
use std::io::Read;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

use base64::Engine;

use crate::agents::cli_resolver;

mod output;

use output::{Captured, OUTPUT_LIMIT};

/// How long a command may run before it is stopped.
const SHELL_TIMEOUT: Duration = Duration::from_secs(120);
/// Longest command accepted.
const COMMAND_LIMIT: usize = 8 * 1024;
const POLL_INTERVAL: Duration = Duration::from_millis(50);
/// How long to wait for the pipes after the shell exits; a background child can hold them open.
const READER_GRACE: Duration = Duration::from_secs(1);
const READ_CHUNK: usize = 8 * 1024;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ChatShellResult {
    /// None when the command was stopped or the shell died from a signal.
    pub exit_code: Option<i32>,
    pub output: String,
    pub truncated: bool,
    pub timed_out: bool,
    pub cancelled: bool,
    pub duration_ms: u64,
}

struct RunningShell {
    pid: u32,
    cancelled: Arc<AtomicBool>,
}

fn running() -> &'static Mutex<HashMap<String, RunningShell>> {
    static RUNNING: OnceLock<Mutex<HashMap<String, RunningShell>>> = OnceLock::new();
    RUNNING.get_or_init(|| Mutex::new(HashMap::new()))
}

/// The program and arguments that run `command` in `shell`. PowerShell gets the command as
/// `-EncodedCommand`, so quotes in it reach PowerShell untouched, and a wrapper that prints UTF-8
/// and exits with the failing program's code.
pub(crate) fn shell_invocation(shell: &str, command: &str) -> Vec<String> {
    if cli_resolver::is_powershell(shell) {
        let script = format!(
            "$ProgressPreference = 'SilentlyContinue'\n\
             [Console]::OutputEncoding = [Text.Encoding]::UTF8\n\
             $OutputEncoding = [Text.Encoding]::UTF8\n\
             $global:LASTEXITCODE = $null\n\
             {command}\n\
             if (-not $?) {{ if ($LASTEXITCODE) {{ exit $LASTEXITCODE }} else {{ exit 1 }} }}\n\
             if ($LASTEXITCODE) {{ exit $LASTEXITCODE }}\n"
        );
        let utf16: Vec<u8> = script.encode_utf16().flat_map(u16::to_le_bytes).collect();
        let encoded = base64::engine::general_purpose::STANDARD.encode(utf16);
        return [
            "-NoLogo",
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-EncodedCommand",
        ]
        .iter()
        .map(|arg| arg.to_string())
        .chain(std::iter::once(encoded))
        .collect();
    }
    vec!["-c".to_string(), command.to_string()]
}

fn validate(cwd: &str, command: &str) -> Result<(), String> {
    if command.trim().is_empty() {
        return Err("empty_command".to_string());
    }
    if command.len() > COMMAND_LIMIT {
        return Err("command_too_long".to_string());
    }
    if !Path::new(cwd).is_dir() {
        return Err("directory_not_found".to_string());
    }
    Ok(())
}

fn spawn_reader(
    mut pipe: impl Read + Send + 'static,
    captured: Arc<Mutex<Captured>>,
    done: mpsc::Sender<()>,
) {
    thread::spawn(move || {
        let mut buffer = [0u8; READ_CHUNK];
        loop {
            match pipe.read(&mut buffer) {
                Ok(0) | Err(_) => break,
                Ok(read) => {
                    if let Ok(mut captured) = captured.lock() {
                        captured.push(&buffer[..read]);
                    }
                }
            }
        }
        let _ = done.send(());
    });
}

fn stop_tree(pid: u32) {
    crate::pty::kill_process_tree(pid);
}

pub(crate) fn run_shell_blocking(
    run_id: &str,
    cwd: &str,
    command: &str,
    shell: &str,
    timeout: Duration,
) -> Result<ChatShellResult, String> {
    validate(cwd, command)?;
    let mut process = crate::process::child_env::command(shell);
    process
        .args(shell_invocation(shell, command))
        .current_dir(cwd)
        .env("PATH", cli_resolver::rebuilt_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        // Its own process group, so stopping it also stops what it started.
        process.process_group(0);
    }
    let started = Instant::now();
    let mut child = process
        .spawn()
        .map_err(|error| format!("shell_failed: {error}"))?;
    let cancelled = Arc::new(AtomicBool::new(false));
    if let Ok(mut runs) = running().lock() {
        runs.insert(
            run_id.to_string(),
            RunningShell {
                pid: child.id(),
                cancelled: Arc::clone(&cancelled),
            },
        );
    }

    let captured = Arc::new(Mutex::new(Captured::new(OUTPUT_LIMIT)));
    let (done, finished) = mpsc::channel();
    let mut readers = 0;
    if let Some(stdout) = child.stdout.take() {
        spawn_reader(stdout, Arc::clone(&captured), done.clone());
        readers += 1;
    }
    if let Some(stderr) = child.stderr.take() {
        spawn_reader(stderr, Arc::clone(&captured), done.clone());
        readers += 1;
    }
    drop(done);

    let mut timed_out = false;
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break Some(status),
            Ok(None) if started.elapsed() >= timeout => {
                timed_out = true;
                stop_tree(child.id());
                let _ = child.kill();
                break child.wait().ok();
            }
            Ok(None) => thread::sleep(POLL_INTERVAL),
            Err(_) => break None,
        }
    };
    if let Ok(mut runs) = running().lock() {
        runs.remove(run_id);
    }
    let deadline = Instant::now() + READER_GRACE;
    for _ in 0..readers {
        let left = deadline.saturating_duration_since(Instant::now());
        if finished.recv_timeout(left).is_err() {
            break;
        }
    }

    let (output, truncated) = match Arc::try_unwrap(captured) {
        Ok(captured) => captured
            .into_inner()
            .map_err(|_| "shell output lock poisoned")?,
        // A reader still holds the pipe (a background child kept it open): take what is there.
        Err(shared) => {
            let mut guard = shared.lock().map_err(|_| "shell output lock poisoned")?;
            std::mem::replace(&mut *guard, Captured::new(OUTPUT_LIMIT))
        }
    }
    .finish();
    let cancelled = cancelled.load(Ordering::SeqCst);
    Ok(ChatShellResult {
        exit_code: if timed_out || cancelled {
            None
        } else {
            status.and_then(|status| status.code())
        },
        output,
        truncated,
        timed_out,
        cancelled,
        duration_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
    })
}

/// Runs a `!` command from the chat composer. Off the main thread: it waits for the command.
#[tauri::command]
pub async fn chat_shell_run(
    run_id: String,
    cwd: String,
    command: String,
) -> Result<ChatShellResult, String> {
    super::valid_id(&run_id)?;
    crate::agents::provider_common::run_blocking("chat_shell_run", move || {
        let shell = cli_resolver::default_shell();
        run_shell_blocking(&run_id, &cwd, &command, &shell, SHELL_TIMEOUT)
    })
    .await
}

/// Stops a running `!` command and everything it started. Unknown or finished runs are ignored.
#[tauri::command]
pub fn chat_shell_cancel(run_id: String) -> Result<(), String> {
    let pid = {
        let runs = running().lock().map_err(|_| "shell runs lock poisoned")?;
        let Some(run) = runs.get(&run_id) else {
            return Ok(());
        };
        run.cancelled.store(true, Ordering::SeqCst);
        run.pid
    };
    thread::spawn(move || stop_tree(pid));
    Ok(())
}

#[cfg(test)]
mod tests;
