//! Starting an agent with its first message as an argument. Typing it instead would press Enter on
//! whatever a fresh agent asks first, such as whether to trust the folder.
//!
//! The message is free text, often several lines long and written by another agent, so no shell ever
//! reads it. A POSIX login shell, here or inside WSL, only sees the name of a variable. On Windows
//! the agent's own program is started: PowerShell and the `cmd.exe` behind npm's `.cmd` launchers
//! would change such text, or run a part of it. A launcher whose program is not known is refused.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use portable_pty::CommandBuilder;

use crate::system::wsl::{command_builder_for_wsl, find_cli_in_distro, WslPath};

const MESSAGE_VARIABLE: &str = "ALETHE_FIRST_MESSAGE";
/// What Windows accepts as one command line, or as one variable.
const WINDOWS_LIMIT: usize = 32_767;

/// `command`, found at `launcher`, with `extra_args` and then the message after `--`.
pub fn command_builder_with_message(
    command: &str,
    launcher: Option<&str>,
    extra_args: &[String],
    message: &str,
) -> Result<CommandBuilder, String> {
    let message = passable(message);
    let mut builder = if cfg!(windows) {
        let launcher =
            launcher.ok_or_else(|| format!("{command} was not found on this computer"))?;
        let find_node = || super::find_windows_cli_launcher("node");
        let (program, script) = without_shim(Path::new(launcher), find_node)?;
        let mut builder = CommandBuilder::new(&program);
        builder.args(script);
        builder.args(extra_args);
        builder.args(["--", &message]);
        require_fitting(builder.get_argv().iter().map(|part| part.to_string_lossy()))?;
        builder
    } else {
        let mut builder = CommandBuilder::new(super::default_shell());
        builder.arg("-lc");
        builder.arg(posix_line(launcher.unwrap_or(command), extra_args));
        builder.env(MESSAGE_VARIABLE, message);
        builder
    };
    super::terminal::finish_environment(&mut builder, Some(command));
    Ok(builder)
}

/// The same inside a WSL distro. `wsl.exe` reads its command line in its own way, so the message
/// crosses as a variable.
pub fn wsl_command_builder_with_message(
    target: &WslPath,
    command: &str,
    extra_args: &[String],
    message: &str,
    env: Option<&HashMap<String, String>>,
) -> Result<CommandBuilder, String> {
    let message = passable(message);
    require_fitting([MESSAGE_VARIABLE, &message].into_iter())?;
    let program = find_cli_in_distro(&target.distro, command);
    let line = posix_line(program.as_deref().unwrap_or(command), extra_args);
    let mut env = env.cloned().unwrap_or_default();
    env.insert(MESSAGE_VARIABLE.to_string(), message);
    Ok(command_builder_for_wsl(
        target,
        None,
        &[],
        Some(&line),
        Some(&env),
    ))
}

/// No system passes a NUL inside an argument or a variable.
fn passable(message: &str) -> String {
    message.replace('\0', "")
}

/// Runs the agent with the variable's value as its last argument, and without the variable.
fn posix_line(program: &str, extra_args: &[String]) -> String {
    let quoted = |text: &str| format!("'{}'", text.replace('\'', "'\\''"));
    let mut line = format!("exec env -u {MESSAGE_VARIABLE} {}", quoted(program));
    for argument in extra_args {
        line.push(' ');
        line.push_str(&quoted(argument));
    }
    line.push_str(&format!(" -- \"${MESSAGE_VARIABLE}\""));
    line
}

/// Counts what quoting adds at most: two quotes, a space, and one more for each `"` and `\`.
fn require_fitting<Part: AsRef<str>>(parts: impl Iterator<Item = Part>) -> Result<(), String> {
    let length: usize = parts
        .map(|part| {
            let part = part.as_ref();
            part.encode_utf16().count() + part.matches(['"', '\\']).count() + 3
        })
        .sum();
    if length < WINDOWS_LIMIT {
        return Ok(());
    }
    Err("that message is too long to start an agent with on Windows: put it in a file the agent can read".to_string())
}

/// The program a launcher ends up running, and the script it hands it when that is Node.
fn without_shim(
    launcher: &Path,
    find_node: impl Fn() -> Option<PathBuf>,
) -> Result<(PathBuf, Option<PathBuf>), String> {
    let refused = || {
        format!(
            "{} cannot take a first message on this computer: open the terminal without one",
            launcher.display()
        )
    };
    // A missing or incomplete path would be searched for, and could turn out to be a script.
    if !launcher.is_absolute() || !launcher.is_file() {
        return Err(refused());
    }
    if is_program(launcher) {
        return Ok((launcher.to_path_buf(), None));
    }
    let folder = launcher.parent().ok_or_else(refused)?;
    let text = std::fs::read_to_string(launcher).map_err(|_| refused())?;
    let target = shim_target(&text)
        .map(|target| {
            target
                .split(['\\', '/'])
                .fold(folder.to_path_buf(), |path, part| path.join(part))
        })
        .filter(|target| target.is_file())
        .ok_or_else(refused)?;
    if is_program(&target) {
        return Ok((target, None));
    }
    let node = Some(folder.join("node.exe"))
        .filter(|beside| beside.is_file())
        .or_else(find_node)
        .filter(|node| is_program(node))
        .ok_or_else(refused)?;
    Ok((node, Some(target)))
}

/// Windows starts these itself. For anything else it may bring in `cmd.exe`.
fn is_program(path: &Path) -> bool {
    path.extension()
        .is_some_and(|extension| extension.eq_ignore_ascii_case("exe"))
}

/// What an npm or pnpm launcher runs, relative to its own folder. These files are generated and all
/// name their target the same way: quoted, after the variable that holds the folder.
fn shim_target(text: &str) -> Option<String> {
    text.split('"').find_map(|quoted| {
        let inner = ["%dp0%", "%~dp0", "$basedir"]
            .iter()
            .find_map(|folder| quoted.strip_prefix(folder))?
            .trim_start_matches(['\\', '/']);
        let lower = inner.to_lowercase().replace('\\', "/");
        let is_target = [".js", ".cjs", ".mjs", ".exe"]
            .iter()
            .any(|extension| lower.ends_with(extension));
        let name = lower.rsplit('/').next().unwrap_or(&lower);
        (is_target && name != "node.exe").then(|| inner.to_string())
    })
}

#[cfg(test)]
mod tests;
