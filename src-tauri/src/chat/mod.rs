use crate::chat::history::read_history;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

use tauri::{AppHandle, Emitter, Manager, State};

use crate::agents::cli_resolver;
use crate::agents::opencode_bridge::{CHAT_GUARD_ENV, CHAT_MCP_ENV};

mod attachments;
mod catalog;
mod files;
pub(crate) mod history;
mod inside;
mod lifecycle;
mod resume_listing;
mod shell;
pub mod store;

pub use attachments::*;
pub use catalog::*;
pub use files::*;
pub use inside::*;
use lifecycle::{forget_exited, stop_process};
pub use shell::*;

const PERMISSION_MODES: [&str; 4] = ["default", "acceptEdits", "plan", "bypassPermissions"];
/// The Agent Client Protocol: JSON-RPC, one message per line.
const OPENCODE_ACP_ARGS: [&str; 1] = ["acp"];
const CHAT_AGENTS: [&str; 3] = ["claude", "codex", "opencode"];
const EFFORT_LEVELS: [&str; 7] = ["none", "minimal", "low", "medium", "high", "xhigh", "max"];

#[derive(Default)]
pub struct ChatState {
    sessions: Mutex<HashMap<String, ChatProcess>>,
}

struct ChatProcess {
    child: Arc<Mutex<Child>>,
    stdin: Arc<Mutex<ChildStdin>>,
    next_request: u64,
}

fn event_name(id: &str) -> String {
    format!("chat://event/{id}")
}

fn exit_event_name(id: &str) -> String {
    format!("chat://exit/{id}")
}

fn valid_id(id: &str) -> Result<(), String> {
    if !id.is_empty()
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
    {
        Ok(())
    } else {
        Err("invalid chat id".into())
    }
}

fn send_line(stdin: &Arc<Mutex<ChildStdin>>, value: &Value) -> Result<(), String> {
    let mut stdin = stdin.lock().map_err(|_| "chat stdin lock poisoned")?;
    serde_json::to_writer(&mut *stdin, value).map_err(|error| error.to_string())?;
    stdin.write_all(b"\n").map_err(|error| error.to_string())?;
    stdin.flush().map_err(|error| error.to_string())
}

fn stdin_of(state: &ChatState, id: &str) -> Result<Arc<Mutex<ChildStdin>>, String> {
    let sessions = state
        .sessions
        .lock()
        .map_err(|_| "chat state lock poisoned")?;
    let session = sessions.get(id).ok_or("chat_not_running")?;
    Ok(Arc::clone(&session.stdin))
}

pub(crate) fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let mut taskkill = crate::process::child_env::command("taskkill");
        taskkill
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        crate::git::control::hide_console(&mut taskkill);
        let _ = taskkill.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

pub fn claude_chat_args(
    model: Option<&str>,
    permission_mode: &str,
    resume_session_id: Option<&str>,
    resume_at: Option<&str>,
    effort: Option<&str>,
    mcp_configs: &[String],
) -> Vec<String> {
    let mut args: Vec<String> = [
        "-p",
        "--input-format",
        "stream-json",
        "--output-format",
        "stream-json",
        "--verbose",
        "--include-partial-messages",
        "--replay-user-messages",
        "--permission-prompt-tool",
        "stdio",
        "--chrome",
        "--permission-mode",
    ]
    .iter()
    .map(|arg| arg.to_string())
    .collect();
    args.push(permission_mode.to_string());
    if let Some(model) = model.filter(|model| !model.is_empty()) {
        args.push("--model".into());
        args.push(model.to_string());
    }
    if let Some(session) = resume_session_id.filter(|session| !session.is_empty()) {
        args.push("--resume".into());
        args.push(session.to_string());
        if let Some(message) = resume_at.filter(|message| !message.is_empty()) {
            args.push("--resume-session-at".into());
            args.push(message.to_string());
            args.push("--fork-session".into());
        }
    }
    if let Some(effort) = effort.filter(|effort| !effort.is_empty()) {
        args.push("--effort".into());
        args.push(effort.to_string());
    }
    for config in mcp_configs {
        args.push("--mcp-config".into());
        args.push(config.clone());
    }
    args
}

