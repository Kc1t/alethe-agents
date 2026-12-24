use super::binary::DEFAULT_COMMAND;
use super::hooks::{hook_config_cache, HookConfigKey};
use super::mcp::{transport_for, McpTransport};
use super::probe::{parse_major, probe_version_with_timeout, VERSION_PROBE_TIMEOUT};
use super::*;
use direct_spawn::version_probe_command;
use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

// Inline module: the spawn guard in `process/child_env.rs` skips `#[cfg(test)] mod` blocks, and
// this helper starts a process directly.
#[cfg(test)]
mod direct_spawn {
    use crate::git::control::hide_console;
    use std::process::Command;

    pub(super) fn version_probe_command(script: &str) -> Command {
        #[cfg(windows)]
        let mut command = Command::new("powershell.exe");
        #[cfg(windows)]
        command.args(["-NoProfile", "-NonInteractive", "-Command", script]);
        #[cfg(not(windows))]
        let mut command = Command::new("sh");
        #[cfg(not(windows))]
        command.args(["-c", script]);
        hide_console(&mut command);
        command
    }
}

#[test]
fn version_probe_returns_successful_version_output() {
    #[cfg(windows)]
    let script = "[Console]::Out.Write('ai-memory 3.1.1')";
    #[cfg(not(windows))]
    let script = "printf 'ai-memory 3.1.1'";
    assert_eq!(
        probe_version_with_timeout(version_probe_command(script), Duration::from_secs(30)),
        Some("ai-memory 3.1.1".to_string())
    );
}

#[test]
fn version_probe_rejects_unsuccessful_commands() {
    assert_eq!(
        probe_version_with_timeout(version_probe_command("exit 1"), VERSION_PROBE_TIMEOUT),
        None
    );
}

#[test]
fn hung_version_probe_returns_within_its_budget() {
    #[cfg(windows)]
    let script = "[Console]::Out.Write('ai-memory 3.1.1'); Start-Sleep -Seconds 60";
    #[cfg(not(windows))]
    let script = "printf 'ai-memory 3.1.1'; exec sleep 60";
    let started = std::time::Instant::now();
    assert_eq!(
        probe_version_with_timeout(version_probe_command(script), Duration::from_millis(200)),
        None
    );
    assert!(started.elapsed() < VERSION_PROBE_TIMEOUT);
}

#[test]
fn version_probe_preserves_success_with_empty_output() {
    assert_eq!(
        probe_version_with_timeout(version_probe_command("exit 0"), Duration::from_secs(30)),
        Some(String::new())
    );
}

#[test]
fn closing_stdout_does_not_let_a_hung_probe_block() {
    #[cfg(windows)]
    let script = "[Console]::Out.Close(); Start-Sleep -Seconds 60";
    #[cfg(not(windows))]
    let script = "exec 1>&-; exec sleep 60";
    let started = std::time::Instant::now();
    assert_eq!(
        probe_version_with_timeout(version_probe_command(script), Duration::from_millis(200)),
        None
    );
    assert!(started.elapsed() < VERSION_PROBE_TIMEOUT);
}

