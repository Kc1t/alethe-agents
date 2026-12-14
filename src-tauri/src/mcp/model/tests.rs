use super::*;

fn stdio_server(name: &str) -> McpServer {
    McpServer {
        name: name.to_string(),
        transport: McpTransport::Stdio {
            command: "node".to_string(),
            args: vec!["server.js".to_string()],
            cwd: None,
        },
        env: EnvMap::new(),
        enabled: true,
        timeouts: McpTimeouts::default(),
        bearer_token_env_var: None,
    }
}

#[test]
fn agent_parse_accepts_the_antigravity_binary_name() {
    assert_eq!(McpAgent::parse("agy"), Some(McpAgent::Antigravity));
    assert_eq!(McpAgent::parse("Antigravity"), Some(McpAgent::Antigravity));
    assert_eq!(McpAgent::parse("shell"), None);
}

#[test]
fn mask_secret_hides_short_values_entirely() {
    assert_eq!(mask_secret(""), "");
    assert_eq!(mask_secret("abc"), "•••");
    assert_eq!(mask_secret("short-11ch"), "••••••••");
}

#[test]
fn mask_secret_keeps_only_the_tail_of_long_values() {
    let masked = mask_secret("sk-proj-abcdefghijklmnop");
    assert!(masked.ends_with("mnop"));
    assert!(!masked.contains("abcdefghijkl"));
}

#[test]
fn an_entry_can_be_literal_and_passthrough_at_once() {
    let entry = EnvEntry {
        literal: Some("1".to_string()),
        passthrough_from: Some("QUADRANT".to_string()),
    };
    let view = entry.view();
    assert!(view.literal.is_some());
    assert_eq!(view.passthrough_from.as_deref(), Some("QUADRANT"));
}

#[test]
fn passthrough_env_is_unsupported_on_claude_but_fine_on_codex() {
    let mut server = stdio_server("probe");
    server
        .env
        .insert("TOKEN".to_string(), EnvEntry::passthrough("TOKEN"));

    let blocked = unsupported_fields(McpAgent::Claude, &server);
    assert_eq!(blocked.len(), 1);
    assert_eq!(blocked[0].field, "env.TOKEN");

    assert!(unsupported_fields(McpAgent::Codex, &server).is_empty());
}

#[test]
fn timeouts_only_survive_on_codex() {
    let mut server = stdio_server("probe");
    server.timeouts = McpTimeouts {
        startup_secs: Some(30),
        tool_secs: None,
    };
    assert!(unsupported_fields(McpAgent::Codex, &server).is_empty());
    assert_eq!(unsupported_fields(McpAgent::Opencode, &server).len(), 1);
}

#[test]
fn sse_servers_cannot_be_written_to_codex() {
    let mut server = stdio_server("legacy");
    server.transport = McpTransport::Sse {
        url: "https://mcp.example.com/sse".to_string(),
        headers: EnvMap::new(),
    };
    let blocked = unsupported_fields(McpAgent::Codex, &server);
    assert_eq!(blocked.len(), 1);
    assert_eq!(blocked[0].field, "transport.sse");
    assert!(unsupported_fields(McpAgent::Claude, &server).is_empty());
}

#[test]
fn alethe_written_servers_are_marked_managed() {
    assert!(is_alethe_managed("alethe"));
    assert!(is_alethe_managed("Graphify"));
    assert!(is_alethe_managed("ai-memory"));
    assert!(!is_alethe_managed("figma"));
    let record = McpServerRecord {
        server: stdio_server("graphify"),
        agent: McpAgent::Codex,
        scope: McpScope::Project,
        source_kind: McpSourceKind::Project,
        source_path: "x".to_string(),
        managed_by_import: None,
    };
    assert!(record.view().managed_by_alethe);
}

#[test]
fn literal_env_never_leaks_through_the_view() {
    let mut server = stdio_server("probe");
    server.env.insert(
        "DISCORD_TOKEN".to_string(),
        EnvEntry::literal("super-secret-token-value"),
    );
    let serialized = serde_json::to_string(&server.view()).expect("serializes");
    assert!(!serialized.contains("super-secret-token"));
}
