use portable_pty::CommandBuilder;
#[cfg(windows)]
use std::sync::OnceLock;

#[cfg(windows)]
use winreg::{enums::*, RegKey};

use super::search_dirs::agent_search_dirs;

pub fn default_shell() -> String {
    #[cfg(windows)]
    {
        static HAS_PWSH: OnceLock<bool> = OnceLock::new();
        if *HAS_PWSH.get_or_init(|| which::which("pwsh.exe").is_ok()) {
            return "pwsh.exe".to_string();
        }
        "powershell.exe".to_string()
    }
    #[cfg(not(windows))]
    {
        std::env::var("SHELL")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| "/bin/bash".to_string())
    }
}

/// Whether the shell accepts PowerShell's own switches. Matched on the file stem so an absolute
/// override such as `C:\Program Files\PowerShell\7\pwsh.exe` is recognized just like a bare `pwsh`.
/// Both separators are split on: a Windows path can reach a Unix build through a synced
/// `projects.json`, where `std::path` would not treat the backslashes as separators.
pub(crate) fn is_powershell(shell: &str) -> bool {
    let name = shell.rsplit(['/', '\\']).next().unwrap_or(shell);
    let stem = name.rsplit_once('.').map_or(name, |(stem, _)| stem);
    stem.eq_ignore_ascii_case("pwsh") || stem.eq_ignore_ascii_case("powershell")
}

pub fn command_builder_for_terminal(
    initial_command: Option<&str>,
    resolved_launcher: Option<&str>,
    extra_args: &[String],
    command_line: Option<&str>,
    run_as_admin: bool,
) -> Result<CommandBuilder, String> {
    let has_command = initial_command.is_some_and(|value| !value.trim().is_empty())
        || command_line.is_some_and(|value| !value.trim().is_empty());
    if run_as_admin && has_command {
        return Err("Administrator mode is available only for plain shell terminals".to_string());
    }
    let trimmed = initial_command
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let mut builder = match trimmed {
        Some(command) => {
            let arg = resolved_launcher
                .map(|s| s.to_string())
                .unwrap_or_else(|| command.to_string());
            let shell = default_shell();

            #[cfg(windows)]
            {
                let escaped = arg.replace('\'', "''");
                let extras_pwsh = extra_args
                    .iter()
                    .map(|a| format!(" '{}'", a.replace('\'', "''")))
                    .collect::<String>();
                let mut builder = CommandBuilder::new(&shell);
                builder.arg("-NoLogo");
                builder.arg("-NoProfile");
                builder.arg("-Command");
                builder.arg(format!("& '{escaped}'{extras_pwsh}; exit $LASTEXITCODE"));
                builder
            }
            #[cfg(not(windows))]
            {
                // POSIX shell: exec the launcher + args with single quotes escaped.
                let esc = |s: &str| s.replace('\'', "'\\''");
                let mut line = format!("exec '{}'", esc(&arg));
                for a in extra_args {
                    line.push_str(&format!(" '{}'", esc(a)));
                }
                let mut builder = CommandBuilder::new(&shell);
                builder.arg("-lc");
                builder.arg(line);
                builder
            }
        }
        None => {
            // A plain shell tab carries no command, so `resolved_launcher` is the shell the user
            // picked in Preferences. `pty.rs` only forwards it after confirming it is a real file.
            let shell = resolved_launcher
                .filter(|value| !value.is_empty())
                .map(str::to_string)
                .unwrap_or_else(default_shell);
            let mut builder = if run_as_admin {
                #[cfg(windows)]
                {
                    let elevation_command = if let Ok(gsudo) = which::which("gsudo.exe") {
                        gsudo
                    } else {
                        let sudo_mode = RegKey::predef(HKEY_LOCAL_MACHINE)
                            .open_subkey(r"SOFTWARE\Microsoft\Windows\CurrentVersion\Sudo")
                            .ok()
                            .and_then(|key| key.get_value::<u32, _>("Enabled").ok());
                        let policy_mode = RegKey::predef(HKEY_LOCAL_MACHINE)
                            .open_subkey(r"SOFTWARE\Policies\Microsoft\Windows\Sudo")
                            .ok()
                            .and_then(|key| key.get_value::<u32, _>("Enabled").ok());
                        if sudo_mode != Some(3) || policy_mode.is_some_and(|mode| mode != 3) {
                            return Err("An integrated administrator shell requires gsudo or Windows Sudo enabled in inline mode".to_string());
                        }
                        which::which("sudo.exe")
                            .map_err(|_| "Windows Sudo is unavailable".to_string())?
                    };
                    let mut elevated = CommandBuilder::new(elevation_command);
                    elevated.arg(&shell);
                    elevated
                }
                #[cfg(not(windows))]
                {
                    return Err("Administrator shell mode is available only on Windows".to_string());
                }
            } else {
                CommandBuilder::new(&shell)
            };
            if is_powershell(&shell) {
                builder.arg("-NoLogo");
            }
            // An orchestrator shell: the line runs through the shell and the PTY ends with it, so
            // the board can tell a running service from one that exited.
            if let Some(line) = command_line.map(str::trim).filter(|line| !line.is_empty()) {
                builder.arg(if cfg!(windows) { "-Command" } else { "-lc" });
                builder.arg(line);
            }
            builder
        }
    };
    finish_environment(&mut builder, trimmed);
    Ok(builder)
}

/// What every terminal gets, however its program is started.
pub(super) fn finish_environment(builder: &mut CommandBuilder, command: Option<&str>) {
    if cfg!(windows) {
        let existing = builder
            .get_env("Path")
            .or_else(|| builder.get_env("PATH"))
            .map(|value| value.to_string_lossy().to_string())
            .unwrap_or_default();
        let mut combined = existing;
        for extra in agent_search_dirs() {
            let extra = extra.to_string_lossy().to_string();
            if !combined
                .split(';')
                .any(|part| part.eq_ignore_ascii_case(&extra))
            {
                if !combined.is_empty() && !combined.ends_with(';') {
                    combined.push(';');
                }
                combined.push_str(&extra);
            }
        }
        builder.env("Path", combined);
    }
    builder.env("TERM", "xterm-256color");
    builder.env("COLORTERM", "truecolor");

    if command == Some("opencode") {
        builder.env("OPENTUI_FORCE_EXPLICIT_WIDTH", "false");
    }
    scrub_editor_environment(builder);
    crate::process::child_env::scrub_pty(builder);
    builder.env_remove("EDITOR");
    builder.env_remove("VISUAL");
    builder.env_remove("CLAUDECODE");
    builder.env_remove("CLAUDE_CODE_ENTRYPOINT");
    builder.env_remove("CLAUDECODE_PARENT_PID");
}

fn scrub_editor_environment(builder: &mut CommandBuilder) {
    for key in [
        "TERM_PROGRAM",
        "TERM_PROGRAM_VERSION",
        "VSCODE_CWD",
        "VSCODE_IPC_HOOK",
        "VSCODE_IPC_HOOK_CLI",
        "VSCODE_GIT_ASKPASS_NODE",
        "VSCODE_GIT_ASKPASS_EXTRA_ARGS",
        "VSCODE_GIT_ASKPASS_MAIN",
        "VSCODE_GIT_IPC_HANDLE",
        "GIT_ASKPASS",
        "ELECTRON_RUN_AS_NODE",
    ] {
        builder.env_remove(key);
    }
}