// `hook_config` itself needs a real `AppHandle` (no mock-app pattern exists in this codebase),
// so the process-spawning and timeout parts of it are verified by reading, not by a test here.
// The cache it consults, however, is reachable on its own. All its properties are asserted in one
// test, not several: `hook_config_cache()` is a single process-wide static, and cargo runs tests
// in parallel by default, so a separate `invalidate_hook_config_cache` test clearing the whole map
// could race a concurrent test's insert-then-read on a different key. One test means no
// interleaving is possible.
#[test]
fn the_hook_config_cache_is_keyed_by_command_and_data_dir_and_persists_until_an_install_invalidates_it(
) {
    let profile_a: HookConfigKey = (
        "/profile-a/ai-memory".into(),
        Some("/profile-a/ai-memory-data".into()),
        65001,
    );
    // Same port as `profile_a`, different command and data directory: a cache keyed by port
    // alone would collide with the entry below and hand profile B's terminals profile A's hooks.
    let profile_b_same_port: HookConfigKey = (
        "/profile-b/ai-memory".into(),
        Some("/profile-b/ai-memory-data".into()),
        65001,
    );

    assert!(hook_config_cache()
        .lock()
        .unwrap()
        .get(&profile_a)
        .is_none());

    hook_config_cache()
        .lock()
        .unwrap()
        .insert(profile_a.clone(), serde_json::json!({ "Stop": [] }));
    hook_config_cache().lock().unwrap().insert(
        profile_b_same_port.clone(),
        serde_json::json!({ "Stop": ["b"] }),
    );

    // A fresh call to the accessor still sees both inserts: it is the same static map, and the
    // two profiles do not collide despite sharing a port.
    assert_eq!(
        hook_config_cache().lock().unwrap().get(&profile_a).cloned(),
        Some(serde_json::json!({ "Stop": [] })),
    );
    assert_eq!(
        hook_config_cache()
            .lock()
            .unwrap()
            .get(&profile_b_same_port)
            .cloned(),
        Some(serde_json::json!({ "Stop": ["b"] })),
    );

    // A real install calls this once the new binary is confirmed in place. Neither entry must
    // survive it: each was generated from whichever binary `pick_command` resolved to before the
    // install, which may no longer be the one it resolves to now.
    invalidate_hook_config_cache();
    assert!(
        hook_config_cache()
            .lock()
            .unwrap()
            .get(&profile_a)
            .is_none(),
        "the entry must not survive an install",
    );
    assert!(
        hook_config_cache()
            .lock()
            .unwrap()
            .get(&profile_b_same_port)
            .is_none(),
        "the entry must not survive an install",
    );
    assert!(
        hook_config_cache().lock().unwrap().is_empty(),
        "the whole map is cleared, not just these two entries",
    );
}

#[test]
fn claude_gets_the_http_endpoint_not_a_nonexistent_mcp_subcommand() {
    let spec = mcp_server_spec(49374, &McpTransport::Http);
    assert_eq!(spec["type"], "http");
    assert_eq!(spec["url"], "http://127.0.0.1:49374/mcp");
    assert!(
        spec.get("args").is_none(),
        "ai-memory has no `mcp` subcommand to pass args to: {spec}"
    );
    assert!(spec.get("command").is_none(), "{spec}");
}

#[test]
fn opencode_gets_a_remote_url_entry_not_a_command_array() {
    let entry = opencode_mcp_entry(49374, &McpTransport::Http);
    assert_eq!(entry["type"], "remote");
    assert_eq!(entry["url"], "http://127.0.0.1:49374/mcp");
    assert_eq!(entry["enabled"], true);
    assert!(entry.get("command").is_none(), "{entry}");
}

#[test]
fn codex_gets_a_bare_url_under_its_own_unquoted_table_header() {
    let block = codex_mcp_block(49374, &McpTransport::Http);
    assert!(block.contains("[mcp_servers.ai-memory]"), "{block}");
    assert!(
        block.contains("url = \"http://127.0.0.1:49374/mcp\""),
        "{block}"
    );
    assert!(!block.contains("command"), "{block}");
    assert!(!block.contains("args"), "{block}");
}

fn bridge(data_dir: Option<&str>) -> McpTransport {
    McpTransport::Bridge {
        command: "/opt/bin/ai-memory".into(),
        data_dir: data_dir.map(str::to_string),
    }
}

#[test]
fn the_major_version_comes_from_the_version_line() {
    assert_eq!(parse_major("ai-memory 3.1.1"), Some(3));
    assert_eq!(parse_major("ai-memory 2.4.0\n"), Some(2));
    assert_eq!(parse_major("ai-memory v10.0.0-rc1"), Some(10));
    assert_eq!(parse_major("ai-memory"), None);
    assert_eq!(parse_major(""), None);
}