#[tauri::command(async)]
pub fn chat_start(
    app: AppHandle,
    state: State<'_, ChatState>,
    id: String,
    agent: String,
    cwd: String,
    model: Option<String>,
    permission_mode: String,
    resume_session_id: Option<String>,
    resume_at: Option<String>,
    effort: Option<String>,
    mcp_configs: Option<Vec<String>>,
    planner_id: Option<String>,
    settings_path: Option<String>,
) -> Result<u32, String> {
    if let Some(planner) = planner_id.as_deref() {
        valid_id(planner)?;
    }
    let mcp_configs = mcp_configs.unwrap_or_default();
    if let Some(missing) = mcp_configs.iter().find(|path| !Path::new(path).is_file()) {
        return Err(format!("mcp config not found: {missing}"));
    }
    let settings_path = settings_path.filter(|path| !path.is_empty());
    if let Some(path) = settings_path
        .as_deref()
        .filter(|path| !Path::new(path).is_file())
    {
        return Err(format!("settings file not found: {path}"));
    }
    valid_id(&id)?;
    if let Some(effort) = effort.as_deref().filter(|effort| !effort.is_empty()) {
        if !EFFORT_LEVELS.contains(&effort) {
            return Err(format!("unknown effort level: {effort}"));
        }
    }
    if !CHAT_AGENTS.contains(&agent.as_str()) {
        return Err(format!("unknown chat agent: {agent}"));
    }
    if !PERMISSION_MODES.contains(&permission_mode.as_str()) {
        return Err(format!("unknown permission mode: {permission_mode}"));
    }
    if let Some(model) = model.as_deref() {
        if !model
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.' || c == '[' || c == ']')
        {
            return Err("invalid model name".into());
        }
    }
    for session in [resume_session_id.as_deref(), resume_at.as_deref()]
        .into_iter()
        .flatten()
    {
        if !session.chars().all(|c| c.is_ascii_hexdigit() || c == '-') {
            return Err("invalid session id".into());
        }
    }
    if !Path::new(&cwd).is_dir() {
        return Err("folder_not_found".into());
    }
    stop_process(&state, &id)?;

    let program = cli_resolver::find_windows_cli_launcher(&agent)
        .ok_or_else(|| format!("{agent}_not_found"))?;
    let mut command = crate::process::child_env::command(program);
    if agent == "codex" {
        command.args(["app-server", "--stdio"]);
    } else if agent == "opencode" {
        command.args(OPENCODE_ACP_ARGS);
        // OpenCode works in `PWD`, which still names Alethe's own folder.
        command.env("PWD", &cwd);
        command.env(CHAT_GUARD_ENV, "1");
        if let Some(config) = mcp_configs.first() {
            command.env(CHAT_MCP_ENV, config);
        }
    } else {
        command.args(claude_chat_args(
            model.as_deref(),
            &permission_mode,
            resume_session_id.as_deref(),
            resume_at.as_deref(),
            effort.as_deref(),
            &mcp_configs,
        ));
        if let Some(path) = settings_path.as_deref() {
            command.args(["--settings", path]);
        }
    }
    command
        .current_dir(PathBuf::from(&cwd))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    match planner_id.as_deref() {
        Some(planner) if agent == "codex" => command.env("ALETHE_PLANNER", planner),
        _ => command.env_remove("ALETHE_PLANNER"),
    };
    #[cfg(windows)]
    command.env(
        "Path",
        if agent == "codex" {
            crate::orchestrator_core::path_without_store_aliases(&cli_resolver::rebuilt_path())
        } else {
            cli_resolver::rebuilt_path()
        },
    );
    #[cfg(unix)]
    crate::process::child_env::scrub_command(&mut command);
    crate::git::control::hide_console(&mut command);

    let mut child = command
        .spawn()
        .map_err(|error| format!("{agent} did not start: {error}"))?;
    let stdin = child.stdin.take().ok_or("chat stdin unavailable")?;
    let stdout = child.stdout.take().ok_or("chat stdout unavailable")?;
    let stderr = child.stderr.take();
    let pid = child.id();
    let child = Arc::new(Mutex::new(child));

    state
        .sessions
        .lock()
        .map_err(|_| "chat state lock poisoned")?
        .insert(
            id.clone(),
            ChatProcess {
                child: Arc::clone(&child),
                stdin: Arc::new(Mutex::new(stdin)),
                next_request: 0,
            },
        );

    let event = event_name(&id);
    let reader_app = app.clone();
    let reader_child = Arc::clone(&child);
    let exit_event = exit_event_name(&id);
    let reader_id = id.clone();
    let listing_cwd = (agent == "claude").then(|| cwd.clone());
    thread::spawn(move || {
        let mut listing = resume_listing::ResumeListing::default();
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) if !line.trim().is_empty() => {
                    let payload = serde_json::from_str::<Value>(&line)
                        .unwrap_or_else(|_| json!({ "type": "raw", "data": line }));
                    if let Some(cwd) = listing_cwd.as_deref() {
                        listing.observe(cwd, &payload);
                    }
                    let _ = reader_app.emit(&event, payload);
                }
                Ok(_) => {}
                Err(_) => break,
            }
        }
        let code = reader_child
            .lock()
            .ok()
            .and_then(|mut child| child.wait().ok())
            .and_then(|status| status.code());
        if let Some(cwd) = listing_cwd.as_deref() {
            listing.flush(cwd);
        }
        if let Some(state) = reader_app.try_state::<ChatState>() {
            forget_exited(&state, &reader_id, &reader_child);
        }
        let _ = reader_app.emit(&exit_event, json!({ "code": code, "pid": pid }));
    });

    if let Some(stderr) = stderr {
        let stderr_app = app.clone();
        let stderr_event = event_name(&id);
        thread::spawn(move || {
            for line in BufReader::new(stderr).lines().map_while(Result::ok) {
                if !line.trim().is_empty() {
                    let _ = stderr_app
                        .emit(&stderr_event, json!({ "type": "stderr", "message": line }));
                }
            }
        });
    }
    Ok(pid)
}

