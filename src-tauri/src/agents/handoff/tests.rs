use super::capsule::workspace_context;
use super::materialize::finalize_materialized_content;
use super::parse::{remote_questions, tool_summary};
use super::*;
use serde_json::Value;
use std::path::PathBuf;

#[test]
fn pruning_keeps_live_packets_and_removes_orphans() {
    let root = std::env::temp_dir().join(format!("alethe-handoff-prune-{}", nanoid::nanoid!(8)));
    for id in ["liveHandoff00001", "orphanHandoff001"] {
        fs::create_dir_all(root.join(id)).expect("create packet");
        fs::write(root.join(id).join("context.md"), "context").expect("write packet");
    }
    fs::write(root.join("notes.txt"), "not a packet").expect("write stray file");

    let keep = vec!["liveHandoff00001".to_string()];
    assert_eq!(
        prune_in_root(&root, &keep, std::time::Duration::from_secs(3600)),
        0
    );
    assert_eq!(prune_in_root(&root, &keep, std::time::Duration::ZERO), 1);

    assert!(root.join("liveHandoff00001").join("context.md").is_file());
    assert!(!root.join("orphanHandoff001").exists());
    assert!(root.join("notes.txt").is_file());
    fs::remove_dir_all(root).expect("remove test directory");
}
use std::time::{SystemTime, UNIX_EPOCH};

#[test]
fn redacts_common_secrets() {
    let input = "Authorization: Bearer abcdefgh\nOPENAI_API_KEY=sk-proj-abcdefghijklmnop\n";
    let (output, count) = redact(input.to_string());
    assert!(count >= 2);
    assert!(!output.contains("abcdefghijklmnop"));
    assert!(output.contains("[REDACTED]"));
}

fn event(role: &'static str, text: &str) -> HandoffEvent {
    HandoffEvent {
        role,
        text: text.into(),
        question_set_id: None,
        questions: None,
        tool: None,
    }
}

fn mixed_events() -> Vec<HandoffEvent> {
    vec![
        event("user", "Build the feature"),
        event("assistant", "assistant-only-confidential-content"),
        event("tool", "tool-argument-confidential-content"),
        event("tool-result", "tool-result-confidential-content"),
        event("user", "Keep the old terminal open"),
    ]
}

#[test]
fn only_the_exact_full_name_selects_the_full_scope() {
    assert_eq!(HandoffScope::parse("full"), HandoffScope::Full);
    assert_eq!(HandoffScope::parse("user-only"), HandoffScope::UserOnly);
    assert_eq!(HandoffScope::parse(""), HandoffScope::UserOnly);
    assert_eq!(HandoffScope::parse("Full"), HandoffScope::UserOnly);
    assert_eq!(HandoffScope::parse(" full "), HandoffScope::UserOnly);
    assert_eq!(HandoffScope::parse("everything"), HandoffScope::UserOnly);
}

#[test]
fn user_only_capsule_includes_only_user_messages_and_counts_omissions() {
    let events = mixed_events();
    let (capsule, included, omitted) = render_capsule(
        Provider::Claude,
        Provider::Codex,
        "session-1",
        "C:\\repo",
        &events,
        HandoffScope::UserOnly,
    );
    assert!(capsule.contains("Build the feature"));
    assert!(capsule.contains("Keep the old terminal open"));
    assert!(!capsule.contains("assistant-only-confidential-content"));
    assert!(!capsule.contains("tool-argument-confidential-content"));
    assert!(!capsule.contains("tool-result-confidential-content"));
    assert_eq!(included, 2);
    assert_eq!(omitted, 3);
    assert!(capsule.contains("Events included: 2"));
    assert!(capsule.contains("Events omitted: 3"));
}

#[test]
fn full_capsule_keeps_assistant_and_tool_activity() {
    let events = mixed_events();
    let (capsule, included, omitted) = render_capsule(
        Provider::Claude,
        Provider::Codex,
        "session-1",
        "C:\\repo",
        &events,
        HandoffScope::Full,
    );
    assert!(capsule.contains("Build the feature"));
    assert!(capsule.contains("Keep the old terminal open"));
    assert!(capsule.contains("assistant-only-confidential-content"));
    assert!(capsule.contains("tool-argument-confidential-content"));
    assert!(capsule.contains("tool-result-confidential-content"));
    assert!(capsule.contains("Private reasoning"));
    assert_eq!(included, 5);
    assert_eq!(omitted, 0);
}

// Inline module: the spawn guard in `process/child_env.rs` skips `#[cfg(test)] mod` blocks, and
// this test starts a process directly.
#[cfg(test)]
mod direct_spawn {
    use super::*;