#[test]
fn releases_from_3_use_the_bridge_and_older_or_unknown_ones_the_url() {
    let cmd = || "ai-memory".to_string();
    assert_eq!(transport_for(Some(2), cmd(), None), McpTransport::Http);
    assert_eq!(transport_for(None, cmd(), None), McpTransport::Http);
    assert_eq!(
        transport_for(Some(3), cmd(), Some("/data".into())),
        McpTransport::Bridge {
            command: cmd(),
            data_dir: Some("/data".into())
        }
    );
}

// The 3.x bridge reads the bearer token required by the HTTP endpoint.
#[test]
fn claude_gets_the_stdio_bridge_on_3x() {
    let spec = mcp_server_spec(49374, &bridge(None));
    assert_eq!(spec["type"], "stdio");
    assert_eq!(spec["command"], "/opt/bin/ai-memory");
    assert_eq!(
        spec["args"],
        serde_json::json!(["mcp-bridge", "--server-url", "http://127.0.0.1:49374/mcp"])
    );
    assert!(spec.get("url").is_none(), "{spec}");
}

#[test]
fn a_managed_copy_points_the_bridge_at_its_own_store() {
    let spec = mcp_server_spec(49374, &bridge(Some("/profile/ai-memory-data")));
    assert_eq!(
        spec["args"],
        serde_json::json!([
            "--data-dir",
            "/profile/ai-memory-data",
            "mcp-bridge",
            "--server-url",
            "http://127.0.0.1:49374/mcp"
        ])
    );
}

#[test]
fn opencode_gets_a_local_bridge_command_on_3x() {
    let entry = opencode_mcp_entry(49374, &bridge(None));
    assert_eq!(entry["type"], "local");
    assert_eq!(entry["enabled"], true);
    assert_eq!(
        entry["command"],
        serde_json::json!([
            "/opt/bin/ai-memory",
            "mcp-bridge",
            "--no-session-id",
            "--server-url",
            "http://127.0.0.1:49374/mcp"
        ])
    );
    assert!(entry.get("url").is_none(), "{entry}");
}

#[test]
fn codex_gets_the_bridge_as_command_and_args_on_3x() {
    let block = codex_mcp_block(49374, &bridge(None));
    let parsed: toml_edit::DocumentMut = block.parse().expect("valid TOML");
    let server = &parsed["mcp_servers"]["ai-memory"];
    assert_eq!(server["command"].as_str(), Some("/opt/bin/ai-memory"));
    let args: Vec<&str> = server["args"]
        .as_array()
        .expect("args array")
        .iter()
        .filter_map(|arg| arg.as_str())
        .collect();
    assert_eq!(
        args,
        [
            "mcp-bridge",
            "--no-session-id",
            "--server-url",
            "http://127.0.0.1:49374/mcp"
        ]
    );
    assert!(!block.contains("url = "), "{block}");
}

#[test]
fn codex_escapes_a_windows_bridge_path() {
    let transport = McpTransport::Bridge {
        command: r"C:\Users\me\ai-memory.exe".into(),
        data_dir: None,
    };
    let parsed: toml_edit::DocumentMut = codex_mcp_block(49374, &transport)
        .parse()
        .expect("valid TOML");
    assert_eq!(
        parsed["mcp_servers"]["ai-memory"]["command"].as_str(),
        Some(r"C:\Users\me\ai-memory.exe")
    );
}

#[test]
fn every_platform_alethe_supports_gets_the_matching_asset() {
    for (os, arch, expected) in [
        ("windows", "x86_64", "ai-memory-windows-x86_64.zip"),
        ("linux", "x86_64", "ai-memory-linux-x86_64.tar.gz"),
        ("linux", "aarch64", "ai-memory-linux-aarch64.tar.gz"),
    ] {
        let asset = release_asset(os, arch).unwrap_or_else(|| panic!("{os}/{arch}"));
        assert_eq!(asset.file, expected);
        assert!(asset.url.ends_with(expected), "{}", asset.url);
        assert_eq!(asset.sha256_url, format!("{}.sha256", asset.url));
        assert!(asset.url.starts_with("https://"), "{}", asset.url);
    }
}

