use super::*;

/// `command_line` is an orchestrator shell's line (`npm run dev`): with no `initial_command`, it
/// runs through the distro's login shell and the PTY ends with it, as on a native terminal.
pub fn command_builder_for_wsl(
    target: &WslPath,
    initial_command: Option<&str>,
    extra_args: &[String],
    command_line: Option<&str>,
    env: Option<&HashMap<String, String>>,
) -> CommandBuilder {
    let mut builder = CommandBuilder::new("wsl.exe");
    builder.arg("-d");
    builder.arg(&target.distro);

    // A plain WSL tab launches `wsl.exe` itself. Its cwd already names the distro, so it gets the
    // login shell there instead of a nested `wsl.exe` found through interop.
    let trimmed = initial_command
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .filter(|value| !is_wsl_launcher(value));

    if let Some(command) = trimmed {
        match find_cli_in_distro(&target.distro, command) {
            Some(resolved) => {
                let shell = distro_login_shell(&target.distro);
                for arg in resolved_command_args(&shell, &resolved, extra_args) {
                    builder.arg(arg);
                }
            }
            None => {
                let mut line = format!("exec {}", shell_quote(command));
                for arg in extra_args {
                    line.push(' ');
                    line.push_str(&shell_quote(arg));
                }
                builder.arg("-e");
                builder.arg("/bin/sh");
                builder.arg("-lc");
                builder.arg(line);
            }
        }
    } else if let Some(line) = command_line.map(str::trim).filter(|line| !line.is_empty()) {
        for arg in command_line_args(&distro_login_shell(&target.distro), line) {
            builder.arg(arg);
        }
    }

    builder.env("TERM", "xterm-256color");
    builder.env("COLORTERM", "truecolor");
    // Without it `wsl.exe` writes its own messages and errors as UTF-16LE.
    builder.env("WSL_UTF8", "1");
    if let Some(extra_env) = env {
        for (key, value) in extra_env {
            builder.env(key, value);
        }
    }

    let mut wslenv = Vec::<String>::new();
    if let Ok(existing) = std::env::var("WSLENV") {
        for entry in existing.split(':') {
            push_wslenv(&mut wslenv, entry, false);
        }
    }
    push_wslenv(&mut wslenv, "TERM", true);
    push_wslenv(&mut wslenv, "COLORTERM", true);
    if let Some(extra_env) = env {
        for key in extra_env.keys() {
            push_wslenv(&mut wslenv, key, true);
        }
    }
    builder.env("WSLENV", wslenv.join(":"));

    builder
}

/// Runs `line` as given (it can chain commands) through the login shell, so the profile that sets
/// up `PATH` (nvm, pyenv) applies, the same shell a resolved CLI launches through.
fn command_line_args(shell: &str, line: &str) -> Vec<String> {
    let (program, flags) = posix_login_shell(shell);
    vec![
        "-e".to_string(),
        program,
        flags.to_string(),
        line.to_string(),
    ]
}

fn is_wsl_launcher(command: &str) -> bool {
    let name = command.rsplit(['/', '\\']).next().unwrap_or(command);
    name.eq_ignore_ascii_case("wsl") || name.eq_ignore_ascii_case("wsl.exe")
}

const NEVER_CROSS: [&str; 5] = ["PATH", "HOME", "TMP", "TEMP", "WSLENV"];

fn push_wslenv(list: &mut Vec<String>, entry: &str, own: bool) {
    let entry = entry.trim();
    let name = entry.split('/').next().unwrap_or_default();
    if name.is_empty()
        || NEVER_CROSS
            .iter()
            .any(|blocked| name.eq_ignore_ascii_case(blocked))
    {
        return;
    }
    match list
        .iter()
        .position(|existing| existing.split('/').next().unwrap_or_default() == name)
    {
        Some(index) if own => list[index] = entry.to_string(),
        Some(_) => {}
        None => list.push(entry.to_string()),
    }
}

fn shell_quote(value: &str) -> String {
    format!("'{}'", value.replace('\'', r"'\''"))
}

#[cfg(test)]
mod tests;
