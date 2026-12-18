use super::tests::{by_name, probe, user_src, CODEX_FIXTURE};
use super::*;
use crate::mcp::model::{EnvEntry, EnvMap, McpTimeouts, McpTransport};

#[test]
fn codex_remove_takes_the_env_subtable_with_it() {
    let next = codex_remove(CODEX_FIXTURE, "discord").expect("removes");
    assert!(!next.contains("[mcp_servers.discord]"));
    assert!(!next.contains("[mcp_servers.discord.env]"));
    assert!(!next.contains("a-live-secret-token-value"));
    assert!(next.contains("[mcp_servers.figma]"));
    assert!(next.contains("[[hooks.PreToolUse]]"));
    assert!(next.contains("[projects.\"D:\\\\repo\\\\one\"]"));
    assert!(parse_codex(&next).is_ok());
}

#[test]
fn codex_upsert_leaves_every_other_table_untouched() {
    let next = codex_upsert(CODEX_FIXTURE, &probe("alethe-probe")).expect("writes");
    let before = parse_codex(CODEX_FIXTURE).expect("parses");
    let after = parse_codex(&next).expect("parses");

    assert_eq!(after.len(), before.len() + 1);
    for server in &before {
        let kept = after
            .iter()
            .find(|item| item.name == server.name)
            .expect("kept");
        assert_eq!(&kept.transport, &server.transport);
        assert_eq!(&kept.env, &server.env);
    }
    assert!(next.contains("[[hooks.PreToolUse]]"));
    assert!(next.contains("model = \"gpt-5.6-sol\""));
}

#[test]
fn codex_upsert_round_trips_timeouts_and_passthrough() {
    let mut server = probe("alethe-probe");
    server.timeouts = McpTimeouts {
        startup_secs: Some(12),
        tool_secs: Some(90),
    };
    server
        .env
        .insert("MODE".to_string(), EnvEntry::literal("prod"));
    server
        .env
        .insert("FOO".to_string(), EnvEntry::passthrough("FOO"));

    let next = codex_upsert(CODEX_FIXTURE, &server).expect("writes");
    let parsed = parse_codex(&next).expect("parses");
    let written = by_name(&parsed, "alethe-probe");

    assert_eq!(written.timeouts, server.timeouts);
    assert_eq!(
        written.env.get("MODE").and_then(|e| e.literal.as_deref()),
        Some("prod")
    );
    assert_eq!(
        written
            .env
            .get("FOO")
            .and_then(|e| e.passthrough_from.as_deref()),
        Some("FOO")
    );
}

#[test]
fn codex_upsert_keeps_a_hand_written_env_section_as_a_section() {
    let mut server = probe("discord");
    server.transport = McpTransport::Stdio {
        command: "npx".to_string(),
        args: vec!["-y".to_string(), "@quadslab.io/discord-mcp".to_string()],
        cwd: None,
    };
    server
        .env
        .insert("DISCORD_GUILD_ID".to_string(), EnvEntry::literal("456"));

    let next = codex_upsert(CODEX_FIXTURE, &server).expect("writes");
    assert!(next.contains("[mcp_servers.discord.env]"));
    assert!(!next.contains("a-live-secret-token-value"));
}

#[test]
fn codex_set_enabled_flips_only_that_server() {
    let next = codex_set_enabled(CODEX_FIXTURE, "figma", false).expect("writes");
    let parsed = parse_codex(&next).expect("parses");
    assert!(!by_name(&parsed, "figma").enabled);
    assert!(by_name(&parsed, "discord").enabled);
}

#[test]
fn codex_mutations_report_not_found_for_an_unknown_server() {
    assert_eq!(
        codex_remove(CODEX_FIXTURE, "ghost").unwrap_err(),
        "not_found"
    );
    assert_eq!(
        codex_set_enabled(CODEX_FIXTURE, "ghost", false).unwrap_err(),
        "not_found"
    );
}

const CLAUDE_FIXTURE: &str = r#"{
  "numStartups": 1871,
  "installMethod": "global",
  "mcpServers": {
    "figma": { "type": "http", "url": "https://mcp.figma.com/mcp" }
  },
  "projects": { "D:\\repo": { "allowedTools": [] } }
}"#;

