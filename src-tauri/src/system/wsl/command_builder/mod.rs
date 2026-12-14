use super::*;

pub fn command_builder_for_wsl(
    target: &WslPath,
    initial_command: Option<&str>,
    extra_args: &[String],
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
