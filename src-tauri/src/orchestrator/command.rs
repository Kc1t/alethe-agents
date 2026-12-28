//! The `/alethe:orchestrate` command of a Claude terminal.
//!
//! Handed to each session as a plugin (`--plugin-dir`) instead of being installed in the person's
//! own configuration. `--add-dir` loads it too, but Claude asks to trust that folder every time.

use std::path::{Path, PathBuf};

use tauri::AppHandle;

const COMMAND: &str = include_str!("../../assets/orchestrate-command.md");
const COMMAND_FILE: &str = "skills/orchestrate/SKILL.md";
const MANIFEST: &str =
    "{\n  \"name\": \"alethe\",\n  \"description\": \"Alethe's orchestrate command\"\n}\n";
const MANIFEST_FILE: &str = ".claude-plugin/plugin.json";

/// The command with one kind of line ending: a Windows checkout may build it in with the other.
fn command_text() -> String {
    COMMAND.replace("\r\n", "\n")
}

/// Writes `text` to `file` unless it is already there: every session shares it, and one may be
/// reading it.
fn write_if_changed(file: &Path, text: &str) -> Result<(), String> {
    if std::fs::read_to_string(file).is_ok_and(|current| current == text) {
        return Ok(());
    }
    if let Some(parent) = file.parent() {
        std::fs::create_dir_all(parent).map_err(|error| format!("write_failed:{error}"))?;
    }
    std::fs::write(file, text).map_err(|error| format!("write_failed:{error}"))
}

/// Writes the plugin under `base` and returns the folder to hand to Claude.
fn write_command(base: &Path) -> Result<PathBuf, String> {
    let dir = base.join("claude-plugin");
    write_if_changed(&dir.join(MANIFEST_FILE), MANIFEST)?;
    write_if_changed(&dir.join(COMMAND_FILE), &command_text())?;
    Ok(dir)
}

#[tauri::command(async)]
pub fn orchestrate_command_dir(app: AppHandle) -> Result<String, String> {
    let dir = write_command(&crate::system::paths::app_data_dir(&app)?)?;
    Ok(dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_command_is_written_once_and_repaired_when_it_changed() {
        let base = std::env::temp_dir().join(format!("alethe-command-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);

        let dir = write_command(&base).expect("written");
        let file = dir.join(COMMAND_FILE);
        let written = std::fs::read_to_string(&file).expect("the command");
        assert!(written.starts_with("---\nname: orchestrate\n"), "{written}");
        assert!(written.contains("$ARGUMENTS"), "{written}");

        std::fs::write(&file, "edited").expect("an edit");
        write_command(&base).expect("written again");
        assert_eq!(
            std::fs::read_to_string(&file).expect("the command"),
            command_text()
        );
        let _ = std::fs::remove_dir_all(&base);
    }

    #[test]
    fn the_folder_is_a_plugin_named_alethe() {
        let base = std::env::temp_dir().join(format!("alethe-plugin-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&base);

        let dir = write_command(&base).expect("written");
        let manifest: serde_json::Value = serde_json::from_str(
            &std::fs::read_to_string(dir.join(MANIFEST_FILE)).expect("the manifest"),
        )
        .expect("valid json");
        assert_eq!(manifest["name"], "alethe");
        assert!(!dir.join(".claude").exists());
        let _ = std::fs::remove_dir_all(&base);
    }
}
