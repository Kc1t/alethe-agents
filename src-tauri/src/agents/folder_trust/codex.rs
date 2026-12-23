//! Codex takes the trust of a folder from its command line, so nothing is written.

use std::fs;
use std::io::ErrorKind;
use std::path::Path;

use toml_edit::{DocumentMut, Item};

use crate::agents::events::codex_trust::{quoted, CodexSystem};

/// The offer to update waits for an answer before Codex starts, as the trust question does.
pub(super) const NO_UPDATE_OFFER: &str = "check_for_update_on_startup=false";

/// Empty for a folder whose name cannot be passed safely, where Codex asks as usual.
pub(super) fn trust_args(folder: &str) -> Vec<String> {
    let system = if cfg!(windows) {
        CodexSystem::Windows
    } else {
        CodexSystem::Posix
    };
    trust_args_on(folder, system)
}

pub(super) fn trust_args_on(folder: &str, system: CodexSystem) -> Vec<String> {
    match quoted(folder, system) {
        Some(key) => vec![
            "-c".to_string(),
            format!("projects={{{key}={{trust_level='trusted'}}}}"),
            "-c".to_string(),
            NO_UPDATE_OFFER.to_string(),
        ],
        None => Vec::new(),
    }
}

/// Whether the person told Codex not to trust this folder. The command line would win over that.
/// A config that cannot be read counts as a refusal, since it may hold one.
pub(super) fn is_refused(config: &Path, folder: &str) -> bool {
    let text = match fs::read_to_string(config) {
        Ok(text) => text,
        Err(error) => return error.kind() != ErrorKind::NotFound,
    };
    let Ok(document) = text.parse::<DocumentMut>() else {
        return true;
    };
    let projects = document.get("projects").and_then(Item::as_table_like);
    projects.is_some_and(|projects| {
        projects.iter().any(|(key, project)| {
            is_same(key, folder)
                && project.get("trust_level").and_then(Item::as_str) == Some("untrusted")
        })
    })
}

/// Codex tells folders apart as Windows does there, without looking at the case.
fn is_same(key: &str, folder: &str) -> bool {
    if cfg!(windows) {
        key.eq_ignore_ascii_case(folder)
    } else {
        key == folder
    }
}
