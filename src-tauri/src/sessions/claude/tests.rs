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
