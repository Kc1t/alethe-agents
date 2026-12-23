use super::{
    build_hooks, claude_hooks_settings, hook_log_line, strip_legacy_codex_hooks, toml_string,
    PERMISSION_HOOK_TIMEOUT_SECS,
};

const ENDPOINT: &str = "http://127.0.0.1:9123";

const ROUTES: [(&str, super::HookRoute); 5] = [
    ("/mcp", super::HookRoute::Mcp),
    ("/spawn", super::HookRoute::Spawn),
    ("/codex", super::HookRoute::Codex),
    ("/opencode-status", super::HookRoute::OpenCodeStatus),
    ("/hook", super::HookRoute::Hook),
];

#[test]
fn exact_post_routes_keep_their_handlers_including_mcp() {
    for (url, route) in ROUTES {
        assert_eq!(super::hook_route(&tiny_http::Method::Post, url), Ok(route));
    }
}

#[test]
fn every_hook_server_route_rejects_non_post_methods() {
    for method in [
        tiny_http::Method::Get,
        tiny_http::Method::Head,
        tiny_http::Method::Put,
        tiny_http::Method::Delete,
        tiny_http::Method::Patch,
        tiny_http::Method::Options,
        tiny_http::Method::Connect,
        tiny_http::Method::Trace,
        "CUSTOM".parse().unwrap(),
    ] {
        for (url, _) in ROUTES {
            assert_eq!(super::hook_route(&method, url), Err(405), "{method} {url}");
        }
    }
}

#[test]
fn prefix_lookalikes_and_unknown_routes_are_not_hook_routes() {
    for (url, _) in ROUTES {
        for suffix in ["-lookalike", "/child", "/", "?query=1"] {
            let lookalike = format!("{url}{suffix}");
            assert_eq!(
                super::hook_route(&tiny_http::Method::Post, &lookalike),
                Err(404),
                "{lookalike}"
            );
        }
    }
    for url in ["/", "/unknown", "/HOOK", "/%68ook"] {
        assert_eq!(
            super::hook_route(&tiny_http::Method::Post, url),
            Err(404),
            "{url}"
        );
    }
}

fn http_status(method: &str, url: &str, token: Option<&str>) -> u16 {
    use std::io::{Read, Write};
    use std::net::TcpStream;
    use std::time::Duration;

    let server = tiny_http::Server::http("127.0.0.1:0").unwrap();
    let mut client = TcpStream::connect(server.server_addr().to_ip().unwrap()).unwrap();
    client
        .set_read_timeout(Some(Duration::from_secs(5)))
        .unwrap();
    let token_header = token
        .map(|token| format!("x-alethe-token: {token}\r\n"))
        .unwrap_or_default();
    write!(client, "{method} {url} HTTP/1.1\r\nHost: localhost\r\n{token_header}Connection: close\r\nContent-Length: 0\r\n\r\n").unwrap();
    let request = server
        .recv_timeout(Duration::from_secs(5))
        .unwrap()
        .expect("HTTP request");
    if let Some((request, _route)) = super::accept_hook_request(request) {
        request.respond(tiny_http::Response::empty(200)).unwrap();
    }
    let mut response = String::new();
    client.read_to_string(&mut response).unwrap();
    response
        .split_whitespace()
        .nth(1)
        .expect("HTTP status")
        .parse()
        .unwrap()
}

#[test]
fn real_http_requests_enforce_routes_methods_and_authentication() {
    let token = super::init_token();
    for (url, _) in ROUTES {
        assert_eq!(http_status("POST", url, Some(token)), 200, "{url}");
        assert_eq!(http_status("GET", url, Some(token)), 405, "{url}");
        assert_eq!(
            http_status("POST", &format!("{url}-lookalike"), Some(token)),
            404,
            "{url}"
        );
    }
    assert_eq!(http_status("POST", "/hook", None), 401);
    assert_eq!(http_status("POST", "/mcp", Some("wrong-token")), 401);
}

