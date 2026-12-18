use super::*;
use crate::mcp::model::{EnvMap, McpTimeouts, McpTransport};

pub(super) const CODEX_FIXTURE: &str = r#"
model = "gpt-5.6-sol"

[projects."D:\\repo\\one"]
trust_level = "trusted"

[mcp_servers.discord]
command = "npx"
args = ["-y", "@quadslab.io/discord-mcp"]

[mcp_servers.discord.env]
DISCORD_GUILD_ID = "123"
DISCORD_TOKEN = "a-live-secret-token-value"

[mcp_servers.figma]
url = "https://mcp.figma.com/mcp"

[mcp_servers.swarm]
command = "node"
args = ["C:\\path\\server.js"]
env = { NODE_ENV = "production", QUADRANT = "1" }
env_vars = ["QUADRANT", "SESSION"]
startup_timeout_sec = 30
tool_timeout_sec = 120.0

[[hooks.PreToolUse]]
name = "gate"
"#;

pub(super) fn by_name<'a>(servers: &'a [McpServer], name: &str) -> &'a McpServer {
    servers
        .iter()
        .find(|s| s.name == name)
        .expect("server present")
}

pub(super) fn user_src() -> McpSource {
    McpSource::file(PathBuf::from("x/config"), McpSourceKind::User)
}

#[test]
fn codex_reads_every_table_shape() {
    let servers = parse_codex(CODEX_FIXTURE).expect("parses");
    assert_eq!(servers.len(), 3);

    let discord = by_name(&servers, "discord");
    assert!(matches!(&discord.transport, McpTransport::Stdio { command, .. } if command == "npx"));
    assert_eq!(
        discord
            .env
            .get("DISCORD_TOKEN")
            .and_then(|e| e.literal.as_deref()),
        Some("a-live-secret-token-value")
    );

    let figma = by_name(&servers, "figma");
    assert!(matches!(&figma.transport, McpTransport::Http { url, .. } if url.contains("figma")));
}

#[test]
fn codex_keeps_a_key_that_is_both_literal_and_passthrough() {
    let servers = parse_codex(CODEX_FIXTURE).expect("parses");
    let swarm = by_name(&servers, "swarm");

    let quadrant = swarm.env.get("QUADRANT").expect("present");
    assert_eq!(quadrant.literal.as_deref(), Some("1"));
    assert_eq!(quadrant.passthrough_from.as_deref(), Some("QUADRANT"));

    let session = swarm.env.get("SESSION").expect("present");
    assert_eq!(session.literal, None);
    assert_eq!(session.passthrough_from.as_deref(), Some("SESSION"));
}

#[test]
fn codex_reads_both_integer_and_float_timeouts() {
    let servers = parse_codex(CODEX_FIXTURE).expect("parses");
    let swarm = by_name(&servers, "swarm");
    assert_eq!(swarm.timeouts.startup_secs, Some(30));
    assert_eq!(swarm.timeouts.tool_secs, Some(120));
}

#[test]
fn codex_without_mcp_servers_is_empty_not_an_error() {
    assert!(parse_codex("model = \"x\"\n").expect("parses").is_empty());
    assert!(parse_codex("").expect("parses").is_empty());
}

#[test]
fn codex_parse_error_carries_no_file_content() {
    let error = parse_codex("[mcp_servers.broken\ntoken = \"secret-value\"").unwrap_err();
    assert!(error.starts_with("unparsable:toml"));
    assert!(!error.contains("secret-value"));
}

#[test]
fn claude_reads_stdio_and_http_entries() {
    let raw = r#"{
          "numStartups": 12,
          "mcpServers": {
            "higgsfield": { "type": "http", "url": "https://mcp.higgsfield.ai/mcp" },
            "swarm": { "type": "stdio", "command": "node", "args": ["a.js"], "env": { "K": "V" } }
          }
        }"#;
    let servers = ClaudeAdapter.parse(raw, &user_src()).expect("parses");
    assert_eq!(servers.len(), 2);
    let swarm = by_name(&servers, "swarm");
    assert_eq!(
        swarm.env.get("K").and_then(|e| e.literal.as_deref()),
        Some("V")
    );
    assert!(swarm.enabled);
    let higgs = by_name(&servers, "higgsfield");
    assert!(matches!(higgs.transport, McpTransport::Http { .. }));
}

#[test]
fn claude_does_not_treat_env_interpolation_as_passthrough() {
    let raw = r#"{"mcpServers":{"a":{"command":"node","env":{"K":"{env:K}"}}}}"#;
    let servers = ClaudeAdapter.parse(raw, &user_src()).expect("parses");
    let entry = servers[0].env.get("K").expect("present");
    assert_eq!(entry.literal.as_deref(), Some("{env:K}"));
    assert_eq!(entry.passthrough_from, None);
}

#[test]
fn claude_honours_an_explicit_disabled_flag() {
    let raw = r#"{"mcpServers":{"a":{"command":"node","disabled":true}}}"#;
    assert!(!ClaudeAdapter.parse(raw, &user_src()).expect("parses")[0].enabled);
}