#[tauri::command(async)]
pub fn chat_send(state: State<'_, ChatState>, id: String, content: Value) -> Result<(), String> {
    if !content.is_array() {
        return Err("content must be a list of blocks".into());
    }
    send_line(
        &stdin_of(&state, &id)?,
        &json!({ "type": "user", "message": { "role": "user", "content": content } }),
    )
}

#[tauri::command(async)]
pub fn chat_write(state: State<'_, ChatState>, id: String, message: Value) -> Result<(), String> {
    send_line(&stdin_of(&state, &id)?, &message)
}

#[tauri::command(async)]
pub fn chat_interrupt(state: State<'_, ChatState>, id: String) -> Result<(), String> {
    let (stdin, request) = {
        let mut sessions = state
            .sessions
            .lock()
            .map_err(|_| "chat state lock poisoned")?;
        let session = sessions.get_mut(&id).ok_or("chat_not_running")?;
        session.next_request += 1;
        (Arc::clone(&session.stdin), session.next_request)
    };
    send_line(
        &stdin,
        &json!({
            "type": "control_request",
            "request_id": format!("{id}-interrupt-{request}"),
            "request": { "subtype": "interrupt" }
        }),
    )
}

#[tauri::command(async)]
pub fn chat_stop(state: State<'_, ChatState>, id: String) -> Result<(), String> {
    stop_process(&state, &id)
}

#[tauri::command]
pub fn chat_scratch_dir(app: AppHandle, id: String) -> Result<String, String> {
    valid_id(&id)?;
    let dir = crate::system::paths::app_data_dir(&app)?
        .join(store::SCRATCH_DIR)
        .join(&id);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn chat_session_history(cwd: String, session_id: String) -> Result<Vec<Value>, String> {
    if session_id.is_empty()
        || !session_id
            .chars()
            .all(|c| c.is_ascii_hexdigit() || c == '-')
    {
        return Err("invalid session id".into());
    }
    tokio::task::spawn_blocking(move || {
        for dir in crate::sessions::claude::project_dirs_for_cwd(&cwd)? {
            let path = dir.join(format!("{session_id}.jsonl"));
            if path.is_file() {
                return read_history(&path);
            }
        }
        Err("session_not_found".to_string())
    })
    .await
    .map_err(|error| error.to_string())?
}

pub fn stop_all(state: &ChatState) {
    let ids: Vec<String> = state
        .sessions
        .lock()
        .map(|sessions| sessions.keys().cloned().collect())
        .unwrap_or_default();
    for id in ids {
        if let Ok(Some(session)) = state.sessions.lock().map(|mut s| s.remove(&id)) {
            if let Ok(mut child) = session.child.lock() {
                kill_tree(&mut child);
            }
        }
    }
}

#[cfg(test)]
mod tests;
