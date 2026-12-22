//! Which idle agents may be suspended to free memory, and in what order.

use serde_json::{json, Value};

use super::*;

const SPAWN_GRACE_SECONDS: u64 = 120;
const DEFAULT_IDLE_MINUTES: i64 = 10;
const NOT_RESUMABLE: &str = "its conversation could not be resumed later";
const NOT_SUSPENDED: &str = "it became active again, or its process did not end";

/// Claude sources one of these files in every shell it starts.
const CLAUDE_SNAPSHOTS: &str = "/.claude/shell-snapshots/";
/// The shells Codex starts a command in: with `-lc` on Unix, with `-Command` on Windows.
const UNIX_SHELLS: [&str; 4] = ["zsh", "bash", "sh", "fish"];
const WINDOWS_SHELLS: [&str; 2] = ["powershell", "pwsh"];

struct Choice {
    picked: Vec<ControlledTerminal>,
    skipped: Vec<(ControlledTerminal, &'static str)>,
}

impl WorkspaceControl {
    pub(super) fn suspend(&self, arguments: &Arguments, caller: &Caller) -> Result<Value, String> {
        let ids: Option<Vec<String>> =
            arguments
                .get("terminalIds")
                .and_then(Value::as_array)
                .map(|ids| {
                    ids.iter()
                        .filter_map(Value::as_str)
                        .map(ToOwned::to_owned)
                        .collect()
                });
        let oldest = whole_number(arguments, "oldest");
        let workspace = self.host.workspace(Detail::Processes)?;
        let (candidates, count, idle_seconds) = match (ids, oldest) {
            (Some(ids), None) => {
                let chosen: Vec<ControlledTerminal> = ids
                    .iter()
                    .map(|id| workspace.terminal(id))
                    .collect::<Result<_, _>>()?;
                let count = chosen.len();
                (chosen, count, 0)
            }
            (None, Some(oldest)) => {
                let minutes = whole_number(arguments, "idleMinutes")
                    .unwrap_or(DEFAULT_IDLE_MINUTES)
                    .max(0) as u64;
                let running = workspace
                    .terminals()
                    .filter(|terminal| terminal.is_running())
                    .cloned()
                    .collect();
                (
                    oldest_first(running),
                    oldest.max(0) as usize,
                    minutes.saturating_mul(60),
                )
            }
            _ => return Err("pass either oldest or terminalIds".to_string()),
        };
        if count == 0 {
            return Err("ask for at least one terminal".to_string());
        }
        let choice = self.choose(count, candidates, &caller.id, idle_seconds);
        let choice = self.recheck(choice, &caller.id, idle_seconds)?;
        self.suspend_picked(choice)
    }

    fn choose(
        &self,
        count: usize,
        candidates: Vec<ControlledTerminal>,
        caller: &str,
        idle_seconds: u64,
    ) -> Choice {
        let mut choice = Choice {
            picked: Vec::new(),
            skipped: Vec::new(),
        };
        for candidate in candidates {
            if choice.picked.len() >= count {
                break;
            }
            if let Some(refusal) = suspension_refusal(&candidate, caller, idle_seconds) {
                choice.skipped.push((candidate, refusal));
            } else if self.host.can_resume(&candidate.id) {
                choice.picked.push(candidate);
            } else {
                choice.skipped.push((candidate, NOT_RESUMABLE));
            }
        }
        choice
    }

    /// Checking what can be resumed takes a while, and an agent may have started working meanwhile.
    fn recheck(&self, choice: Choice, caller: &str, idle_seconds: u64) -> Result<Choice, String> {
        let mut result = Choice {
            picked: Vec::new(),
            skipped: choice.skipped,
        };
        if choice.picked.is_empty() {
            return Ok(result);
        }
        let workspace = self.host.workspace(Detail::Processes)?;
        for picked in choice.picked {
            let Ok(current) = workspace.terminal(&picked.id) else {
                continue;
            };
            match suspension_refusal(&current, caller, idle_seconds) {
                Some(refusal) => result.skipped.push((current, refusal)),
                None => result.picked.push(current),
            }
        }
        Ok(result)
    }

