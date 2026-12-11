use serde_json::{json, Value};
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::thread;

use tauri::{AppHandle, Emitter, State};

use crate::cli_resolver;

const PERMISSION_MODES: [&str; 4] = ["default", "acceptEdits", "plan", "bypassPermissions"];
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

fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    {
        let mut taskkill = Command::new("taskkill");
        taskkill
            .args(["/T", "/F", "/PID", &child.id().to_string()])
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        crate::git_control::hide_console(&mut taskkill);
        let _ = taskkill.status();
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn stop_process(state: &ChatState, id: &str) -> Result<(), String> {
    let session = state
        .sessions
        .lock()
        .map_err(|_| "chat state lock poisoned")?
        .remove(id);
    if let Some(session) = session {
        let child = Arc::clone(&session.child);
        thread::spawn(move || {
            if let Ok(mut child) = child.lock() {
                kill_tree(&mut child);
            }
        });
    }
    Ok(())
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
        "--permission-prompt-tool",
        "stdio",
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
    if agent != "claude" && agent != "codex" {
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
    let mut command = Command::new(program);
    if agent == "codex" {
        command.args(["app-server", "--stdio"]);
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
    crate::child_env::scrub_command(&mut command);
    crate::git_control::hide_console(&mut command);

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
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines() {
            match line {
                Ok(line) if !line.trim().is_empty() => {
                    let payload = serde_json::from_str::<Value>(&line)
                        .unwrap_or_else(|_| json!({ "type": "raw", "data": line }));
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

const IMAGE_LIMIT_BYTES: u64 = 15 * 1024 * 1024;

pub fn image_mime(path: &Path) -> Option<&'static str> {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("webp") => Some("image/webp"),
        _ => None,
    }
}

#[tauri::command(async)]
pub fn chat_attachment_info(path: String) -> Result<Value, String> {
    let path = PathBuf::from(path);
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("not_a_file".into());
    }
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(json!({
        "path": path.to_string_lossy(),
        "name": name,
        "size": metadata.len(),
        "mime": image_mime(&path),
    }))
}

#[tauri::command(async)]
pub fn chat_read_image(path: String) -> Result<Value, String> {
    use base64::Engine;
    let path = PathBuf::from(path);
    let mime = image_mime(&path).ok_or("not_an_image")?;
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    if metadata.len() > IMAGE_LIMIT_BYTES {
        return Err("image_too_large".into());
    }
    let bytes = fs::read(&path).map_err(|error| error.to_string())?;
    Ok(json!({
        "mime": mime,
        "data": base64::engine::general_purpose::STANDARD.encode(bytes),
    }))
}

#[tauri::command(async)]
pub fn chat_save_attachment(app: AppHandle, name: String, data: String) -> Result<String, String> {
    use base64::Engine;
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|error| error.to_string())?;
    let dir = crate::paths::app_data_dir(&app)?.join("chat-attachments");
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    let path = dir.join(format!(
        "{stamp}-{}",
        if safe.is_empty() {
            "pasted.png".into()
        } else {
            safe
        }
    ));
    fs::write(&path, bytes).map_err(|error| error.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

#[tauri::command]
pub async fn chat_claude_models() -> Result<Vec<Value>, String> {
    let token = crate::claude_usage::discover_token().ok_or("no_token")?;
    let response = crate::claude_usage::http_client()
        .get("https://api.anthropic.com/v1/models?limit=100")
        .header("Authorization", format!("Bearer {token}"))
        .header("anthropic-beta", "oauth-2025-04-20")
        .header("anthropic-version", "2023-06-01")
        .send()
        .await
        .map_err(|error| format!("request failed: {error}"))?;
    if !response.status().is_success() {
        return Err(format!("API returned {}", response.status()));
    }
    let body: Value = response.json().await.map_err(|error| error.to_string())?;
    Ok(body
        .get("data")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|model| {
            let id = model.get("id").and_then(Value::as_str)?;
            let name = model
                .get("display_name")
                .and_then(Value::as_str)
                .unwrap_or(id);
            Some(json!({ "id": id, "name": name }))
        })
        .collect())
}

fn read_claude_catalog(cwd: String) -> Result<Value, String> {
    let program = cli_resolver::find_windows_cli_launcher("claude").ok_or("claude_not_found")?;
    let folder = if Path::new(&cwd).is_dir() {
        PathBuf::from(&cwd)
    } else {
        dirs_next::home_dir().ok_or("home folder unavailable")?
    };
    let mut command = Command::new(program);
    command
        .args(claude_chat_args(None, "default", None, None, None, &[]))
        .current_dir(folder)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    command.env_remove("ALETHE_PLANNER");
    #[cfg(windows)]
    command.env("Path", cli_resolver::rebuilt_path());
    #[cfg(unix)]
    crate::child_env::scrub_command(&mut command);
    crate::git_control::hide_console(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| format!("claude did not start: {error}"))?;
    let stdin = Arc::new(Mutex::new(
        child.stdin.take().ok_or("chat stdin unavailable")?,
    ));
    let stdout = child.stdout.take().ok_or("chat stdout unavailable")?;
    let (sender, receiver) = std::sync::mpsc::channel::<Value>();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            if let Ok(value) = serde_json::from_str::<Value>(&line) {
                if sender.send(value).is_err() {
                    break;
                }
            }
        }
    });

    let request = |id: &str, subtype: &str| {
        send_line(
            &stdin,
            &json!({ "type": "control_request", "request_id": id, "request": { "subtype": subtype } }),
        )
    };
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(25);
    let mut init: Option<Value> = None;
    let mut mcp: Option<Value> = None;
    let mut polls = 0;
    let outcome = (|| {
        request("init", "initialize")?;
        loop {
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            if left.is_zero() {
                break;
            }
            let Ok(message) = receiver.recv_timeout(left) else {
                break;
            };
            if message.get("type").and_then(Value::as_str) != Some("control_response") {
                continue;
            }
            let response = message.get("response").cloned().unwrap_or(Value::Null);
            let body = response.get("response").cloned().unwrap_or(Value::Null);
            match response.get("request_id").and_then(Value::as_str) {
                Some("init") => {
                    init = Some(body);
                    request("mcp", "mcp_status")?;
                }
                Some("mcp") => {
                    let servers = body.get("mcpServers").cloned().unwrap_or(json!([]));
                    let pending = servers.as_array().is_some_and(|list| {
                        list.iter().any(|server| {
                            server.get("status").and_then(Value::as_str) == Some("pending")
                        })
                    });
                    mcp = Some(servers);
                    polls += 1;
                    if !pending || polls >= 6 {
                        break;
                    }
                    thread::sleep(std::time::Duration::from_millis(1500));
                    request("mcp", "mcp_status")?;
                }
                _ => {}
            }
        }
        Ok::<(), String>(())
    })();
    kill_tree(&mut child);
    outcome?;
    let init = init.ok_or("claude did not answer")?;
    Ok(json!({
        "commands": init.get("commands").cloned().unwrap_or(json!([])),
        "agents": init.get("agents").cloned().unwrap_or(json!([])),
        "models": init.get("models").cloned().unwrap_or(json!([])),
        "mcpServers": safe_mcp_servers(mcp.unwrap_or(json!([]))),
    }))
}

fn safe_mcp_servers(servers: Value) -> Value {
    let list = servers.as_array().cloned().unwrap_or_default();
    Value::Array(
        list.into_iter()
            .map(|server| {
                json!({
                    "name": server.get("name").cloned().unwrap_or(Value::Null),
                    "status": server.get("status").cloned().unwrap_or(Value::Null),
                    "error": server.get("error").cloned().unwrap_or(Value::Null),
                    "source": server.get("source").cloned().unwrap_or(Value::Null),
                    "scope": server.get("scope").cloned().unwrap_or(Value::Null),
                    "transport": server.pointer("/config/type").cloned().unwrap_or(Value::Null),
                })
            })
            .collect(),
    )
}

const FILE_LIST_LIMIT: usize = 20_000;
const SKIPPED_DIRS: [&str; 10] = [
    ".git",
    "node_modules",
    "target",
    "dist",
    "build",
    ".next",
    ".venv",
    "__pycache__",
    ".turbo",
    ".cache",
];

fn git_files(root: &Path) -> Option<Vec<String>> {
    let mut command = Command::new("git");
    command
        .args(["ls-files", "-co", "--exclude-standard", "-z"])
        .current_dir(root)
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    crate::git_control::hide_console(&mut command);
    let output = command
        .output()
        .ok()
        .filter(|output| output.status.success())?;
    Some(
        output
            .stdout
            .split(|byte| *byte == 0)
            .filter(|entry| !entry.is_empty())
            .take(FILE_LIST_LIMIT)
            .map(|entry| String::from_utf8_lossy(entry).into_owned())
            .collect(),
    )
}

fn walk_files(root: &Path, dir: &Path, depth: usize, files: &mut Vec<String>) {
    if depth > 12 || files.len() >= FILE_LIST_LIMIT {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if files.len() >= FILE_LIST_LIMIT {
            return;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().into_owned();
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            if !SKIPPED_DIRS.contains(&name.as_str()) {
                walk_files(root, &path, depth + 1, files);
            }
        } else if kind.is_file() {
            if let Ok(relative) = path.strip_prefix(root) {
                files.push(relative.to_string_lossy().replace('\\', "/"));
            }
        }
    }
}

pub fn list_files(root: &Path) -> Vec<String> {
    if let Some(files) = git_files(root) {
        return files;
    }
    let mut files = Vec::new();
    walk_files(root, root, 0, &mut files);
    files
}

#[tauri::command]
pub async fn chat_list_files(cwd: String) -> Result<Vec<String>, String> {
    let root = PathBuf::from(&cwd);
    if !root.is_dir() {
        return Err("folder_not_found".into());
    }
    tokio::task::spawn_blocking(move || list_files(&root))
        .await
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn chat_claude_catalog(cwd: String) -> Result<Value, String> {
    tokio::task::spawn_blocking(move || read_claude_catalog(cwd))
        .await
        .map_err(|error| error.to_string())?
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
    let dir = crate::paths::app_data_dir(&app)?
        .join("chat-scratch")
        .join(&id);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    Ok(dir.to_string_lossy().into_owned())
}

fn store_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(crate::paths::app_data_dir(app)?.join("chats.json"))
}

#[tauri::command(async)]
pub fn chat_store_load(app: AppHandle) -> Result<Option<String>, String> {
    let path = store_path(&app)?;
    match fs::read_to_string(&path) {
        Ok(contents) if serde_json::from_str::<Value>(&contents).is_ok() => Ok(Some(contents)),
        Ok(_) => {
            // Set the unreadable file aside so the next save cannot erase the history in it
            let stamp = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|elapsed| elapsed.as_millis())
                .unwrap_or_default();
            fs::rename(&path, path.with_extension(format!("json.corrupt-{stamp}")))
                .map_err(|error| error.to_string())?;
            Ok(None)
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.to_string()),
    }
}