#[test]
fn claude_upsert_keeps_top_level_key_order_and_unrelated_keys() {
    let next = ClaudeAdapter
        .upsert(CLAUDE_FIXTURE, &user_src(), &probe("alethe-probe"))
        .expect("writes");
    let numstartups = next.find("numStartups").expect("present");
    let install = next.find("installMethod").expect("present");
    let projects = next.find("\"projects\"").expect("present");
    assert!(numstartups < install && install < projects);

    let parsed = ClaudeAdapter.parse(&next, &user_src()).expect("parses");
    assert_eq!(parsed.len(), 2);
    assert!(by_name(&parsed, "figma").transport.is_remote());
}

#[test]
fn claude_upsert_preserves_unknown_keys_on_the_entry() {
    let raw = r#"{"mcpServers":{"a":{"command":"old","trustLevel":"always"}}}"#;
    let next = ClaudeAdapter
        .upsert(raw, &user_src(), &probe("a"))
        .expect("writes");
    assert!(next.contains("trustLevel"));
    assert!(!next.contains("\"old\""));
}

#[test]
fn removing_one_server_does_not_move_its_siblings() {
    let raw = r#"{"mcpServers":{"a":{"command":"x"},"b":{"command":"x"},"c":{"command":"x"},"d":{"command":"x"}}}"#;
    let next = ClaudeAdapter
        .remove(raw, &user_src(), "b")
        .expect("removes");
    let order: Vec<usize> = ["\"a\"", "\"c\"", "\"d\""]
        .iter()
        .map(|needle| next.find(needle).expect("present"))
        .collect();
    assert!(order[0] < order[1] && order[1] < order[2], "got {next}");
}

#[test]
fn upsert_keeps_the_relative_order_of_hand_added_keys() {
    let raw = r#"{"mcpServers":{"a":{"command":"old","first":1,"second":2,"third":3}}}"#;
    let next = ClaudeAdapter
        .upsert(raw, &user_src(), &probe("a"))
        .expect("writes");
    let first = next.find("\"first\"").expect("present");
    let second = next.find("\"second\"").expect("present");
    let third = next.find("\"third\"").expect("present");
    assert!(first < second && second < third, "got {next}");
}

#[test]
fn codex_upsert_keeps_an_explicit_mcp_servers_header_and_its_comment() {
    let raw = "# my servers\n[mcp_servers]\n\n[mcp_servers.figma]\nurl = \"https://x\"\n";
    let next = codex_upsert(raw, &probe("alethe-probe")).expect("writes");
    assert!(next.contains("# my servers"), "got {next}");
    assert!(next.contains("[mcp_servers]"), "got {next}");
    assert_eq!(parse_codex(&next).expect("parses").len(), 2);
}

#[test]
fn a_passthrough_header_blocks_a_copy_to_an_agent_that_cannot_late_bind() {
    let server = McpServer {
        name: "gh".to_string(),
        transport: McpTransport::Http {
            url: "https://api.githubcopilot.com/mcp".to_string(),
            headers: EnvMap::from([(
                "Authorization".to_string(),
                EnvEntry::passthrough("GH_TOKEN"),
            )]),
        },
        env: EnvMap::new(),
        enabled: true,
        timeouts: McpTimeouts::default(),
        bearer_token_env_var: None,
    };

    let blocked = crate::mcp::model::unsupported_fields(McpAgent::Claude, &server);
    assert_eq!(blocked.len(), 1);
    assert_eq!(blocked[0].field, "headers.Authorization");
    assert!(crate::mcp::model::unsupported_fields(McpAgent::Opencode, &server).is_empty());
}

#[test]
fn claude_cannot_disable_a_server() {
    assert_eq!(
        ClaudeAdapter
            .set_enabled(CLAUDE_FIXTURE, &user_src(), "figma", false)
            .unwrap_err(),
        "unsupported_disable"
    );
}

