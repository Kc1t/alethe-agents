use super::scan::{import_owner, same_dir, scan_agent, source_is_present};
use super::sync::{refuse_managed, sync_target_ready};
use super::write::{apply_to_source, prune_backups, MAX_BACKUPS};
use super::*;
use std::fs;
use std::path::Path;

const CODEX_REAL_SHAPE: &str = r#"# hand written
model = "gpt-5.6-sol"

[projects."D:\\repo\\one"]
trust_level = "trusted"

[mcp_servers.discord]
command = "npx"
args = ["-y", "@quadslab.io/discord-mcp"]

[mcp_servers.discord.env]
DISCORD_TOKEN = "a-live-secret-token-value"

[[hooks.PreToolUse]]
name = "gate"
"#;

/// The real `~/.claude.json` shape: `claude mcp add` writes to `projects.<cwd>.mcpServers`,
/// not to the top-level `mcpServers`.
const CLAUDE_REAL_SHAPE: &str = r#"{
  "numStartups": 1871,
  "mcpServers": {
    "higgsfield": { "type": "http", "url": "https://mcp.higgsfield.ai/mcp" }
  },
  "projects": {
    "D:/kauam/Documents/Github/Verzel/Retaguarda/Ret-Campanhas": {
      "allowedTools": [],
      "mcpServers": {
        "azure-devops": {
          "type": "stdio",
          "command": "npx",
          "args": ["-y", "@azure-devops/mcp", "GrupoAvenida"],
          "env": {}
        }
      },
      "hasTrustDialogAccepted": true
    }
  }
}"#;

fn scratch(name: &str) -> PathBuf {
    static COUNTER: std::sync::atomic::AtomicUsize = std::sync::atomic::AtomicUsize::new(0);
    let index = COUNTER.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let dir = std::env::temp_dir().join(format!(
        "alethe-mcp-test-{}-{index}-{name}",
        std::process::id()
    ));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).expect("scratch dir");
    dir
}

