use super::*;

use super::graphify_codex_config_write_inner as graphify_codex_config_write;
use super::graphify_diff_snapshot_inner as graphify_diff_snapshot;
use super::graphify_ensure_graph_inner as graphify_ensure_graph;
use super::graphify_list_snapshots_inner as graphify_list_snapshots;
use super::graphify_opencode_config_write_inner as graphify_opencode_config_write;
use super::graphify_prune_snapshots_inner as graphify_prune_snapshots;
use super::graphify_read_graph_inner as graphify_read_graph;
use super::graphify_rollback_inner as graphify_rollback;
use super::graphify_snapshot_inner as graphify_snapshot;
use crate::git::control::checked_output;
use std::fs;

fn temp_repo_with_graph() -> PathBuf {
    let suffix = now_ms();
    let root = std::env::temp_dir().join(format!("alethe-graphify-{suffix}-{}", nanoid!(6)));
    fs::create_dir_all(&root).unwrap();
    let run = |args: &[&str]| checked_output(&root, args).unwrap();
    run(&["init"]);
    run(&["config", "user.name", "Alethe Test"]);
    run(&["config", "user.email", "alethe@example.invalid"]);
    let out_dir = root.join(GRAPH_SUBDIR);
    fs::create_dir_all(&out_dir).unwrap();
    let graph = serde_json::json!({
        "nodes": [
            { "id": "a", "label": "File A", "type": "file" },
            { "id": "b", "name": "func_b", "kind": "function" },
            { "id": "c" }
        ],
        "links": [
            { "source": "a", "target": "b", "relation": "calls" },
            { "source": "b", "target": "c" }
        ]
    });
    fs::write(out_dir.join(GRAPH_FILE), graph.to_string()).unwrap();
    root
}

