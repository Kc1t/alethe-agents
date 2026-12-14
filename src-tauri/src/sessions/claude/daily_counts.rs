// Claude messages per UTC day, for the activity heatmap, read incrementally per transcript.

use serde::Deserialize;
use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex, PoisonError};
use std::time::SystemTime;

/// Transcripts whose counts stay cached; past this the cache starts over.
const MAX_CACHED_TRANSCRIPTS: usize = 4096;
const READ_BUFFER_BYTES: usize = 64 * 1024;
/// "2026-05-10T14:23:45.123Z": the first ten characters are the UTC date.
const DATE_LEN: usize = 10;

type DailyCounts = HashMap<String, usize>;

#[derive(Deserialize)]
struct ActivityRecord {
    #[serde(rename = "type", default)]
    entry_type: Option<String>,
    #[serde(default)]
    timestamp: Option<String>,
}

/// What a scan of one transcript counted, and where it stopped. Transcripts are append-only, so
/// the next scan of a grown file starts at `offset` instead of byte 0.
#[derive(Default)]
struct DailyCountScan {
    /// Counts of the complete lines before `offset`.
    counts: DailyCounts,
    /// End of the last complete line read.
    offset: u64,
    /// The counts with a last line that had no newline yet. It is counted in the answer but read
    /// again next time, since it may still be being written.
    with_tail: Option<DailyCounts>,
    /// File state at the last scan, for the no-change fast path.
    len: u64,
    modified: Option<SystemTime>,
}

impl DailyCountScan {
    fn answer(&self) -> &DailyCounts {
        self.with_tail.as_ref().unwrap_or(&self.counts)
    }

    fn is_current(&self, metadata: &fs::Metadata) -> bool {
        self.modified.is_some()
            && self.len == metadata.len()
            && self.modified == metadata.modified().ok()
    }
}

static SCANS: LazyLock<Mutex<HashMap<PathBuf, DailyCountScan>>> = LazyLock::new(Mutex::default);

fn scans() -> std::sync::MutexGuard<'static, HashMap<PathBuf, DailyCountScan>> {
    SCANS.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Adds the user and assistant messages of the transcript at `path`, per UTC day, to `counts`.
pub(super) fn count_messages_per_day(path: &Path, counts: &mut DailyCounts) {
    let Ok(metadata) = fs::metadata(path) else {
        return;
    };
    let cached = {
        let mut scans = scans();
        if let Some(scan) = scans.get(path).filter(|scan| scan.is_current(&metadata)) {
            merge_daily_counts(counts, scan.answer());
            return;
        }
        scans.remove(path)
    };
    let Some(scan) = scan_from(path, &metadata, cached.unwrap_or_default()) else {
        return;
    };
    merge_daily_counts(counts, scan.answer());
    let mut scans = scans();
    if scans.len() >= MAX_CACHED_TRANSCRIPTS {
        scans.clear();
    }
    scans.insert(path.to_path_buf(), scan);
}

/// Reads the lines written since `scan.offset`, or the whole file when it shrank.
fn scan_from(
    path: &Path,
    metadata: &fs::Metadata,
    mut scan: DailyCountScan,
) -> Option<DailyCountScan> {
    if scan.offset > metadata.len() {
        scan = DailyCountScan::default();
    }
    scan.with_tail = None;
    let mut file = fs::File::open(path).ok()?;
    if file.seek(SeekFrom::Start(scan.offset)).is_err() {
        scan = DailyCountScan::default();
        file.seek(SeekFrom::Start(0)).ok()?;
    }
    let mut reader = BufReader::with_capacity(READ_BUFFER_BYTES, file);
    let mut line: Vec<u8> = Vec::new();
    loop {
        line.clear();
        let read = match reader.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => break,
            Ok(read) => read,
        };
        if line.last() != Some(&b'\n') {
            let mut with_tail = scan.counts.clone();
            count_line(&line, &mut with_tail);
            scan.with_tail = Some(with_tail);
            break;
        }
        scan.offset += read as u64;
        count_line(&line, &mut scan.counts);
    }
    scan.len = metadata.len();
    scan.modified = metadata.modified().ok();
    Some(scan)
}