#[test]
fn claude_upsert_creates_the_root_key_in_an_empty_file() {
    let next = ClaudeAdapter
        .upsert("", &user_src(), &probe("a"))
        .expect("writes");
    assert_eq!(
        ClaudeAdapter
            .parse(&next, &user_src())
            .expect("parses")
            .len(),
        1
    );
}

#[test]
fn claude_remove_reports_not_found() {
    assert_eq!(
        ClaudeAdapter
            .remove(CLAUDE_FIXTURE, &user_src(), "ghost")
            .unwrap_err(),
        "not_found"
    );
    let next = ClaudeAdapter
        .remove(CLAUDE_FIXTURE, &user_src(), "figma")
        .expect("removes");
    assert!(ClaudeAdapter
        .parse(&next, &user_src())
        .expect("parses")
        .is_empty());
    assert!(next.contains("numStartups"));
}

const OPENCODE_FIXTURE: &str = r#"{
  "$schema": "https://opencode.ai/config.json",
  "model": "provider/model",
  "mcp": {
    "swarm": { "type": "local", "command": ["node", "a.js"], "enabled": true }
  }
}"#;

#[test]
fn opencode_upsert_writes_one_command_array_and_interpolated_env() {
    let mut server = probe("alethe-probe");
    server
        .env
        .insert("FOO".to_string(), EnvEntry::passthrough("FOO"));
    let next = OpenCodeAdapter
        .upsert(OPENCODE_FIXTURE, &user_src(), &server)
        .expect("writes");

    assert!(next.contains("\"$schema\""));
    assert!(next.contains("\"model\""));
    assert!(next.contains("{env:FOO}"));

    let parsed = OpenCodeAdapter.parse(&next, &user_src()).expect("parses");
    let written = by_name(&parsed, "alethe-probe");
    match &written.transport {
        McpTransport::Stdio { command, args, .. } => {
            assert_eq!(command, "node");
            assert_eq!(args, &vec!["-e".to_string(), "0".to_string()]);
        }
        other => panic!("expected stdio, got {other:?}"),
    }
    assert_eq!(
        written
            .env
            .get("FOO")
            .and_then(|e| e.passthrough_from.as_deref()),
        Some("FOO")
    );
}

#[test]
fn opencode_remove_keeps_every_sibling_key() {
    let next = OpenCodeAdapter
        .remove(OPENCODE_FIXTURE, &user_src(), "swarm")
        .expect("removes");
    assert!(next.contains("\"$schema\""));
    assert!(next.contains("\"model\""));
    assert!(OpenCodeAdapter
        .parse(&next, &user_src())
        .expect("parses")
        .is_empty());
}

#[test]
fn opencode_set_enabled_writes_the_flag() {
    let next = OpenCodeAdapter
        .set_enabled(OPENCODE_FIXTURE, &user_src(), "swarm", false)
        .expect("writes");
    assert!(!OpenCodeAdapter.parse(&next, &user_src()).expect("parses")[0].enabled);
}

#[test]
fn antigravity_writes_the_claude_shape() {
    let raw = r#"{"mcpServers":{}}"#;
    let next = AntigravityAdapter
        .upsert(raw, &user_src(), &probe("a"))
        .expect("writes");
    assert_eq!(
        AntigravityAdapter
            .parse(&next, &user_src())
            .expect("parses")
            .len(),
        1
    );
}

#[test]
fn project_paths_follow_each_agent_convention() {
    let repo = PathBuf::from("D:/repo");

    let claude = ClaudeAdapter.config_sources(McpScope::Project, Some(&repo));
    assert_eq!(claude.len(), 2);
    assert_eq!(claude[0].kind, McpSourceKind::Local);
    assert_eq!(
        claude[0].project_key.as_deref(),
        Some(claude_project_key(&repo).as_str())
    );
    assert!(claude[1].path.ends_with(".mcp.json"));

    let codex = CodexAdapter.config_sources(McpScope::Project, Some(&repo));
    assert_eq!(codex.len(), 1);
    assert!(codex[0].path.ends_with("config.toml"));
}

#[test]
fn a_claude_project_key_uses_forward_slashes() {
    assert_eq!(
        claude_project_key(Path::new(r"D:\kauam\repo")),
        "D:/kauam/repo"
    );
}