#[test]
fn session_start_runs_curl_directly_because_claude_skips_http_there() {
    let settings = claude_hooks_settings(ENDPOINT, "tok_en-1", "pty-1", false, false);
    let handler = &settings["hooks"]["SessionStart"][0]["hooks"][0];
    let args: Vec<&str> = handler["args"]
        .as_array()
        .expect("exec form needs an argument list")
        .iter()
        .filter_map(|arg| arg.as_str())
        .collect();

    assert_eq!(handler["type"], "command");
    assert!(args.contains(&"X-Alethe-Token:tok_en-1"));
    assert!(args.contains(&"X-Alethe-Planner:pty-1"));
    assert!(args.contains(&"@-"));
    assert_eq!(args.last(), Some(&"http://127.0.0.1:9123/hook"));
}

#[test]
fn every_other_event_keeps_the_http_handler() {
    let settings = claude_hooks_settings(ENDPOINT, "token", "pty-1", true, false);
    let hooks = settings["hooks"].as_object().expect("hooks object");

    assert_eq!(settings["teammateMode"], "in-process");
    assert_eq!(
        settings["permissions"],
        serde_json::json!({ "allow": ["mcp__alethe__alethe_report"] })
    );
    for (event, handlers) in hooks {
        if event == "SessionStart" {
            continue;
        }
        assert_eq!(handlers[0]["hooks"][0]["type"], "http", "{event}");
    }
    assert!(hooks.contains_key("UserPromptSubmit"));
    assert!(hooks.contains_key("SubagentStart"));
}

#[test]
fn a_planner_id_unsafe_for_a_header_drops_only_session_start() {
    let settings = claude_hooks_settings(ENDPOINT, "token", "pty 1\r\nX-Evil: 1", false, false);
    let hooks = settings["hooks"].as_object().expect("hooks object");

    assert!(!hooks.contains_key("SessionStart"));
    assert!(hooks.contains_key("UserPromptSubmit"));
}

fn events(hooks: &serde_json::Map<String, serde_json::Value>) -> Vec<String> {
    let mut names: Vec<String> = hooks.keys().cloned().collect();
    names.sort();
    names
}

fn entry<'a>(
    hooks: &'a serde_json::Map<String, serde_json::Value>,
    event: &str,
) -> &'a serde_json::Value {
    &hooks[event][0]["hooks"][0]
}

#[test]
fn session_variant_without_voice_only_tracks_the_session() {
    let hooks = build_hooks("http://127.0.0.1:9123", "tok", "pty-1", false, false);
    assert_eq!(events(&hooks), vec!["SessionStart", "UserPromptSubmit"]);
}

#[test]
fn voice_adds_tool_stop_and_permission_events_to_the_session_variant() {
    let hooks = build_hooks("http://127.0.0.1:9123", "tok", "pty-1", false, true);
    assert_eq!(
        events(&hooks),
        vec![
            "PermissionRequest",
            "PostToolUse",
            "PreToolUse",
            "SessionStart",
            "Stop",
            "UserPromptSubmit"
        ]
    );
    assert_eq!(
        entry(&hooks, "PermissionRequest")["timeout"],
        PERMISSION_HOOK_TIMEOUT_SECS
    );
    assert_eq!(entry(&hooks, "PreToolUse")["timeout"], 5);
    assert_eq!(
        entry(&hooks, "PreToolUse")["headers"]["X-Alethe-Voice-Only"],
        "1"
    );
    assert!(entry(&hooks, "SessionStart")["headers"]
        .get("X-Alethe-Voice-Only")
        .is_none());
}

#[test]
fn voice_on_the_full_variant_registers_no_event_twice() {
    let hooks = build_hooks("http://127.0.0.1:9123", "tok", "pty-1", true, true);
    for event in ["PreToolUse", "PostToolUse", "Stop"] {
        assert_eq!(
            hooks[event].as_array().unwrap().len(),
            1,
            "{event} registered twice"
        );
        assert!(
            entry(&hooks, event)["headers"]
                .get("X-Alethe-Voice-Only")
                .is_none(),
            "{event} belongs to the orchestrator variant, so it is not voice-only"
        );
    }
    assert_eq!(
        entry(&hooks, "PermissionRequest")["headers"]["X-Alethe-Voice-Only"],
        "1"
    );
    assert!(hooks.contains_key("SubagentStart"));
}

