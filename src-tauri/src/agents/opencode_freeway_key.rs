//! Hands OpenCode a free key that the person typed in the Freeway panel.
//!
//! The key goes through stdin into OpenCode's own store. Alethe keeps no copy, and the key is never
//! part of a command line, a log or an error.

use std::io::Write;
use std::path::Path;
use std::process::Stdio;
use std::time::{Duration, Instant};

use serde_json::json;
use tauri::AppHandle;

use crate::agents::cli_resolver::find_windows_cli_launcher;
use crate::agents::provider_common::run_blocking;

/// The sources of Freeway that need a key.
const KEY_SOURCES: [&str; 10] = [
    "amd-tokenlab",
    "dahl",
    "dl",
    "freeinference",
    "nvidia",
    "openrouter",
    "orcarouter",
    "reflection",
    "requesty",
    "zai",
];
const KEY_LEN: std::ops::RangeInclusive<usize> = 8..=400;
const OPENCODE_TIMEOUT: Duration = Duration::from_secs(30);
const EXIT_POLL: Duration = Duration::from_millis(50);

const NVIDIA_CHAT_URL: &str = "https://integrate.api.nvidia.com/v1/chat/completions";
/// Small and always on. NVIDIA looks at the key only when the request names a model.
const NVIDIA_CHECK_MODEL: &str = "nvidia/nemotron-3.5-lightning-30b-a3b";
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

fn credential_id(source: &str) -> String {
    format!("cred_alethe_{source}")
}

/// What `opencode auth import` reads.
fn credential(source: &str, key: &str) -> Result<String, String> {
    if !KEY_SOURCES.contains(&source) {
        return Err("freeway_unknown_source".to_string());
    }
    if !KEY_LEN.contains(&key.len()) || !key.chars().all(|c| c.is_ascii_graphic()) {
        return Err("freeway_key_invalid".to_string());
    }
    let entry = json!({
        "id": credential_id(source),
        "integrationID": source,
        "label": "Alethe Freeway",
        "active": true,
        "value": { "type": "key", "key": key },
    });
    Ok(json!([entry]).to_string())
}

/// Whether the source turned the key down. Anything else, such as no internet or a busy model, says
/// nothing about the key, so it does not stop the person.
async fn is_refused(source: &str, key: &str) -> bool {
    if source != "nvidia" {
        return false;
    }
    let body = json!({
        "model": NVIDIA_CHECK_MODEL,
        "messages": [{ "role": "user", "content": "hi" }],
        "max_tokens": 1,
    });
    let request = reqwest::Client::new()
        .post(NVIDIA_CHAT_URL)
        .bearer_auth(key)
        .json(&body)
        .timeout(CHECK_TIMEOUT);
    match request.send().await {
        Ok(response) => matches!(response.status().as_u16(), 401 | 403),
        Err(_) => false,
    }
}

/// Runs OpenCode and tells whether it worked. Its output is dropped: it may start its background
/// service, which must not hold a pipe of ours open, and nothing it prints is needed.
fn opencode(program: &Path, args: &[&str], input: &str, cwd: &Path) -> bool {
    let mut command = crate::process::child_env::command(program);
    command
        .args(args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    crate::process::child_env::hide_console(&mut command);
    let Ok(mut child) = command.spawn() else {
        return false;
    };
    if let Some(mut stdin) = child.stdin.take() {
        // One that exits before reading fails here too, and its exit code says so below.
        let _ = stdin.write_all(input.as_bytes());
    }
    let deadline = Instant::now() + OPENCODE_TIMEOUT;
    while Instant::now() < deadline {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Ok(None) => std::thread::sleep(EXIT_POLL),
            Err(_) => return false,
        }
    }
    let _ = child.kill();
    let _ = child.wait();
    false
}

fn save(program: &Path, source: &str, credential: &str, cwd: &Path) -> Result<(), String> {
    // An import skips an id that is already there. Without an old key this fails, which is fine.
    let id = credential_id(source);
    opencode(program, &["auth", "logout", source, &id], "", cwd);
    if opencode(program, &["auth", "import"], credential, cwd) {
        Ok(())
    } else {
        Err("freeway_key_not_saved".to_string())
    }
}