    fn suspend_picked(&self, choice: Choice) -> Result<Value, String> {
        let ids: Vec<String> = choice
            .picked
            .iter()
            .map(|terminal| terminal.id.clone())
            .collect();
        let done = if ids.is_empty() {
            Vec::new()
        } else {
            self.host.suspend(&ids)?
        };
        let (suspended, failed): (Vec<_>, Vec<_>) = choice
            .picked
            .into_iter()
            .partition(|terminal| done.contains(&terminal.id));
        let mut skipped = choice.skipped;
        skipped.extend(failed.into_iter().map(|terminal| (terminal, NOT_SUSPENDED)));
        let freed: u64 = suspended
            .iter()
            .filter_map(|terminal| terminal.memory_mb)
            .sum();
        Ok(json!({
            "suspended": suspended.iter().map(|terminal| json!({
                "terminalId": terminal.id,
                "title": terminal.title,
                "quietSeconds": terminal.quiet_seconds.unwrap_or(0),
                "memoryMB": terminal.memory_mb.unwrap_or(0)
            })).collect::<Vec<_>>(),
            "freedMB": freed,
            "skipped": skipped.iter().map(|(terminal, reason)| json!({
                "terminalId": terminal.id,
                "title": terminal.title,
                "reason": reason
            })).collect::<Vec<_>>()
        }))
    }
}

/// Why this terminal may not be suspended, if it may not.
pub(super) fn suspension_refusal(
    terminal: &ControlledTerminal,
    caller: &str,
    idle_seconds: u64,
) -> Option<&'static str> {
    if terminal.is_caller(caller) {
        Some("it is your own terminal")
    } else if terminal.is_shell {
        Some("it is a shell, and closing it would lose what runs in it")
    } else if !terminal.is_running() {
        Some("it is not running")
    } else if terminal.is_busy() {
        Some("it is working")
    } else if terminal.needs_answer() {
        Some("it is waiting for an answer from the person")
    } else if terminal.is_visible || terminal.is_in_use {
        Some("it is on screen")
    } else if terminal.age_seconds.unwrap_or(0) < SPAWN_GRACE_SECONDS {
        Some("it started less than two minutes ago")
    } else if terminal.has_pending_message {
        Some("it has not started on its first message, so it may be asking the person something")
    } else if terminal.live_workers > 0 {
        Some("workers it delegated have not finished")
    } else if terminal.runs_background_command {
        Some("a command it started is still running")
    } else if terminal.hides_its_processes {
        Some("it runs inside WSL, so a command it left running could not be seen from here")
    } else if terminal.quiet_seconds.unwrap_or(0) < idle_seconds {
        Some("it was active more recently than the idle time asked for")
    } else {
        None
    }
}

pub(super) fn oldest_first(mut terminals: Vec<ControlledTerminal>) -> Vec<ControlledTerminal> {
    terminals.sort_by(|one, other| {
        other
            .quiet_seconds
            .cmp(&one.quiet_seconds)
            .then_with(|| one.id.cmp(&other.id))
    });
    terminals
}

/// Whether one of an agent's child processes is a command it started, as opposed to one of its MCP
/// servers (which on Windows usually run under `cmd /c`, so that says nothing). Takes command lines.
pub fn runs_background_command<'a>(commands: impl IntoIterator<Item = &'a str>) -> bool {
    commands.into_iter().any(|command| {
        let command = command.replace('\\', "/");
        command.contains(CLAUDE_SNAPSHOTS) || is_codex_command(&command)
    })
}

/// `/bin/bash -lc npm test`, or `"C:/.../pwsh.exe" -NoProfile -Command npm test`.
fn is_codex_command(command: &str) -> bool {
    let command = command.to_lowercase();
    let (program, rest) = match command.strip_prefix('"') {
        Some(quoted) => quoted.split_once('"').unwrap_or((quoted, "")),
        None => match command.find(".exe ") {
            Some(end) => command.split_at(end + ".exe".len()),
            None => command.split_once(' ').unwrap_or((&command, "")),
        },
    };
    let name = program.rsplit('/').next().unwrap_or(program);
    let name = name.strip_suffix(".exe").unwrap_or(name);
    let mut arguments = rest.split_whitespace();
    if UNIX_SHELLS.contains(&name) {
        return arguments.next() == Some("-lc");
    }
    WINDOWS_SHELLS.contains(&name) && arguments.any(|argument| argument == "-command")
}