#[test]
fn every_http_hook_carries_the_token_and_the_planner() {
    let hooks = build_hooks("http://127.0.0.1:9123", "tok", "pty-1", true, true);
    // SessionStart runs curl, which carries both in its arguments (tested above).
    for (event, _) in hooks.iter().filter(|(event, _)| *event != "SessionStart") {
        let headers = &entry(&hooks, event)["headers"];
        assert_eq!(headers["X-Alethe-Token"], "tok", "{event}");
        assert_eq!(headers["X-Alethe-Planner"], "pty-1", "{event}");
        assert_eq!(entry(&hooks, event)["url"], "http://127.0.0.1:9123/hook");
    }
}

#[test]
fn every_hook_event_redacts_payload_content() {
    for event in [
        "SessionStart",
        "UserPromptSubmit",
        "SubagentStart",
        "SubagentStop",
        "PreToolUse",
        "PostToolUse",
        "PermissionRequest",
        "Stop",
        "custom-event",
    ] {
        let body = serde_json::json!({
            "hook_event_name": event,
            "prompt": "secret-prompt",
            "tool_input": { "command": "secret-command" },
            "tool_response": "secret-file-contents",
            "transcript_path": "secret-path",
        })
        .to_string();
        let line = hook_log_line(&body);
        assert!(!line.contains("secret-"), "{event} leaked payload content");
    }
}

#[test]
fn hook_logs_redact_untrusted_event_and_tool_names() {
    let body = serde_json::json!({
        "hook_event_name": "secret-event\nforged-log",
        "tool_name": "secret-tool",
        "agent_id": "secret-agent",
        "agent_type": "secret-type",
    })
    .to_string();
    let line = hook_log_line(&body);
    assert!(!line.contains("secret-"));
    assert!(!line.contains('\n'));
}

#[test]
fn toml_string_escapes_windows_paths() {
    let path = r#"C:\Users\kauam\AppData\Local\Temp\alethe-\"bridge\".ps1"#;
    let document = format!("path = {}", toml_string(path))
        .parse::<toml_edit::DocumentMut>()
        .expect("generated path should be valid TOML");

    assert_eq!(document["path"].as_str(), Some(path));
}

fn bridge_scratch() -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-bridge-test-{}", nanoid::nanoid!(8)));
    std::fs::create_dir_all(&dir).expect("scratch dir");
    dir
}

#[test]
fn codex_mcp_bridge_script_speaks_utf8_both_ways() {
    let script = super::CODEX_MCP_BRIDGE_SCRIPT;

    assert!(
        script.is_ascii(),
        "Windows PowerShell reads a BOM-less script as ANSI"
    );
    assert!(script.contains("New-Object System.Text.UTF8Encoding $false"));
    assert!(script.contains("[Console]::InputEncoding = $utf8"));
    assert!(script.contains("[Console]::OutputEncoding = $utf8"));
    assert!(script.contains("[Console]::OpenStandardInput(), $utf8"));
    assert!(script.contains("[Console]::OpenStandardOutput(), $utf8"));
    assert!(script.contains("$utf8.GetBytes($line)"));
    assert!(script.contains("'application/json; charset=utf-8'"));
    assert!(script.contains("$resp.GetResponseStream(), $utf8"));
    assert!(!script.contains("Invoke-WebRequest") && !script.contains("Invoke-RestMethod"));
}

#[test]
fn codex_mcp_bridge_script_answers_failures_with_a_json_rpc_error() {
    let script = super::CODEX_MCP_BRIDGE_SCRIPT;

    assert!(script.contains("Send-RpcError $id -32000 $reason"));
    assert!(script.contains("if ($null -eq $id) { return }"));
    assert!(script.contains("if ($status -eq 401)"));
    assert!(script.contains("Another Alethe instance"));
    assert!(script.contains("[Console]::Error.WriteLine('[alethe-mcp] ' + $reason)"));
}