    #[test]
    fn only_the_full_scope_names_changed_files() {
        let root = std::env::temp_dir().join(format!(
            "alethe-handoff-workspace-test-{}",
            nanoid::nanoid!(8)
        ));
        fs::create_dir_all(&root).expect("create repository directory");
        let cwd = root.to_string_lossy().to_string();
        let initialized = std::process::Command::new("git")
            .arg("-C")
            .arg(&cwd)
            .args(["init", "--quiet"])
            .status()
            .expect("run git init");
        assert!(initialized.success());
        fs::write(root.join("confidential-file-name.txt"), "body").expect("write untracked file");

        let full = workspace_context(&cwd, HandoffScope::Full);
        let user_only = workspace_context(&cwd, HandoffScope::UserOnly);
        fs::remove_dir_all(&root).expect("remove repository directory");

        assert!(full.contains("confidential-file-name.txt"));
        assert!(!user_only.contains("confidential-file-name.txt"));
        assert!(user_only.contains("Changed working-tree entries: 1"));
    }
}

#[test]
fn redacts_generated_title() {
    let events = vec![event(
        "user",
        "Implement this TOKEN=definitely-fake-title-secret safely",
    )];
    let (title, count) = handoff_title(&events, Provider::Claude);
    assert_eq!(count, 1);
    assert!(title.contains("[REDACTED]"));
    assert!(!title.contains("definitely-fake-title-secret"));
}

#[test]
fn final_materialization_redacts_renderer_edits() {
    let content = "Edited packet TOKEN=definitely-fake-renderer-secret";
    let finalized = finalize_materialized_content(content).expect("content should be accepted");
    assert!(finalized.contains("[REDACTED]"));
    assert!(!finalized.contains("definitely-fake-renderer-secret"));
}

#[test]
fn materialization_retries_collisions_without_overwrite() {
    let root = std::env::temp_dir().join(format!(
        "alethe-handoff-materialize-test-{}",
        nanoid::nanoid!(8)
    ));
    let collision_dir = root.join("collision");
    fs::create_dir_all(&collision_dir).expect("create collision directory");
    let marker = collision_dir.join("context.md");
    fs::write(&marker, "existing").expect("write collision marker");
    let mut ids = ["collision", "fresh"].into_iter();

    let artifact = materialize_in_root(&root, "safe content", || {
        ids.next().expect("an id should be available").to_string()
    })
    .expect("materialization should retry");

    assert_eq!(artifact.handoff_id, "fresh");
    assert_eq!(fs::read_to_string(&marker).unwrap(), "existing");
    assert_eq!(
        fs::read_to_string(&artifact.context_path).unwrap(),
        "safe content"
    );

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let dir_mode = fs::metadata(&artifact.context_dir)
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        let file_mode = fs::metadata(&artifact.context_path)
            .unwrap()
            .permissions()
            .mode()
            & 0o777;
        assert_eq!(dir_mode, 0o700);
        assert_eq!(file_mode, 0o600);
    }

    fs::remove_dir_all(root).expect("remove test directory");
}

#[test]
fn rejects_unsafe_cleanup_ids() {
    assert!(validate_handoff_id("safe_123-id").is_ok());
    assert!(validate_handoff_id("../outside").is_err());
    assert!(validate_handoff_id("").is_err());
}

#[test]
fn parses_codex_and_claude_questions() {
    let codex = remote_questions(
        "request_user_input",
        &Value::String(
            r#"{"questions":[{"id":"scope","header":"Scope","question":"Which scope?","options":[{"label":"Focused","description":"Only Codex and Claude"}]}]}"#.into(),
        ),
    )
    .expect("Codex question");
    assert_eq!(codex[0].id, "scope");
    assert!(!codex[0].multi_select);

    let claude = remote_questions(
        "AskUserQuestion",
        &serde_json::json!({
            "questions": [{
                "header": "Files",
                "question": "Which files?",
                "multiSelect": true,
                "options": [
                    { "label": "Source", "description": "Application code" },
                    { "label": "Tests", "description": "Test code" }
                ]
            }]
        }),
    )
    .expect("Claude question");
    assert!(claude[0].multi_select);
    assert_eq!(claude[0].options.len(), 2);
}

#[test]
fn preserves_agent_call_ids_for_remote_questions() {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock")
        .as_nanos();
    let root = std::env::temp_dir();
    let codex_path = root.join(format!("alethe-codex-question-{suffix}.jsonl"));
    let claude_path = root.join(format!("alethe-claude-question-{suffix}.jsonl"));
    fs::write(
        &codex_path,
        r#"{"type":"response_item","payload":{"type":"function_call","name":"request_user_input","call_id":"call-codex-42","arguments":"{\"questions\":[{\"id\":\"scope\",\"header\":\"Scope\",\"question\":\"Which scope?\",\"options\":[{\"label\":\"Focused\",\"description\":\"Only this area\"}]}]}"}}"#,
    )
    .expect("write Codex fixture");
    fs::write(
        &claude_path,
        r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"toolu-claude-42","name":"AskUserQuestion","input":{"questions":[{"header":"Scope","question":"Which scope?","multiSelect":false,"options":[{"label":"Focused","description":"Only this area"}]}]}}]}}"#,
    )
    .expect("write Claude fixture");

    let codex = codex_events(&codex_path, false).expect("parse Codex fixture");
    let claude = claude_events(&claude_path, false).expect("parse Claude fixture");
    fs::remove_file(codex_path).expect("remove Codex fixture");
    fs::remove_file(claude_path).expect("remove Claude fixture");

    assert_eq!(codex[0].question_set_id.as_deref(), Some("call-codex-42"));
    assert_eq!(
        claude[0].question_set_id.as_deref(),
        Some("toolu-claude-42")
    );
}