#[tauri::command(async)]
pub fn chat_store_save(app: AppHandle, contents: String) -> Result<(), String> {
    serde_json::from_str::<Value>(&contents).map_err(|error| error.to_string())?;
    let path = store_path(&app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    let tmp = path.with_extension("json.tmp");
    fs::write(&tmp, contents).map_err(|error| error.to_string())?;
    fs::rename(&tmp, &path).map_err(|error| error.to_string())
}

const HISTORY_LINE_LIMIT: usize = 4000;

fn read_history(path: &Path) -> Result<Vec<Value>, String> {
    let file = fs::File::open(path).map_err(|error| error.to_string())?;
    let mut lines: Vec<Value> = BufReader::new(file)
        .lines()
        .map_while(Result::ok)
        .filter_map(|line| serde_json::from_str::<Value>(&line).ok())
        .filter(|entry| {
            matches!(
                entry.get("type").and_then(Value::as_str),
                Some("user" | "assistant")
            ) && entry.get("isSidechain").and_then(Value::as_bool) != Some(true)
        })
        .collect();
    if lines.len() > HISTORY_LINE_LIMIT {
        lines.drain(..lines.len() - HISTORY_LINE_LIMIT);
    }
    Ok(lines)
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
        for dir in crate::claude_sessions::project_dirs_for_cwd(&cwd)? {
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
mod tests {
    use super::*;

    #[test]
    fn a_new_chat_streams_both_ways_without_resume() {
        let args = claude_chat_args(
            Some("opus"),
            "acceptEdits",
            None,
            None,
            Some("high"),
            &["C:/cfg/alethe.json".to_string()],
        );
        assert!(args
            .windows(2)
            .any(|w| w == ["--input-format", "stream-json"]));
        assert!(args
            .windows(2)
            .any(|w| w == ["--output-format", "stream-json"]));
        assert!(args
            .windows(2)
            .any(|w| w == ["--permission-mode", "acceptEdits"]));
        assert!(args.windows(2).any(|w| w == ["--effort", "high"]));
        assert!(args
            .windows(2)
            .any(|w| w == ["--permission-prompt-tool", "stdio"]));
        assert!(args
            .windows(2)
            .any(|w| w == ["--mcp-config", "C:/cfg/alethe.json"]));
        assert!(args.windows(2).any(|w| w == ["--model", "opus"]));
        assert!(!args.contains(&"--resume".to_string()));
    }

    #[test]
    fn a_reopened_chat_resumes_its_session() {
        let args = claude_chat_args(None, "plan", Some("7f3c2b1e-a91e"), None, None, &[]);
        assert!(args.windows(2).any(|w| w == ["--resume", "7f3c2b1e-a91e"]));
        assert!(!args.contains(&"--model".to_string()));
        assert!(!args.contains(&"--fork-session".to_string()));
    }

    #[test]
    fn a_rewound_chat_forks_at_the_kept_message() {
        let args = claude_chat_args(
            None,
            "default",
            Some("7f3c2b1e-a91e"),
            Some("73b4bd31-c2d1"),
            None,
            &[],
        );
        assert!(args
            .windows(2)
            .any(|w| w == ["--resume-session-at", "73b4bd31-c2d1"]));
        assert!(args.contains(&"--fork-session".to_string()));
    }

    #[test]
    fn history_keeps_only_the_main_conversation() {
        let dir = std::env::temp_dir().join(format!("alethe-chat-history-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("s.jsonl");
        fs::write(
            &path,
            [
                r#"{"type":"summary","summary":"x"}"#,
                r#"{"type":"user","message":{"role":"user","content":"hi"}}"#,
                r#"{"type":"assistant","isSidechain":true,"message":{"content":[]}}"#,
                "not json",
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}}"#,
            ]
            .join(
                "
",
            ),
        )
        .unwrap();
        let lines = read_history(&path).unwrap();
        let _ = fs::remove_dir_all(&dir);
        assert_eq!(lines.len(), 2);
        assert_eq!(lines[0]["type"], "user");
        assert_eq!(lines[1]["type"], "assistant");
    }

    #[test]
    fn file_list_skips_dependency_folders_outside_git() {
        let root = std::env::temp_dir().join(format!("alethe-chat-files-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("src")).unwrap();
        fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
        fs::write(root.join("src").join("main.ts"), "").unwrap();
        fs::write(root.join("node_modules").join("pkg").join("index.js"), "").unwrap();
        let mut files = Vec::new();
        walk_files(&root, &root, 0, &mut files);
        let _ = fs::remove_dir_all(&root);
        assert_eq!(files, vec!["src/main.ts".to_string()]);
    }

    #[test]
    fn only_known_image_types_are_sent_as_images() {
        assert_eq!(image_mime(Path::new("shot.PNG")), Some("image/png"));
        assert_eq!(image_mime(Path::new("a.jpeg")), Some("image/jpeg"));
        assert_eq!(image_mime(Path::new("tauri-dev.log")), None);
    }

    #[test]
    fn chat_ids_cannot_escape_the_scratch_folder() {
        assert!(valid_id("chat-1789_ab").is_ok());
        assert!(valid_id("../etc").is_err());
        assert!(valid_id("").is_err());
    }
}