#[test]
fn a_machine_upstream_does_not_build_for_gets_no_asset() {
    // Windows on ARM: the release has no such build. Returning None is what lets the UI say so
    // instead of offering a button that downloads a 404.
    assert!(release_asset("windows", "aarch64").is_none());
    assert!(release_asset("freebsd", "x86_64").is_none());
}

#[test]
fn an_explicit_command_always_wins() {
    // The caller named a binary; nothing may second-guess that.
    assert_eq!(
        pick_command(
            Some("/profile/ai-memory".into()),
            Some("/usr/bin/ai-memory".into()),
            Some("/opt/homebrew/bin/ai-memory".into()),
        ),
        "/usr/bin/ai-memory"
    );
    assert_eq!(
        pick_command(None, Some("/usr/bin/ai-memory".into()), None),
        "/usr/bin/ai-memory"
    );
}

#[test]
fn the_copy_alethe_installed_travels_as_a_full_path() {
    // It lives in the profile folder, which is not on PATH: handing the agent the bare name
    // would give it a command it cannot resolve, and memory would silently never work.
    assert_eq!(
        pick_command(
            Some("/profile/ai-memory".into()),
            None,
            Some("/opt/homebrew/bin/ai-memory".into()),
        ),
        "/profile/ai-memory"
    );
}

#[test]
fn a_copy_the_person_installed_travels_as_a_full_path() {
    // Run the resolved path even when the app PATH cannot find it.
    assert_eq!(
        pick_command(None, None, Some("/opt/homebrew/bin/ai-memory".into())),
        "/opt/homebrew/bin/ai-memory"
    );
}

#[test]
fn with_nothing_installed_the_bare_name_is_tried() {
    // PATH may still hold one the resolver does not search.
    assert_eq!(pick_command(None, None, None), DEFAULT_COMMAND);
}

#[test]
fn the_hash_file_is_read_from_its_first_field() {
    // The published file is "<hash>  <filename>".
    let body = "4b3b8757c16a6ae97a3a43f46baef012a400121017272fb4e799503d8c130a50  ai-memory-windows-x86_64.zip\n";
    assert_eq!(
        parse_sha256_file(body).as_deref(),
        Some("4b3b8757c16a6ae97a3a43f46baef012a400121017272fb4e799503d8c130a50")
    );
    assert!(parse_sha256_file("").is_none());
    assert!(parse_sha256_file("not-a-hash  file.zip").is_none());
}

#[test]
fn the_counts_come_from_the_binarys_own_status() {
    // Real `ai-memory status` output, trimmed. Alethe reports what the service says about
    // itself rather than keeping a tally of its own that can drift.
    let out = "ai-memory 2.4.0 (server)\n  \
                   pages:        3 (all versions: 4)\n  \
                   sessions:     2\n  \
                   observations: 17\n";
    let counts = parse_counts(out);
    assert_eq!(
        (counts.pages, counts.sessions, counts.observations),
        (3, 2, 17)
    );
}

#[test]
fn a_store_with_nothing_in_it_reads_as_zero_not_as_an_error() {
    // A freshly reset store prints no count lines. Zero is the truth there; failing would make
    // the panel show an error for a healthy, empty service.
    let counts = parse_counts("ai-memory 2.4.0 (server)\n");
    assert_eq!(
        (counts.pages, counts.sessions, counts.observations),
        (0, 0, 0)
    );
}

#[test]
fn the_managed_child_remembers_its_profile_store_until_stopped() {
    #[cfg(windows)]
    let script = "Start-Sleep -Seconds 60";
    #[cfg(not(windows))]
    let script = "exec sleep 60";

    let child = version_probe_command(script)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .expect("sleep process");
    let process = AiMemoryProcess::default();
    let profile = Path::new("/profile-a");
    let data_dir = managed_data_dir_in(profile);
    *process.child.lock().unwrap() = Some(ManagedAiMemory {
        child,
        data_dir: Some(data_dir),
    });

    assert!(managed_running(&process));
    assert!(serves_profile(&process, profile));
    assert!(!serves_profile(&process, Path::new("/profile-b")));

    stop_managed(&process);
    assert!(!managed_running(&process));
    assert!(process.child.lock().unwrap().is_none());
}
