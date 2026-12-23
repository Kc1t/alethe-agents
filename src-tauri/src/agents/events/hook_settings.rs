use std::path::{Path, PathBuf};

const HOOK_TIMEOUT_SECS: u64 = 5;
/// Claude waits on this hook while a voice conversation decides; Alethe answers it itself at
/// `PERMISSION_HOLD` (290 s), before this timeout, because what Claude does on a hook timeout is
/// undocumented.
pub(super) const PERMISSION_HOOK_TIMEOUT_SECS: u64 = 300;

const ORCHESTRATOR_EVENTS: [&str; 8] = [
    "SubagentStart",
    "SubagentStop",
    "PreToolUse",
    "PostToolUse",
    "TeammateIdle",
    "TaskCreated",
    "TaskCompleted",
    // Lists what is still running when a turn ends, which is how the board notices a background
    // worker whose own end event never came. `/hook` answers with an empty body, so this never
    // blocks the agent from stopping.
    "Stop",
];

const VOICE_EVENTS: [&str; 4] = ["PreToolUse", "PostToolUse", "Stop", "PermissionRequest"];

fn planner_id_is_header_safe(planner_id: &str) -> bool {
    !planner_id.is_empty()
        && planner_id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '_' | '.' | ':' | '-'))
}

/// The hook entries for one Claude terminal. Events present only because of `voice` carry
/// `X-Alethe-Voice-Only`, so the orchestrator board can ignore them.
pub(super) fn build_hooks(
    endpoint: &str,
    token: &str,
    planner_id: &str,
    orchestrator: bool,
    voice: bool,
) -> serde_json::Map<String, serde_json::Value> {
    let url = format!("{endpoint}/hook");
    let entry = |timeout: u64, voice_only: bool| {
        let mut headers = serde_json::json!({
            "X-Alethe-Token": token,
            "X-Alethe-Planner": planner_id,
        });
        if voice_only {
            headers["X-Alethe-Voice-Only"] = serde_json::Value::String("1".to_string());
        }
        serde_json::json!([
            { "hooks": [ {
                "type": "http",
                "url": url,
                "timeout": timeout,
                "headers": headers
            } ] }
        ])
    };

    let mut hooks = serde_json::Map::new();
    // Claude Code skips http handlers on SessionStart, so curl posts the same stdin payload.
    if planner_id_is_header_safe(planner_id) {
        let (curl, sink) = if cfg!(windows) {
            ("curl.exe", "NUL")
        } else {
            ("curl", "/dev/null")
        };
        hooks.insert(
            "SessionStart".to_string(),
            serde_json::json!([
                { "hooks": [ {
                    "type": "command",
                    "command": curl,
                    "args": [
                        "-s", "-m", "4", "--noproxy", "*", "-o", sink,
                        "-H", "Content-Type:application/json",
                        "-H", "Expect:",
                        "-H", format!("X-Alethe-Token:{token}"),
                        "-H", format!("X-Alethe-Planner:{planner_id}"),
                        "--data-binary", "@-",
                        url
                    ],
                    "timeout": HOOK_TIMEOUT_SECS
                } ] }
            ]),
        );
    }
    hooks.insert(
        "UserPromptSubmit".to_string(),
        entry(HOOK_TIMEOUT_SECS, false),
    );
    if orchestrator {
        for event in ORCHESTRATOR_EVENTS {
            hooks.insert(event.to_string(), entry(HOOK_TIMEOUT_SECS, false));
        }
    }
    if voice {
        for event in VOICE_EVENTS {
            if hooks.contains_key(event) {
                continue;
            }
            let timeout = if event == "PermissionRequest" {
                PERMISSION_HOOK_TIMEOUT_SECS
            } else {
                HOOK_TIMEOUT_SECS
            };
            hooks.insert(event.to_string(), entry(timeout, true));
        }
    }
    hooks
}

pub(super) fn claude_hooks_settings(
    endpoint: &str,
    token: &str,
    planner_id: &str,
    orchestrator: bool,
    voice: bool,
) -> serde_json::Value {
    let hooks = build_hooks(endpoint, token, planner_id, orchestrator, voice);
    let mut settings = serde_json::Map::new();
    if orchestrator {
        settings.insert(
            "teammateMode".to_string(),
            serde_json::Value::String("in-process".to_string()),
        );
        // It only tells Alethe where the agent stands. Asking the person first would hold every
        // agent that works for another at its last step.
        settings.insert(
            "permissions".to_string(),
            serde_json::json!({ "allow": ["mcp__alethe__alethe_report"] }),
        );
    }
    settings.insert("hooks".to_string(), serde_json::Value::Object(hooks));
    serde_json::Value::Object(settings)
}

// Hook fields are untrusted too, so diagnostics retain only the received byte count.
pub(super) fn hook_log_line(body: &str) -> String {
    format!(
        "[agent_events] hook received ({} bytes; payload redacted)",
        body.len()
    )
}

/// Where the Claude hook settings go. They carry the listener token, so on Unix they live in the
/// user's own runtime folder, or a private cache folder, never in the shared temp folder, where
/// another user could read the token or plant a symlink at the predictable name (#116). Windows'
/// temp folder is already the user's own.
pub(super) fn hook_settings_dir() -> Result<PathBuf, String> {
    #[cfg(unix)]
    {
        let dir = std::env::var_os("XDG_RUNTIME_DIR")
            .map(PathBuf::from)
            .filter(|dir| dir.is_absolute())
            .map(|dir| dir.join("alethe"))
            .or_else(|| dirs_next::cache_dir().map(|dir| dir.join("alethe").join("runtime")))
            .ok_or_else(|| "no private folder for the agent hook settings".to_string())?;
        ensure_private_dir(&dir)?;
        Ok(dir)
    }
    #[cfg(not(unix))]
    Ok(std::env::temp_dir())
}

#[cfg(unix)]
pub(super) fn ensure_private_dir(path: &Path) -> Result<(), String> {
    use std::os::unix::fs::PermissionsExt;
    std::fs::create_dir_all(path).map_err(|e| e.to_string())?;
    let metadata = std::fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    if metadata.file_type().is_symlink() || !metadata.is_dir() {
        return Err(format!("{} is not a private folder", path.display()));
    }
    std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o700))
        .map_err(|e| e.to_string())
}

/// Written next to its final name and moved over it, so the file is never half-written and never
/// readable by anyone else, not even for a moment.
pub(super) fn write_private_file(path: &Path, body: &[u8]) -> Result<(), String> {
    use std::io::Write;
    let parent = path
        .parent()
        .ok_or_else(|| format!("{} has no folder", path.display()))?;
    let temporary = parent.join(format!(".alethe-agent-hooks-{}.tmp", nanoid::nanoid!(12)));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let written = options
        .open(&temporary)
        .and_then(|mut file| {
            file.write_all(body)?;
            file.sync_all()
        })
        .and_then(|()| std::fs::rename(&temporary, path));
    if written.is_err() {
        let _ = std::fs::remove_file(&temporary);
    }
    written.map_err(|e| e.to_string())
}