fn count_line(line: &[u8], counts: &mut DailyCounts) {
    if line.iter().all(u8::is_ascii_whitespace) {
        return;
    }
    let Ok(record) = serde_json::from_slice::<ActivityRecord>(line) else {
        return;
    };
    let entry_type = record.entry_type.as_deref().unwrap_or("");
    if entry_type != "user" && entry_type != "assistant" {
        return;
    }
    let Some(date) = record.timestamp.as_deref().and_then(|t| t.get(..DATE_LEN)) else {
        return;
    };
    if date.as_bytes().get(4) != Some(&b'-') || date.as_bytes().get(7) != Some(&b'-') {
        return;
    }
    *counts.entry(date.to_string()).or_insert(0) += 1;
}

fn merge_daily_counts(counts: &mut DailyCounts, file_counts: &DailyCounts) {
    for (date, count) in file_counts {
        *counts.entry(date.clone()).or_insert(0) += count;
    }
}

#[cfg(test)]
mod tests {
    use super::{count_messages_per_day, DailyCounts};
    use std::io::Write;
    use std::path::{Path, PathBuf};

    const USER_MAY_10: &str =
        r#"{"type":"user","timestamp":"2026-05-10T14:23:45.123Z","message":{"content":"hi"}}"#;
    const ASSISTANT_MAY_11: &str =
        r#"{"type":"assistant","timestamp":"2026-05-11T00:00:01.000Z","message":{}}"#;
    const SUMMARY: &str = r#"{"type":"summary","timestamp":"2026-05-10T15:00:00.000Z"}"#;

    fn transcript(text: &str) -> PathBuf {
        let path = std::env::temp_dir().join(format!("alethe-daily-{}.jsonl", nanoid::nanoid!(8)));
        std::fs::write(&path, text).unwrap();
        path
    }

    fn append(path: &Path, text: &str) {
        let mut file = std::fs::OpenOptions::new().append(true).open(path).unwrap();
        file.write_all(text.as_bytes()).unwrap();
    }

    fn counts(path: &Path) -> DailyCounts {
        let mut counts = DailyCounts::new();
        count_messages_per_day(path, &mut counts);
        counts
    }

    #[test]
    fn a_grown_transcript_is_read_from_where_the_last_scan_stopped() {
        let path = transcript(&format!("{USER_MAY_10}\n{SUMMARY}\n"));
        assert_eq!(counts(&path)["2026-05-10"], 1);

        // Rewriting what was already read, at the same length, is not seen again: only the
        // appended line is parsed.
        let rewritten = USER_MAY_10.replace("user", "xxxx");
        std::fs::write(&path, format!("{rewritten}\n{SUMMARY}\n")).unwrap();
        append(&path, &format!("{ASSISTANT_MAY_11}\n"));
        let grown = counts(&path);
        std::fs::remove_file(&path).unwrap();

        assert_eq!(grown["2026-05-10"], 1);
        assert_eq!(grown["2026-05-11"], 1);
    }

    #[test]
    fn a_line_still_being_written_counts_once_it_ends() {
        let path = transcript(&format!("{USER_MAY_10}\n{ASSISTANT_MAY_11}"));
        assert_eq!(counts(&path)["2026-05-11"], 1);
        assert_eq!(counts(&path)["2026-05-11"], 1);
        append(&path, "\n");
        let done = counts(&path);
        std::fs::remove_file(&path).unwrap();

        assert_eq!(done["2026-05-10"], 1);
        assert_eq!(done["2026-05-11"], 1);
    }

    #[test]
    fn a_transcript_that_shrank_is_counted_again_from_the_start() {
        let path = transcript(&format!("{USER_MAY_10}\n{USER_MAY_10}\n"));
        assert_eq!(counts(&path)["2026-05-10"], 2);
        std::fs::write(&path, format!("{ASSISTANT_MAY_11}\n")).unwrap();
        let shrunk = counts(&path);
        std::fs::remove_file(&path).unwrap();

        assert_eq!(shrunk.get("2026-05-10"), None);
        assert_eq!(shrunk["2026-05-11"], 1);
    }
}
