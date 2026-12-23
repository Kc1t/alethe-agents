use super::*;

#[test]
fn a_new_chat_streams_both_ways_without_resume() {
    let args = claude_chat_args(
        Some("opus"),
        "acceptEdits",
        None,
        None,
        Some("high"),
        &["C:/cfg/alethe.json".to_string()],
    );
    assert!(args
        .windows(2)
        .any(|w| w == ["--input-format", "stream-json"]));
    assert!(args
        .windows(2)
        .any(|w| w == ["--output-format", "stream-json"]));
    assert!(args
        .windows(2)
        .any(|w| w == ["--permission-mode", "acceptEdits"]));
    assert!(args.windows(2).any(|w| w == ["--effort", "high"]));
    assert!(args
        .windows(2)
        .any(|w| w == ["--permission-prompt-tool", "stdio"]));
    assert!(args
        .windows(2)
        .any(|w| w == ["--mcp-config", "C:/cfg/alethe.json"]));
    assert!(args.windows(2).any(|w| w == ["--model", "opus"]));
    assert!(args.contains(&"--chrome".to_string()));
    assert!(args.contains(&"--replay-user-messages".to_string()));
    assert!(!args.contains(&"--resume".to_string()));
}

#[test]
fn a_reopened_chat_resumes_its_session() {
    let args = claude_chat_args(None, "plan", Some("7f3c2b1e-a91e"), None, None, &[]);
    assert!(args.windows(2).any(|w| w == ["--resume", "7f3c2b1e-a91e"]));
    assert!(!args.contains(&"--model".to_string()));
    assert!(!args.contains(&"--fork-session".to_string()));
}

#[test]
fn a_rewound_chat_forks_at_the_kept_message() {
    let args = claude_chat_args(
        None,
        "default",
        Some("7f3c2b1e-a91e"),
        Some("73b4bd31-c2d1"),
        None,
        &[],
    );
    assert!(args
        .windows(2)
        .any(|w| w == ["--resume-session-at", "73b4bd31-c2d1"]));
    assert!(args.contains(&"--fork-session".to_string()));
}

#[test]
fn history_keeps_only_the_main_conversation() {
    let dir = std::env::temp_dir().join(format!("alethe-chat-history-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("s.jsonl");
    fs::write(
        &path,
        [
            r#"{"type":"summary","summary":"x"}"#,
            r#"{"type":"user","message":{"role":"user","content":"hi"}}"#,
            r#"{"type":"assistant","isSidechain":true,"message":{"content":[]}}"#,
            "not json",
            r#"{"type":"assistant","message":{"content":[{"type":"text","text":"hello"}]}}"#,
        ]
        .join(
            "
",
        ),
    )
    .unwrap();
    let lines = read_history(&path).unwrap();
    let _ = fs::remove_dir_all(&dir);
    assert_eq!(lines.len(), 2);
    assert_eq!(lines[0]["type"], "user");
    assert_eq!(lines[1]["type"], "assistant");
}

#[test]
fn file_list_skips_dependency_folders_outside_git() {
    let root = std::env::temp_dir().join(format!("alethe-chat-files-{}", std::process::id()));
    let _ = fs::remove_dir_all(&root);
    fs::create_dir_all(root.join("src")).unwrap();
    fs::create_dir_all(root.join("node_modules").join("pkg")).unwrap();
    fs::write(root.join("src").join("main.ts"), "").unwrap();
    fs::write(root.join("node_modules").join("pkg").join("index.js"), "").unwrap();
    let mut files = Vec::new();
    walk_files(&root, &root, 0, &mut files);
    let _ = fs::remove_dir_all(&root);
    assert_eq!(files, vec!["src/main.ts".to_string()]);
}

#[test]
fn only_known_image_types_are_sent_as_images() {
    assert_eq!(image_mime(Path::new("shot.PNG")), Some("image/png"));
    assert_eq!(image_mime(Path::new("a.jpeg")), Some("image/jpeg"));
    assert_eq!(image_mime(Path::new("tauri-dev.log")), None);
}

#[test]
fn chat_ids_cannot_escape_the_scratch_folder() {
    assert!(valid_id("chat-1789_ab").is_ok());
    assert!(valid_id("../etc").is_err());
    assert!(valid_id("").is_err());
}