fn probe_server(name: &str) -> McpServer {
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

fn file_source(path: PathBuf, kind: McpSourceKind) -> McpSource {
    McpSource {
        path,
        kind,
        project_key: None,
    }
}

fn local_source(path: PathBuf, key: &str) -> McpSource {
    McpSource {
        path,
        kind: McpSourceKind::Local,
        project_key: Some(key.to_string()),
    }
}

#[test]
fn claude_local_scope_reads_servers_from_the_projects_map() {
    let dir = scratch("claude-local-read");
    let config = dir.join(".claude.json");
    fs::write(&config, CLAUDE_REAL_SHAPE).expect("fixture");

    let source = local_source(
        config,
        r"D:\kauam\Documents\Github\Verzel\Retaguarda\Ret-Campanhas",
    );
    let servers = adapter(McpAgent::Claude)
        .parse(CLAUDE_REAL_SHAPE, &source)
        .expect("parses");

    assert_eq!(servers.len(), 1);
    assert_eq!(servers[0].name, "azure-devops");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn claude_global_scope_ignores_the_projects_map() {
    let source = file_source(PathBuf::from("x/.claude.json"), McpSourceKind::User);
    let servers = adapter(McpAgent::Claude)
        .parse(CLAUDE_REAL_SHAPE, &source)
        .expect("parses");
    assert_eq!(servers.len(), 1);
    assert_eq!(servers[0].name, "higgsfield");
}

#[test]
fn claude_local_lookup_is_slash_and_case_insensitive() {
    let source = local_source(
        PathBuf::from("x/.claude.json"),
        r"d:\KAUAM\Documents\Github\Verzel\Retaguarda\Ret-Campanhas\",
    );
    let servers = adapter(McpAgent::Claude)
        .parse(CLAUDE_REAL_SHAPE, &source)
        .expect("parses");
    assert_eq!(servers.len(), 1);
}

#[test]
fn claude_local_write_lands_in_the_matching_project_entry() {
    let dir = scratch("claude-local-write");
    let config = dir.join(".claude.json");
    fs::write(&config, CLAUDE_REAL_SHAPE).expect("fixture");
    let source = local_source(
        config.clone(),
        r"D:\kauam\Documents\Github\Verzel\Retaguarda\Ret-Campanhas",
    );

    apply_to_source(
        McpAgent::Claude,
        &source,
        Mutation::Upsert(Box::new(probe_server("alethe-probe"))),
        None,
    )
    .expect("writes");

    let written = fs::read_to_string(&config).expect("written");
    assert!(written.contains("azure-devops"));
    assert!(written.contains("alethe-probe"));
    assert!(written.contains("hasTrustDialogAccepted"));
    assert!(written.contains("numStartups"));

    let global = file_source(config.clone(), McpSourceKind::User);
    let global_servers = adapter(McpAgent::Claude)
        .parse(&written, &global)
        .expect("parses");
    assert_eq!(global_servers.len(), 1);
    assert_eq!(global_servers[0].name, "higgsfield");

    let local_servers = adapter(McpAgent::Claude)
        .parse(&written, &source)
        .expect("parses");
    assert_eq!(local_servers.len(), 2);

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn claude_local_write_creates_the_project_entry_when_absent() {
    let dir = scratch("claude-local-new");
    let config = dir.join(".claude.json");
    fs::write(&config, "{\"numStartups\": 3}").expect("fixture");
    let source = local_source(config.clone(), r"D:\some\new\repo");

    apply_to_source(
        McpAgent::Claude,
        &source,
        Mutation::Upsert(Box::new(probe_server("alethe-probe"))),
        None,
    )
    .expect("writes");

    let written = fs::read_to_string(&config).expect("written");
    assert!(written.contains("\"D:/some/new/repo\""));
    assert!(written.contains("numStartups"));
    assert_eq!(
        adapter(McpAgent::Claude)
            .parse(&written, &source)
            .expect("parses")
            .len(),
        1
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn claude_project_scope_exposes_both_the_local_and_the_shared_file() {
    let repo = PathBuf::from("D:/repo");
    let sources = adapter(McpAgent::Claude).config_sources(McpScope::Project, Some(&repo));
    assert_eq!(sources.len(), 2);
    assert_eq!(sources[0].kind, McpSourceKind::Local);
    assert!(sources[0].path.ends_with(".claude.json"));
    assert_eq!(sources[1].kind, McpSourceKind::Project);
    assert!(sources[1].path.ends_with(".mcp.json"));
}

#[test]
fn writing_backs_up_and_leaves_the_rest_of_the_file_alone() {
    let dir = scratch("codex-write");
    let config = dir.join("config.toml");
    let backups = dir.join("backups");
    fs::write(&config, CODEX_REAL_SHAPE).expect("fixture");

    let report = apply_to_source(
        McpAgent::Codex,
        &file_source(config.clone(), McpSourceKind::User),
        Mutation::Upsert(Box::new(probe_server("alethe-probe"))),
        Some(&backups),
    )
    .expect("writes");

    assert_eq!(report.changed, vec!["alethe-probe".to_string()]);
    let backup_path = report.backup_path.expect("backed up");
    assert_eq!(
        fs::read_to_string(&backup_path).expect("backup readable"),
        CODEX_REAL_SHAPE
    );

    let written = fs::read_to_string(&config).expect("written");
    assert!(written.contains("# hand written"));
    assert!(written.contains("[projects.\"D:\\\\repo\\\\one\"]"));
    assert!(written.contains("[[hooks.PreToolUse]]"));
    assert!(written.contains("[mcp_servers.discord.env]"));
    assert!(written.contains("alethe-probe"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn removing_drops_the_server_and_its_subtable_only() {
    let dir = scratch("codex-remove");
    let config = dir.join("config.toml");
    fs::write(&config, CODEX_REAL_SHAPE).expect("fixture");

    apply_to_source(
        McpAgent::Codex,
        &file_source(config.clone(), McpSourceKind::User),
        Mutation::Remove("discord".to_string()),
        None,
    )
    .expect("removes");

    let written = fs::read_to_string(&config).expect("written");
    assert!(!written.contains("a-live-secret-token-value"));
    assert!(!written.contains("[mcp_servers.discord"));
    assert!(written.contains("[[hooks.PreToolUse]]"));
    assert!(written.contains("trust_level"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_upsert_creates_a_missing_project_config() {
    let dir = scratch("claude-create");
    let config = dir.join(".mcp.json");

    apply_to_source(
        McpAgent::Claude,
        &file_source(config.clone(), McpSourceKind::Project),
        Mutation::Upsert(Box::new(probe_server("alethe-probe"))),
        None,
    )
    .expect("writes");

    let written = fs::read_to_string(&config).expect("written");
    assert!(written.contains("\"mcpServers\""));
    assert!(written.contains("alethe-probe"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_field_the_agent_cannot_express_blocks_the_write() {
    let dir = scratch("claude-block");
    let config = dir.join(".mcp.json");
    fs::write(&config, "{}").expect("fixture");

    let mut server = probe_server("alethe-probe");
    server
        .env
        .insert("TOKEN".to_string(), EnvEntry::passthrough("TOKEN"));

    let error = apply_to_source(
        McpAgent::Claude,
        &file_source(config.clone(), McpSourceKind::Project),
        Mutation::Upsert(Box::new(server)),
        None,
    )
    .unwrap_err();

    assert_eq!(error, "unsupported_fields:env.TOKEN");
    assert_eq!(fs::read_to_string(&config).expect("unchanged"), "{}");

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_unparsable_config_is_never_written_to() {
    let dir = scratch("broken");
    let config = dir.join("opencode.json");
    fs::write(&config, "{\"mcp\":{}}}}").expect("fixture");

    let error = apply_to_source(
        McpAgent::Opencode,
        &file_source(config.clone(), McpSourceKind::User),
        Mutation::Upsert(Box::new(probe_server("alethe-probe"))),
        None,
    )
    .unwrap_err();

    assert!(error.starts_with("unparsable"));
    assert_eq!(
        fs::read_to_string(&config).expect("unchanged"),
        "{\"mcp\":{}}}}"
    );

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn jsonc_is_refused_rather_than_stripped() {
    let dir = scratch("jsonc");
    let config = dir.join("opencode.jsonc");
    fs::write(&config, "// keep me\n{\"mcp\":{}}").expect("fixture");

    let error = apply_to_source(
        McpAgent::Opencode,
        &file_source(config.clone(), McpSourceKind::User),
        Mutation::Upsert(Box::new(probe_server("alethe-probe"))),
        None,
    )
    .unwrap_err();

    assert_eq!(error, "jsonc_unsupported");
    assert!(fs::read_to_string(&config)
        .expect("unchanged")
        .contains("// keep me"));

    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn mutating_a_missing_file_reports_not_found() {
    let dir = scratch("absent");
    let config = dir.join("config.toml");
    let error = apply_to_source(
        McpAgent::Codex,
        &file_source(config, McpSourceKind::User),
        Mutation::Remove("ghost".to_string()),
        None,
    )
    .unwrap_err();
    assert_eq!(error, "not_found");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn backups_are_capped() {
    let dir = scratch("prune");
    let backups = dir.join("backups");
    fs::create_dir_all(&backups).expect("dir");
    for index in 0..(MAX_BACKUPS + 4) {
        fs::write(backups.join(format!("codex-user-{index:04}.toml")), "x").expect("write");
    }
    prune_backups(&backups, "codex-user-");
    let kept = fs::read_dir(&backups).expect("read").count();
    assert_eq!(kept, MAX_BACKUPS);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn import_owner_matches_a_prefixed_server_name() {
    let imports = vec!["codeagentswarm".to_string()];
    assert_eq!(
        import_owner(&imports, "codeagentswarm-tasks"),
        Some("codeagentswarm".to_string())
    );
    assert_eq!(import_owner(&imports, "figma"), None);
}

#[test]
fn requested_agents_falls_back_to_every_agent() {
    assert_eq!(requested_agents(None).len(), ALL_MCP_AGENTS.len());
    assert_eq!(
        requested_agents(Some(vec!["nonsense".into()])).len(),
        ALL_MCP_AGENTS.len()
    );
    assert_eq!(
        requested_agents(Some(vec!["codex".into()])),
        vec![McpAgent::Codex]
    );
    assert_eq!(
        requested_agents(Some(vec!["agy".into()])),
        vec![McpAgent::Antigravity]
    );
}

#[test]
fn repo_path_ignores_blank_input() {
    assert!(repo_path(None).is_none());
    assert!(repo_path(Some("   ".to_string())).is_none());
    assert!(repo_path(Some("D:/repo".to_string())).is_some());
}

#[test]
fn scanning_global_scope_returns_one_snapshot_per_agent_without_panicking() {
    let snapshots = scan_inner(McpScope::Global, None, None);
    assert_eq!(snapshots.len(), ALL_MCP_AGENTS.len());
    for snapshot in &snapshots {
        assert_eq!(snapshot.scope, McpScope::Global);
    }
}

#[test]
fn a_missing_config_is_not_an_error() {
    let snapshot = scan_agent(
        McpAgent::Codex,
        McpScope::Project,
        Some(Path::new("D:/definitely/not/a/repo")),
        &[],
    );
    assert_eq!(snapshot.sources.len(), 1);
    assert!(!snapshot.sources[0].exists);
    assert!(snapshot.sources[0].parse_error.is_none());
    assert!(snapshot.servers.is_empty());
}

#[test]
fn a_missing_file_counts_only_when_its_own_folder_exists() {
    let home = scratch("presence-home");
    let agent_dir = home.join(".codex");
    fs::create_dir_all(&agent_dir).expect("agent dir");
    let roots = vec![home.clone()];

    assert!(source_is_present(&agent_dir.join("config.toml"), &roots));
    assert!(!source_is_present(
        &home.join(".cursor").join("mcp.json"),
        &roots
    ));
    assert!(!source_is_present(&home.join(".claude.json"), &roots));

    fs::write(home.join(".claude.json"), "{}").expect("claude config");
    assert!(source_is_present(&home.join(".claude.json"), &roots));
}

#[test]
fn shared_roots_compare_across_slash_styles() {
    assert!(same_dir(
        Path::new("D:\\Repo\\one\\"),
        Path::new("d:/repo/one")
    ));
    assert!(!same_dir(
        Path::new("D:/repo/one"),
        Path::new("D:/repo/two")
    ));
}

#[test]
fn reveal_reads_the_value_from_the_requested_source() {
    let dir = scratch("reveal-source");
    let user = dir.join("user.toml");
    let project = dir.join("project.toml");
    fs::write(
        &user,
        "[mcp_servers.discord]
command = \"npx\"

[mcp_servers.discord.env]
TOKEN = \"user-value\"
",
    )
    .expect("user config");
    fs::write(
        &project,
        "[mcp_servers.discord]
command = \"npx\"

[mcp_servers.discord.env]
TOKEN = \"project-value\"
",
    )
    .expect("project config");
    let user_source = file_source(user, McpSourceKind::User);
    let project_source = file_source(project, McpSourceKind::Project);

    let both = vec![user_source.clone(), project_source.clone()];
    assert_eq!(
        reveal_from(McpAgent::Codex, &both, "discord", "TOKEN", false).as_deref(),
        Ok("user-value")
    );
    assert_eq!(
        reveal_from(
            McpAgent::Codex,
            &[project_source],
            "discord",
            "TOKEN",
            false
        )
        .as_deref(),
        Ok("project-value")
    );
}

#[test]
fn alethe_managed_servers_are_refused_by_the_manager() {
    assert_eq!(
        refuse_managed("graphify"),
        Err("alethe_managed".to_string())
    );
    assert_eq!(
        refuse_managed("ai-memory"),
        Err("alethe_managed".to_string())
    );
    assert_eq!(refuse_managed("alethe"), Err("alethe_managed".to_string()));
    assert_eq!(refuse_managed("figma"), Ok(()));
}

#[test]
fn a_target_without_any_install_is_not_ready_for_sync() {
    let repo = scratch("sync-target");
    let ready = sync_target_ready(McpAgent::Antigravity, McpScope::Project, Some(&repo));
    assert!(ready.is_err());
}

#[test]
fn antigravity_reports_no_project_config() {
    let snapshot = scan_agent(
        McpAgent::Antigravity,
        McpScope::Project,
        Some(Path::new("D:/repo")),
        &[],
    );
    assert!(snapshot.sources.is_empty());
    assert!(snapshot.servers.is_empty());
}