fn assert_graph_json_arg(arg: &str) {
    assert!(
        Path::new(arg).ends_with(Path::new(GRAPH_SUBDIR).join(GRAPH_FILE)),
        "graphify-mcp must receive graph.json: {arg}"
    );
    assert!(!arg.starts_with(r"\\?\"), "verbatim prefix leaked: {arg}");
}

#[test]
fn mcp_config_path_starts_graphify_mcp_on_graph_json() {
    let root = temp_repo_with_graph();
    let path = graphify_mcp_config_path_inner(root.to_string_lossy().into_owned(), None).unwrap();
    let parsed: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    let spec = &parsed["mcpServers"]["graphify"];
    assert_eq!(spec["command"], "graphify-mcp");
    assert_eq!(spec["args"].as_array().unwrap().len(), 1);
    assert_graph_json_arg(spec["args"][0].as_str().unwrap());

    fs::remove_file(path).unwrap();
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn reads_and_normalizes_graph() {
    let root = temp_repo_with_graph();
    let root_str = root.to_string_lossy().into_owned();
    let data = graphify_read_graph(root_str).unwrap();
    assert_eq!(data.node_count, 3);
    assert_eq!(data.nodes.len(), 3);
    assert_eq!(data.edges.len(), 2);
    assert!(!data.truncated);

    let c = data.nodes.iter().find(|n| n.id == "c").unwrap();
    assert_eq!(c.label, "c");
    let a = data.nodes.iter().find(|n| n.id == "a").unwrap();
    assert_eq!(a.kind.as_deref(), Some("file"));
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn snapshot_list_diff_rollback_and_prune() {
    let root = temp_repo_with_graph();
    let root_str = root.to_string_lossy().into_owned();

    let snap = graphify_snapshot(root_str.clone(), None).unwrap();
    assert!(snap.size_bytes > 0);
    assert_eq!(graphify_list_snapshots(root_str.clone()).unwrap().len(), 1);

    let out = root.join(GRAPH_SUBDIR).join(GRAPH_FILE);
    let smaller = serde_json::json!({
        "nodes": [ { "id": "a" }, { "id": "b" } ],
        "links": [ { "source": "a", "target": "b" } ]
    });
    fs::write(&out, smaller.to_string()).unwrap();
    let diff = graphify_diff_snapshot(root_str.clone(), snap.id.clone(), None).unwrap();
    assert_eq!(diff.nodes_removed, 1); // 'c' sumiu
    assert_eq!(diff.edges_removed, 1);

    graphify_rollback(root_str.clone(), snap.id.clone(), None).unwrap();
    assert_eq!(graphify_read_graph(root_str.clone()).unwrap().node_count, 3);

    // Prune with keep_last=0 removes everything.
    let removed = graphify_prune_snapshots(root_str.clone(), 0, None, None).unwrap();
    assert_eq!(removed, 1);
    assert_eq!(graphify_list_snapshots(root_str).unwrap().len(), 0);

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn ensure_graph_bootstrap_states() {
    let root = temp_repo_with_graph();
    let root_str = root.to_string_lossy().into_owned();
    assert_eq!(graphify_ensure_graph(root_str, None).unwrap(), "exists");

    let bare = std::env::temp_dir().join(format!("alethe-graphify-lock-{}", nanoid!(6)));
    fs::create_dir_all(&bare).unwrap();
    let run = |args: &[&str]| checked_output(&bare, args).unwrap();
    run(&["init"]);
    let canon = bare.canonicalize().unwrap();
    generating_set().lock().unwrap().insert(canon.clone());
    let bare_str = bare.to_string_lossy().into_owned();
    assert_eq!(
        graphify_ensure_graph(bare_str.clone(), None).unwrap(),
        "generating"
    );
    generating_set().lock().unwrap().remove(&canon);

    let status = graphify_ensure_graph(
        bare_str,
        Some("alethe-nonexistent-graphify-cli".to_string()),
    )
    .unwrap();
    assert_eq!(status, "unavailable");

    fs::remove_dir_all(root).unwrap();
    fs::remove_dir_all(bare).unwrap();
}

#[test]
fn generation_builds_the_code_graph_without_an_llm_key() {
    // `graphify <root>` runs the full extraction, which needs an LLM API key for docs and
    // images and leaves no graph.json without one (#211).
    let root = Path::new("repo-root");
    let command = generation_command("graphify", root);
    let args: Vec<_> = command.get_args().collect();
    assert_eq!(args, [std::ffi::OsStr::new("update"), root.as_os_str()]);
    assert_eq!(command.get_current_dir(), Some(root));
}

#[test]
fn rejects_forged_snapshot_id() {
    let root = temp_repo_with_graph();
    let root_str = root.to_string_lossy().into_owned();
    assert!(graphify_rollback(root_str.clone(), "../evil".into(), None).is_err());
    assert!(graphify_diff_snapshot(root_str, "abc".into(), None).is_err());
    fs::remove_dir_all(root).unwrap();
}

#[test]
fn opencode_config_write_creates_and_merges_without_clobbering() {
    let root = temp_repo_with_graph();
    let root_str = root.to_string_lossy().into_owned();

    graphify_opencode_config_write(root_str.clone(), None).unwrap();
    let path = root.join("opencode.json");
    let body = fs::read_to_string(&path).unwrap();
    let parsed: Value = serde_json::from_str(&body).unwrap();
    assert_eq!(parsed["mcp"]["graphify"]["type"], "local");
    let command = parsed["mcp"]["graphify"]["command"].as_array().unwrap();
    assert_eq!(command.len(), 2);
    assert_eq!(command[0], "graphify-mcp");
    assert_graph_json_arg(command[1].as_str().unwrap());
    assert_eq!(parsed["mcp"]["graphify"]["enabled"], true);

    fs::write(&path, r#"{"model": "anthropic/claude-sonnet-4-5", "mcp": {"other": {"type": "local", "command": ["x"]}}}"#).unwrap();
    graphify_opencode_config_write(root_str, None).unwrap();
    let merged: Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
    assert_eq!(merged["model"], "anthropic/claude-sonnet-4-5");
    assert_eq!(merged["mcp"]["other"]["command"][0], "x");
    assert_eq!(merged["mcp"]["graphify"]["type"], "local");

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn codex_config_write_creates_and_replaces_only_its_own_block() {
    let root = temp_repo_with_graph();
    let root_str = root.to_string_lossy().into_owned();

    let codex_dir = root.join(".codex");
    fs::create_dir_all(&codex_dir).unwrap();
    fs::write(
        codex_dir.join("config.toml"),
        "model = \"gpt-5\"\n\n[mcp_servers.other]\ncommand = \"other-cmd\"\n",
    )
    .unwrap();

    graphify_codex_config_write(root_str.clone(), None).unwrap();
    let body = fs::read_to_string(codex_dir.join("config.toml")).unwrap();
    assert!(
        body.contains("model = \"gpt-5\""),
        "user key must survive: {body}"
    );
    assert!(
        body.contains("[mcp_servers.other]"),
        "outro servidor MCP deve sobreviver: {body}"
    );
    assert!(body.contains("command = \"other-cmd\""));
    let doc: toml_edit::DocumentMut = body.parse().unwrap();
    let server = &doc["mcp_servers"]["graphify"];
    assert_eq!(server["command"].as_str(), Some("graphify-mcp"));
    let args = server["args"].as_array().unwrap();
    assert_eq!(args.len(), 1);
    assert_graph_json_arg(args.get(0).and_then(|v| v.as_str()).unwrap());

    graphify_codex_config_write(root_str, None).unwrap();
    let body2 = fs::read_to_string(codex_dir.join("config.toml")).unwrap();
    assert_eq!(body2.matches("[mcp_servers.graphify]").count(), 1);
    assert_eq!(body2.matches("[mcp_servers.other]").count(), 1);

    fs::remove_dir_all(root).unwrap();
}