fn fixture(name: &str, lines: &[&str]) -> PathBuf {
    let suffix = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .expect("system clock")
        .as_nanos();
    let path = std::env::temp_dir().join(format!("alethe-{name}-{suffix}.jsonl"));
    fs::write(&path, lines.join("\n")).expect("write fixture");
    path
}

#[test]
fn reads_claude_thinking_only_for_the_narrator() {
    let path = fixture(
        "claude-thinking",
        &[
            r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"The test fails on auth.","signature":"x"},{"type":"text","text":"Running the tests."},{"type":"tool_use","id":"t1","name":"Bash","input":{"command":"npm test","description":"Run the tests"}}]}}"#,
            r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"","signature":"y"},{"type":"redacted_thinking","data":"z"}]}}"#,
        ],
    );
    let narrated = claude_events(&path, true).expect("parse with reasoning");
    let handed_off = claude_events(&path, false).expect("parse without reasoning");
    fs::remove_file(path).expect("remove fixture");

    let roles: Vec<&str> = narrated.iter().map(|event| event.role).collect();
    assert_eq!(roles, ["thinking", "assistant", "tool"]);
    assert_eq!(narrated[0].text, "The test fails on auth.");
    assert_eq!(
        narrated[2].tool,
        Some(ToolSummary {
            name: "Bash".into(),
            command: Some("npm test".into()),
            path: None,
            description: Some("Run the tests".into()),
        })
    );
    assert!(handed_off.iter().all(|event| event.role != "thinking"));
    assert_eq!(handed_off.len(), 2);
}

#[test]
fn reads_codex_reasoning_summaries_and_tool_calls() {
    let path = fixture(
        "codex-reasoning",
        &[
            r#"{"type":"response_item","payload":{"type":"reasoning","summary":[{"type":"summary_text","text":"**Checking the build**"}],"content":null,"encrypted_content":"abc"}}"#,
            r#"{"type":"response_item","payload":{"type":"reasoning","summary":[],"encrypted_content":"def"}}"#,
            r#"{"type":"response_item","payload":{"type":"function_call","name":"shell","call_id":"c1","arguments":"{\"command\":[\"bash\",\"-lc\",\"cargo test\"],\"workdir\":\"/w\"}"}}"#,
            r#"{"type":"response_item","payload":{"type":"custom_tool_call","name":"apply_patch","call_id":"c2","input":"*** Begin Patch\n*** Update File: src/auth.ts\n@@\n-a\n+b\n*** End Patch"}}"#,
            r#"{"type":"response_item","payload":{"type":"function_call","name":"exec_command","call_id":"c3","arguments":"{\"cmd\":\"ls -la\"}"}}"#,
        ],
    );
    let narrated = codex_events(&path, true).expect("parse with reasoning");
    let handed_off = codex_events(&path, false).expect("parse without reasoning");
    fs::remove_file(path).expect("remove fixture");

    let roles: Vec<&str> = narrated.iter().map(|event| event.role).collect();
    assert_eq!(roles, ["thinking", "tool", "tool", "tool"]);
    assert_eq!(narrated[0].text, "**Checking the build**");
    let tool = |index: usize| narrated[index].tool.clone().expect("tool summary");
    assert_eq!(tool(1).name, "shell");
    assert_eq!(tool(1).command.as_deref(), Some("cargo test"));
    assert_eq!(tool(2).name, "apply_patch");
    assert_eq!(tool(2).path.as_deref(), Some("src/auth.ts"));
    assert_eq!(tool(3).command.as_deref(), Some("ls -la"));
    assert_eq!(handed_off.len(), 3);
    assert!(handed_off.iter().all(|event| event.role != "thinking"));
}

#[test]
fn summarizes_tool_inputs_but_not_questions() {
    let summary = tool_summary("Edit", &serde_json::json!({ "file_path": "/a/b.ts" }));
    assert_eq!(summary.path.as_deref(), Some("/a/b.ts"));
    assert_eq!(summary.command, None);
    let path = fixture(
        "claude-question-tool",
        &[
            r#"{"type":"assistant","message":{"content":[{"type":"tool_use","id":"q","name":"AskUserQuestion","input":{"questions":[{"header":"Scope","question":"Which scope?","options":[{"label":"Focused"}]}]}}]}}"#,
        ],
    );
    let events = claude_events(&path, true).expect("parse question");
    fs::remove_file(path).expect("remove fixture");
    assert_eq!(events[0].role, "question");
    assert!(events[0].tool.is_none());
}