#[test]
fn opencode_splits_the_command_array_and_reads_passthrough() {
    let raw = r#"{
          "$schema": "https://opencode.ai/config.json",
          "mcp": {
            "swarm": {
              "type": "local",
              "command": ["node", "C:/x/server.js"],
              "enabled": false,
              "environment": { "QUADRANT": "{env:QUADRANT}", "MODE": "prod" }
            }
          }
        }"#;
    let servers = OpenCodeAdapter.parse(raw, &user_src()).expect("parses");
    let swarm = &servers[0];
    match &swarm.transport {
        McpTransport::Stdio { command, args, .. } => {
            assert_eq!(command, "node");
            assert_eq!(args, &vec!["C:/x/server.js".to_string()]);
        }
        other => panic!("expected stdio, got {other:?}"),
    }
    assert!(!swarm.enabled);
    assert_eq!(
        swarm
            .env
            .get("QUADRANT")
            .and_then(|e| e.passthrough_from.as_deref()),
        Some("QUADRANT")
    );
    assert_eq!(
        swarm.env.get("MODE").and_then(|e| e.literal.as_deref()),
        Some("prod")
    );
}

#[test]
fn opencode_config_without_mcp_is_empty() {
    assert!(OpenCodeAdapter
        .parse(r#"{"model":"a/b"}"#, &user_src())
        .expect("parses")
        .is_empty());
}

#[test]
fn cursor_reads_the_claude_shape_and_keeps_a_project_file() {
    let raw = r#"{"mcpServers":{"figma":{"url":"https://mcp.figma.com/sse"}}}"#;
    assert_eq!(
        CursorAdapter.parse(raw, &user_src()).expect("parses").len(),
        1
    );

    let repo = PathBuf::from("D:/repo");
    let sources = CursorAdapter.config_sources(McpScope::Project, Some(&repo));
    assert_eq!(sources.len(), 1);
    assert!(sources[0].path.ends_with(PathBuf::from(".cursor/mcp.json")));
}

#[test]
fn antigravity_shares_the_claude_shape() {
    let raw = r#"{"mcpServers":{"swarm":{"type":"stdio","command":"node","args":["a.js"]}}}"#;
    assert_eq!(
        AntigravityAdapter
            .parse(raw, &user_src())
            .expect("parses")
            .len(),
        1
    );
}

#[test]
fn antigravity_has_no_project_scope() {
    let repo = PathBuf::from("D:/repo");
    assert!(AntigravityAdapter
        .config_sources(McpScope::Project, Some(&repo))
        .is_empty());
}

#[test]
fn kimi_reads_its_own_shape_and_writes_enabled() {
    let raw = r#"{
          "mcpServers": {
            "filesystem": {
              "command": "npx",
              "args": ["-y", "server"],
              "env": { "MODE": "prod" },
              "enabled": false,
              "startupTimeoutMs": 30000
            },
            "legacy": { "transport": "sse", "url": "https://mcp.example.com/sse" },
            "remote": { "url": "https://mcp.example.com/mcp" }
          }
        }"#;
    let servers = KimiAdapter.parse(raw, &user_src()).expect("parses");
    assert_eq!(servers.len(), 3);

    let filesystem = by_name(&servers, "filesystem");
    assert!(!filesystem.enabled);
    assert_eq!(
        filesystem
            .env
            .get("MODE")
            .and_then(|e| e.literal.as_deref()),
        Some("prod")
    );
    assert!(matches!(
        by_name(&servers, "legacy").transport,
        McpTransport::Sse { .. }
    ));
    assert!(matches!(
        by_name(&servers, "remote").transport,
        McpTransport::Http { .. }
    ));

    let next = kimi_upsert(raw, &user_src(), &probe("alethe-probe")).expect("writes");
    let reparsed = KimiAdapter.parse(&next, &user_src()).expect("reparses");
    assert_eq!(reparsed.len(), 4);
    assert!(!by_name(&reparsed, "filesystem").enabled);
    assert!(matches!(
        by_name(&reparsed, "filesystem").transport,
        McpTransport::Stdio { .. }
    ));
    // Fields outside the adapter's managed set survive the rewrite untouched.
    let rendered: Value = serde_json::from_str(&next).expect("renders");
    assert_eq!(
        rendered["mcpServers"]["filesystem"]["startupTimeoutMs"],
        Value::from(30000)
    );
}

#[test]
fn kimi_keeps_a_project_file_under_dot_kimi_code() {
    let repo = PathBuf::from("D:/repo");
    let sources = KimiAdapter.config_sources(McpScope::Project, Some(&repo));
    assert_eq!(sources.len(), 1);
    assert!(sources[0]
        .path
        .ends_with(PathBuf::from(".kimi-code/mcp.json")));
}

pub(super) fn probe(name: &str) -> McpServer {
    McpServer {
        name: name.to_string(),
        transport: McpTransport::Stdio {
            command: "node".to_string(),
            args: vec!["-e".to_string(), "0".to_string()],
            cwd: None,
        },
        env: EnvMap::new(),
        enabled: true,
        timeouts: McpTimeouts::default(),
        bearer_token_env_var: None,
    }
}
