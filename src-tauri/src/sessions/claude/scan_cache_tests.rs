use super::{cached_scan, scan_session};
use std::fs;
use std::io::Write;
use std::path::PathBuf;

const USER: &str = r#"{"type":"user","message":{"content":"fix the build"}}"#;
const ASSISTANT: &str = r#"{"type":"assistant","message":{"content":"done"}}"#;
const TITLE: &str = r#"{"type":"ai-title","aiTitle":"Fix the build"}"#;

fn transcript(name: &str, lines: &[&str]) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-scan-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join(format!("{name}.jsonl"));
    let body: String = lines.iter().map(|line| format!("{line}\n")).collect();
    fs::write(&path, body).unwrap();
    path
}

fn append(path: &PathBuf, text: &str) {
    let mut file = fs::OpenOptions::new().append(true).open(path).unwrap();
    file.write_all(text.as_bytes()).unwrap();
}

fn scan(path: &PathBuf, until_title: bool) -> super::SessionScan {
    scan_session(path, &fs::metadata(path).unwrap(), until_title).unwrap()
}

#[test]
fn a_grown_transcript_is_read_from_where_the_last_scan_stopped() {
    let path = transcript("grown", &[USER, ASSISTANT]);
    let first = scan(&path, false);
    assert_eq!(first.message_count, 2);
    assert_eq!(first.first_user_prompt.as_deref(), Some("fix the build"));
    assert_eq!(first.offset, fs::metadata(&path).unwrap().len());

    append(&path, &format!("{TITLE}\n{ASSISTANT}\n"));
    let second = scan(&path, false);
    assert_eq!(second.message_count, 3);
    assert_eq!(second.title.as_deref(), Some("Fix the build"));
    assert_eq!(second.offset, fs::metadata(&path).unwrap().len());
}

#[test]
fn a_line_still_being_written_counts_but_is_read_again_later() {
    let path = transcript("partial", &[USER]);
    append(&path, ASSISTANT);
    let partial = scan(&path, false);
    assert_eq!(partial.message_count, 2);
    let cached = cached_scan(&path).unwrap();
    assert_eq!(cached.message_count, 1);
    assert!(cached.offset < fs::metadata(&path).unwrap().len());

    append(&path, "\n");
    let finished = scan(&path, false);
    assert_eq!(finished.message_count, 2);
    assert_eq!(finished.offset, fs::metadata(&path).unwrap().len());
}

#[test]
fn a_title_lookup_stops_at_the_title_and_a_full_scan_picks_up_from_there() {
    let path = transcript("title-first", &[TITLE, USER, ASSISTANT, USER]);
    let title_only = scan(&path, true);
    assert_eq!(title_only.title.as_deref(), Some("Fix the build"));
    assert_eq!(title_only.message_count, 0);
    assert_eq!(title_only.offset, TITLE.len() as u64 + 1);

    let full = scan(&path, false);
    assert_eq!(full.message_count, 3);
    assert_eq!(full.title.as_deref(), Some("Fix the build"));
}

#[test]
fn a_transcript_that_shrank_is_scanned_again_from_the_start() {
    let path = transcript("shrank", &[USER, ASSISTANT, ASSISTANT]);
    assert_eq!(scan(&path, false).message_count, 3);
    fs::write(&path, format!("{USER}\n")).unwrap();
    assert_eq!(scan(&path, false).message_count, 1);
}