#[test]
fn codex_mcp_bridge_keeps_secrets_out_of_the_shared_script() {
    let dir = bridge_scratch();
    let path = super::write_codex_mcp_bridge(&dir, "0a1b2c3d", 8123, "tok'en")
        .expect("bridge should be written");
    let script = std::fs::read_to_string(&path).expect("bridge script should be readable");
    let endpoint: serde_json::Value = serde_json::from_str(
        &std::fs::read_to_string(dir.join("alethe-codex-mcp-0a1b2c3d.json")).unwrap(),
    )
    .unwrap();
    let default_tag = std::fs::read_to_string(dir.join("alethe-codex-mcp-default.txt")).unwrap();
    let _ = std::fs::remove_dir_all(&dir);

    assert_eq!(path.file_name().unwrap(), "alethe-codex-mcp-bridge.ps1");
    assert_eq!(script, super::CODEX_MCP_BRIDGE_SCRIPT);
    assert!(!script.contains("tok'en") && !script.contains("8123"));
    assert_eq!(endpoint["port"], 8123);
    assert_eq!(endpoint["token"], "tok'en");
    assert_eq!(default_tag, "0a1b2c3d");
}

#[test]
fn codex_mcp_server_block_is_the_same_for_every_instance_and_forwards_the_planner() {
    let dir = bridge_scratch();
    let dev = super::write_codex_mcp_bridge(&dir, "11111111", 9123, "a").unwrap();
    let installed = super::write_codex_mcp_bridge(&dir, "22222222", 9124, "b").unwrap();
    let block = super::codex_mcp_server_block(&installed);
    let _ = std::fs::remove_dir_all(&dir);

    assert_eq!(super::codex_mcp_server_block(&dev), block);
    let document = block
        .parse::<toml_edit::DocumentMut>()
        .expect("server block should be valid TOML");
    let env_vars: Vec<&str> = document["mcp_servers"]["alethe"]["env_vars"]
        .as_array()
        .expect("env_vars list")
        .iter()
        .filter_map(|value| value.as_str())
        .collect();
    assert_eq!(env_vars, vec!["ALETHE_PLANNER", "ALETHE_INSTANCE"]);
}

fn legacy_hooks(script: &str) -> String {
    ["SubagentStart", "SubagentStop"]
        .iter()
        .map(|event| {
            format!(
                "[[hooks.{event}]]\nmatcher = \".*\"\n\n[[hooks.{event}.hooks]]\ntype = \"command\"\ncommand = \"true\"\ncommandWindows = 'powershell.exe -File \"C:\\Temp\\alethe-codex-hook-forward-{script}.ps1\"'\ntimeout = 5\n\n"
            )
        })
        .collect()
}

#[test]
fn legacy_alethe_hook_blocks_are_removed_and_everything_else_stays() {
    let body = format!(
        "# vault config\n[mcp_servers.obsidian]\ncommand = \"npx\"\n\n{}\n\n{}# my own hook\n[[hooks.Stop]]\nmatcher = \".*\"\n\n[[hooks.Stop.hooks]]\ntype = \"command\"\ncommand = \"notify\"\n",
        legacy_hooks("9123-abc"),
        legacy_hooks("d03793a5"),
    );

    let stripped = strip_legacy_codex_hooks(&body);

    assert!(!stripped.contains("alethe-codex-hook-forward-"));
    assert!(!stripped.contains("SubagentStart"));
    assert!(stripped.starts_with("# vault config\n[mcp_servers.obsidian]\ncommand = \"npx\"\n"));
    assert!(stripped.contains("# my own hook\n[[hooks.Stop]]"));
    assert!(stripped.contains("command = \"notify\""));
    assert!(!stripped.contains("\n\n\n"));
    stripped
        .parse::<toml_edit::DocumentMut>()
        .expect("still valid TOML");
}

#[test]
fn a_hook_group_that_also_runs_the_users_command_is_kept() {
    let body = "[[hooks.SubagentStart]]\nmatcher = \".*\"\n\n[[hooks.SubagentStart.hooks]]\ntype = \"command\"\ncommand = \"true\"\ncommandWindows = 'alethe-codex-hook-forward-1.ps1'\n\n[[hooks.SubagentStart.hooks]]\ntype = \"command\"\ncommand = \"log-subagent\"\n";

    assert_eq!(strip_legacy_codex_hooks(body), body.trim_end_matches('\n'));
}
