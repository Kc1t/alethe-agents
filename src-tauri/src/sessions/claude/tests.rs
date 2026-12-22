use super::*;
use std::io::Cursor;

fn read_all(input: &str) -> Vec<String> {
    let mut reader = std::io::BufReader::new(Cursor::new(input.as_bytes().to_vec()));
    let mut buf = Vec::new();
    let mut lines = Vec::new();
    while read_capped_line(&mut reader, &mut buf).unwrap() {
        lines.push(String::from_utf8_lossy(&buf).to_string());
    }
    lines
}

#[test]
fn capped_line_reader_splits_on_newlines() {
    assert_eq!(read_all("a\nbb\n"), vec!["a", "bb"]);
    assert_eq!(read_all("a\nbb"), vec!["a", "bb"]);
}

#[test]
fn capped_line_reader_bounds_a_giant_line() {
    let giant = "x".repeat(MAX_LINE_BYTES * 3);
    let input = format!("{giant}\ntail\n");
    let lines = read_all(&input);
    assert_eq!(lines[0].len(), MAX_LINE_BYTES);
    assert_eq!(lines[1], "tail");
}

#[test]
fn record_header_reads_only_the_top_level_type() {
    let line =
        r#"{"parentUuid":null,"type":"user","message":{"content":[{"type":"text","text":"oi"}]}}"#;
    let header = serde_json::from_str::<RecordHeader>(line).unwrap();
    assert_eq!(header.entry_type.as_deref(), Some("user"));
    assert_eq!(first_text_block(line).as_deref(), Some("oi"));
}

#[cfg(unix)]
#[test]
fn finds_the_conversations_of_a_project_opened_through_a_link() {
    use crate::agents::provider_common::provider_scope_from;

    let home = std::env::temp_dir().join(format!("alethe-claude-link-{}", nanoid::nanoid!(8)));
    fs::create_dir(&home).expect("a temporary folder");
    let home = home.canonicalize().expect("where it really is");
    let (real, link) = (home.join("shop"), home.join("link"));
    fs::create_dir(&real).expect("a folder");
    std::os::unix::fs::symlink(&real, &link).expect("a link");
    let found = || {
        let cwd = link.to_str().expect("text");
        let segments = [".claude", "projects"];
        let scope = provider_scope_from(cwd, Some(&home), None, None, &segments);
        project_dirs_in(&scope.expect("a scope"))
    };
    assert!(found().is_empty());

    let projects = home.join(".claude/projects");
    let saved = projects.join(encode_cwd_for_claude(real.to_str().expect("text")));
    fs::create_dir_all(&saved).expect("a project folder");
    assert_eq!(found(), [saved]);
    let _ = fs::remove_dir_all(&home);
}
