//! Marks the two hooks Alethe adds to a project as trusted, so a new Codex terminal does not stop
//! at "Hooks need review" because of them.
//!
//! Codex trusts a hook when its state holds the hash of what it would run. That state is read from
//! the person's own config and from `-c`, never from a project file, so Alethe passes it at launch
//! (openai/codex, `hooks/src/engine/discovery.rs` and `hooks/src/config_rules.rs`). The hash is
//! made here from the command Alethe writes, never from what the file holds: a hook that says
//! anything else keeps asking. If Codex changes the formula, its screen comes back.

use std::path::Path;

use toml_edit::{DocumentMut, Item, Table};

use crate::system::filesystem::strip_extended_prefix;
use crate::system::wsl::{parse_wsl_unc, wsl_target};

/// How each event is written in the config, and in the key and hash Codex makes for it.
pub(super) const HOOK_EVENTS: [(&str, &str); 2] = [
    ("SubagentStart", "subagent_start"),
    ("SubagentStop", "subagent_stop"),
];
pub(super) const HOOK_MATCHER: &str = ".*";
pub(super) const HOOK_TIMEOUT_SECS: i64 = 5;
/// What Codex runs outside Windows, where there is no forwarder yet.
pub(super) const HOOK_COMMAND: &str = "true";

/// The system Codex itself runs on, which is Linux for a project inside a WSL distro.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum CodexSystem {
    Windows,
    Posix,
}

/// The launch arguments that trust Alethe's own hooks for a Codex started in `cwd`. `roots` are
/// the checkouts whose `.codex/config.toml` Codex may take hooks from.
pub(super) fn trust_args(cwd: &str, roots: &[&Path], command_windows: &str) -> Vec<String> {
    let in_wsl = wsl_target(cwd).is_some();
    let system = if cfg!(windows) && !in_wsl {
        CodexSystem::Windows
    } else {
        CodexSystem::Posix
    };
    let mut trusted: Vec<(String, String)> = Vec::new();
    for root in roots {
        let Ok(body) = std::fs::read_to_string(root.join(".codex").join("config.toml")) else {
            continue;
        };
        for folder in spellings(root, cwd) {
            let folder = match parse_wsl_unc(&folder).filter(|_| in_wsl) {
                Some(inside) => inside.linux_path,
                None => folder,
            };
            for entry in trusted_hooks(&body, &folder, command_windows, system) {
                if !trusted.contains(&entry) {
                    trusted.push(entry);
                }
            }
        }
    }
    state_override(&trusted, system)
        .map(|value| vec!["-c".to_string(), value])
        .unwrap_or_default()
}

/// The names Codex may know a folder by: the resolved one, and the one the terminal was opened
/// with, since Windows keeps the letter case and the mapped drive it was given.
fn spellings(root: &Path, cwd: &str) -> Vec<String> {
    let resolved = strip_extended_prefix(&root.to_string_lossy());
    let given = Path::new(cwd)
        .ancestors()
        .find(|folder| folder.canonicalize().is_ok_and(|real| real == root))
        .map(|folder| strip_extended_prefix(&folder.to_string_lossy()));
    let mut names = vec![resolved];
    names.extend(given.filter(|given| *given != names[0]));
    names
}

/// The state key and the hash of each hook in `body` that is exactly the one Alethe writes.
pub(super) fn trusted_hooks(
    body: &str,
    folder: &str,
    command_windows: &str,
    system: CodexSystem,
) -> Vec<(String, String)> {
    let Ok(document) = body.parse::<DocumentMut>() else {
        return Vec::new();
    };
    let source = config_path(folder, system);
    let command = match system {
        CodexSystem::Windows => command_windows,
        CodexSystem::Posix => HOOK_COMMAND,
    };
    let mut trusted = Vec::new();
    for (event, key) in HOOK_EVENTS {
        let groups = document
            .get("hooks")
            .and_then(|hooks| hooks.get(event))
            .and_then(Item::as_array_of_tables);
        for (index, group) in groups.into_iter().flatten().enumerate() {
            if is_written_by_alethe(group, command_windows) {
                trusted.push((format!("{source}:{key}:{index}:0"), hook_hash(key, command)));
            }
        }
    }
    trusted
}

fn is_written_by_alethe(group: &Table, command_windows: &str) -> bool {
    let text = |table: &Table, key: &str, value: &str| {
        table.get(key).and_then(Item::as_str) == Some(value)
    };
    let Some(handlers) = group.get("hooks").and_then(Item::as_array_of_tables) else {
        return false;
    };
    let mut handlers = handlers.iter();
    let (Some(handler), None) = (handlers.next(), handlers.next()) else {
        return false;
    };
    group.len() == 2
        && text(group, "matcher", HOOK_MATCHER)
        && handler.len() == 4
        && text(handler, "type", "command")
        && text(handler, "command", HOOK_COMMAND)
        && text(handler, "commandWindows", command_windows)
        && handler.get("timeout").and_then(Item::as_integer) == Some(HOOK_TIMEOUT_SECS)
}

/// The path of a project's Codex config, written the way Codex shows it.
pub(super) fn config_path(folder: &str, system: CodexSystem) -> String {
    let (folder, separator) = match system {
        CodexSystem::Windows => (folder.replace('/', "\\"), '\\'),
        CodexSystem::Posix => (folder.to_string(), '/'),
    };
    let folder = folder.trim_end_matches(separator);
    format!("{folder}{separator}.codex{separator}config.toml")
}

/// The SHA-256 of the hook as compact JSON with its keys in order, as Codex computes it.
pub(super) fn hook_hash(event: &str, command: &str) -> String {
    use sha2::{Digest, Sha256};
    // The keys are written in order here, because this app's JSON objects keep the order given.
    let identity = serde_json::json!({
        "event_name": event,
        "hooks": [{
            "async": false,
            "command": command,
            "timeout": HOOK_TIMEOUT_SECS,
            "type": "command",
        }],
        "matcher": HOOK_MATCHER,
    });
    let digest = Sha256::digest(identity.to_string().as_bytes());
    let hex: String = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    format!("sha256:{hex}")
}

/// The `hooks.state` override, or none when there is nothing to trust or a path cannot be passed.
pub(super) fn state_override(trusted: &[(String, String)], system: CodexSystem) -> Option<String> {
    let entries: Vec<String> = trusted
        .iter()
        .filter_map(|(key, hash)| {
            Some(format!(
                "{}={{trusted_hash='{hash}'}}",
                quoted(key, system)?
            ))
        })
        .collect();
    (!entries.is_empty()).then(|| format!("hooks.state={{{}}}", entries.join(",")))
}

/// A TOML key that reaches Codex unchanged. On Windows the launch goes through PowerShell, which
/// drops double quotes, and often through a `.cmd` launcher, where `cmd.exe` would act on the
/// characters refused here. A folder named with one of them keeps Codex's own question.
pub(crate) fn quoted(key: &str, system: CodexSystem) -> Option<String> {
    if key.contains(char::is_control) {
        return None;
    }
    // JSON escaping is also how TOML escapes a one-line string, the only kind a key can be.
    match system {
        CodexSystem::Windows
            if key.contains(['\'', '"', '%', '&', '|', '<', '>', '^', '!', '(', ')']) =>
        {
            None
        }
        CodexSystem::Posix if key.contains('\'') => serde_json::to_string(key).ok(),
        _ => Some(format!("'{key}'")),
    }
}
