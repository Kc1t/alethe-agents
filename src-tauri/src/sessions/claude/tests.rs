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

const AI_TITLE: &str = r#"{"type":"ai-title","aiTitle":"Generated name"}"#;
const USER_LINE: &str = r#"{"type":"user","message":{"content":"first prompt"}}"#;

fn custom_title(name: &str) -> String {
    format!(r#"{{"type":"custom-title","customTitle":"{name}","sessionId":"abc"}}"#)
}

fn scan_lines(lines: &[&str]) -> SessionScan {
    let mut scan = SessionScan::default();
    for line in lines {
        scan.read_line(line);
    }
    scan
}

#[test]
fn record_header_reads_a_custom_title() {
    let header = serde_json::from_str::<RecordHeader>(&custom_title("Mine")).unwrap();
    assert_eq!(header.entry_type.as_deref(), Some("custom-title"));
    assert_eq!(header.custom_title.as_deref(), Some("Mine"));
}

#[test]
fn a_custom_title_names_the_session() {
    let named = custom_title("Checkout flow");
    let scan = scan_lines(&[USER_LINE, &named]);
    assert_eq!(scan.title.as_deref(), Some("Checkout flow"));
    assert_eq!(scan.first_user_prompt.as_deref(), Some("first prompt"));
}

#[test]
fn a_custom_title_beats_a_generated_one_in_either_order() {
    let named = custom_title("Mine");
    assert_eq!(
        scan_lines(&[AI_TITLE, &named]).title.as_deref(),
        Some("Mine")
    );
    assert_eq!(
        scan_lines(&[&named, AI_TITLE]).title.as_deref(),
        Some("Mine")
    );
}

#[test]
fn the_last_custom_title_wins() {
    let old = custom_title("Old name");
    let new = custom_title("New name");
    assert_eq!(
        scan_lines(&[&old, USER_LINE, &new, AI_TITLE])
            .title
            .as_deref(),
        Some("New name")
    );
}

#[test]
fn a_blank_custom_title_keeps_the_previous_name() {
    let named = custom_title("Kept");
    let blank = custom_title("   ");
    assert_eq!(scan_lines(&[&named, &blank]).title.as_deref(), Some("Kept"));
}

fn temp_transcript(name: &str, body: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-custom-title-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join(format!("{name}.jsonl"));
    fs::write(&path, body).unwrap();
    path
}

fn scan_file(path: &PathBuf, until_title: bool) -> SessionScan {
    scan_session(path, &fs::metadata(path).unwrap(), until_title).unwrap()
}

#[test]
fn a_rename_appended_later_is_picked_up_by_the_incremental_scan() {
    let old = custom_title("Old name");
    let path = temp_transcript("renamed", &format!("{USER_LINE}\n{old}\n"));
    assert_eq!(scan_file(&path, false).title.as_deref(), Some("Old name"));

    let new = custom_title("New name");
    let mut file = fs::OpenOptions::new().append(true).open(&path).unwrap();
    std::io::Write::write_all(&mut file, format!("{new}\n").as_bytes()).unwrap();
    drop(file);

    let rescanned = scan_file(&path, false);
    assert_eq!(rescanned.title.as_deref(), Some("New name"));
    assert_eq!(rescanned.offset, fs::metadata(&path).unwrap().len());
}

#[test]
fn a_title_lookup_stops_at_the_first_custom_title_and_a_full_scan_takes_the_last() {
    let old = custom_title("Old name");
    let new = custom_title("New name");
    let path = temp_transcript(
        "lookup-then-full",
        &format!("{old}\n{USER_LINE}\n{new}\n{USER_LINE}\n"),
    );
    let lookup = scan_file(&path, true);
    assert_eq!(lookup.title.as_deref(), Some("Old name"));
    assert_eq!(lookup.offset, old.len() as u64 + 1);

    let full = scan_file(&path, false);
    assert_eq!(full.title.as_deref(), Some("New name"));
    assert_eq!(full.message_count, 2);
    assert_eq!(scan_file(&path, true).title.as_deref(), Some("New name"));
}