/// Saves a key in OpenCode, in place of the one Alethe saved before for the same source.
#[tauri::command]
pub async fn opencode_freeway_connect(
    app: AppHandle,
    source: String,
    key: String,
) -> Result<(), String> {
    let key = key.trim();
    let credential = credential(&source, key)?;
    if is_refused(&source, key).await {
        return Err("freeway_key_refused".to_string());
    }
    // A folder of our own: OpenCode opens the folder it starts in as a project.
    let cwd = crate::system::paths::app_data_dir(&app)?.join("freeway");
    run_blocking("opencode_freeway_connect", move || {
        let program = find_windows_cli_launcher("opencode").ok_or("opencode_missing")?;
        std::fs::create_dir_all(&cwd).map_err(|e| format!("mkdir_failed:{e}"))?;
        save(&program, &source, &credential, &cwd)
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::agents::opencode_freeway::PLUGIN_SOURCE;

    #[test]
    fn a_key_becomes_the_active_credential_of_its_source() {
        let raw = credential("nvidia", "nvapi-example-1").unwrap();
        let entries: serde_json::Value = serde_json::from_str(&raw).unwrap();
        assert_eq!(entries[0]["integrationID"], "nvidia");
        assert_eq!(entries[0]["active"], true);
        assert_eq!(entries[0]["value"]["key"], "nvapi-example-1");
    }

    /// OpenCode does not know these, so only the plugin says which ones there are.
    #[test]
    fn every_source_that_the_plugin_adds_takes_a_key() {
        // By line, because Git on Windows may check the plugin file out with CRLF.
        let sources: Vec<_> = PLUGIN_SOURCE
            .lines()
            .skip_while(|line| *line != "const ADDED = {")
            .take_while(|line| *line != "}")
            .filter_map(|line| line.strip_prefix("  ")?.strip_suffix(": {"))
            .filter(|name| !name.starts_with(' '))
            .collect();
        assert!(sources.contains(&"dahl"), "{sources:?}");
        for source in sources {
            assert!(credential(source, "example-key-1").is_ok(), "{source}");
        }
    }

    #[test]
    fn only_known_sources_and_plausible_keys_are_taken() {
        assert_eq!(
            credential("anthropic", "nvapi-example-1").unwrap_err(),
            "freeway_unknown_source"
        );
        for key in [
            "",
            "short",
            "two words here",
            "linha\nquebrada",
            "chave-com-ç",
        ] {
            let error = credential("nvidia", key).unwrap_err();
            assert_eq!(error, "freeway_key_invalid");
        }
    }

    #[cfg(unix)]
    #[test]
    fn the_key_reaches_opencode_only_through_stdin() {
        use std::os::unix::fs::PermissionsExt;

        let dir = std::env::temp_dir().join(format!("alethe-freeway-key-{}", nanoid::nanoid!(8)));
        std::fs::create_dir_all(&dir).unwrap();
        let program = dir.join("opencode");
        // Writes down how it was called, and fails a logout like OpenCode does without an old key.
        let script = "#!/bin/sh\necho \"$@\" >> args\n[ \"$2\" = logout ] && exit 1\ncat > stdin\n";
        std::fs::write(&program, script).unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();

        save(&program, "nvidia", "[the key]", &dir).unwrap();

        assert_eq!(
            std::fs::read_to_string(dir.join("stdin")).unwrap(),
            "[the key]"
        );
        assert_eq!(
            std::fs::read_to_string(dir.join("args")).unwrap(),
            "auth logout nvidia cred_alethe_nvidia\nauth import\n"
        );
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_missing_opencode_is_an_error() {
        let missing = Path::new("alethe-no-such-program");
        let saved = save(missing, "nvidia", "[]", &std::env::temp_dir());
        assert_eq!(saved.unwrap_err(), "freeway_key_not_saved");
    }
}
