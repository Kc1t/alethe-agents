// Per-transcript running totals, read incrementally from append-only JSONL.

use std::collections::HashMap;
use std::fs;
use std::io::{BufRead, BufReader, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, PoisonError};

/// Transcripts whose totals stay cached. Past this, the least recently polled one is dropped, so
/// a HUD polling a few live sessions never rereads them because many old ones were opened once.
pub(super) const MAX_TRACKED_TRANSCRIPTS: usize = 256;

#[derive(Default)]
struct TranscriptTally<T> {
    offset: u64,
    totals: T,
    last_used: u64,
}

struct TallyEntries<T> {
    by_path: HashMap<PathBuf, TranscriptTally<T>>,
    clock: u64,
}

/// Totals per transcript path, with the offset reached so far.
pub(super) struct TallyCache<T> {
    entries: Mutex<TallyEntries<T>>,
}

impl<T> Default for TallyCache<T> {
    fn default() -> Self {
        Self {
            entries: Mutex::new(TallyEntries {
                by_path: HashMap::new(),
                clock: 0,
            }),
        }
    }
}

impl<T: Default + Clone> TallyCache<T> {
    /// Applies the lines written since the last call to the cached totals and returns them.
    /// Transcripts are append-only, so each poll only parses what was appended; a file that shrank
    /// is read again from the start.
    pub(super) fn tally(&self, path: &Path, apply: impl FnMut(&mut T, &str)) -> T {
        let mut tally = self.lock().by_path.remove(path).unwrap_or_default();
        read_appended_lines(path, &mut tally, apply);
        let totals = tally.totals.clone();
        let mut entries = self.lock();
        entries.clock += 1;
        tally.last_used = entries.clock;
        if entries.by_path.len() >= MAX_TRACKED_TRANSCRIPTS {
            evict_least_recent(&mut entries.by_path);
        }
        entries.by_path.insert(path.to_path_buf(), tally);
        totals
    }

    fn lock(&self) -> std::sync::MutexGuard<'_, TallyEntries<T>> {
        self.entries.lock().unwrap_or_else(PoisonError::into_inner)
    }

    #[cfg(test)]
    fn tracks(&self, path: &Path) -> bool {
        self.lock().by_path.contains_key(path)
    }
}

fn evict_least_recent<T>(by_path: &mut HashMap<PathBuf, TranscriptTally<T>>) {
    let oldest = by_path
        .iter()
        .min_by_key(|(_, tally)| tally.last_used)
        .map(|(path, _)| path.clone());
    if let Some(path) = oldest {
        by_path.remove(&path);
    }
}

fn read_appended_lines<T: Default>(
    path: &Path,
    tally: &mut TranscriptTally<T>,
    mut apply: impl FnMut(&mut T, &str),
) {
    let Ok(mut file) = fs::File::open(path) else {
        *tally = TranscriptTally::default();
        return;
    };
    let len = file.metadata().map(|meta| meta.len()).unwrap_or(0);
    if len < tally.offset {
        *tally = TranscriptTally::default();
    }
    if file.seek(SeekFrom::Start(tally.offset)).is_err() {
        return;
    }
    let mut reader = BufReader::new(file);
    let mut line = String::new();
    loop {
        line.clear();
        let Ok(read) = reader.read_line(&mut line) else {
            return;
        };
        if read == 0 || !line.ends_with('\n') {
            return;
        }
        tally.offset += read as u64;
        let trimmed = line.trim_end();
        if !trimmed.is_empty() {
            apply(&mut tally.totals, trimmed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{TallyCache, MAX_TRACKED_TRANSCRIPTS};
    use std::path::PathBuf;

    fn transcript(dir: &std::path::Path, index: usize) -> PathBuf {
        let path = dir.join(format!("t{index}.jsonl"));
        std::fs::write(&path, "1\n").unwrap();
        path
    }

    fn count_lines(total: &mut usize, _line: &str) {
        *total += 1;
    }

    #[test]
    fn a_full_cache_drops_the_least_recently_polled_transcript_only() {
        let dir = std::env::temp_dir().join(format!("alethe-tally-{}", nanoid::nanoid!(8)));
        std::fs::create_dir_all(&dir).unwrap();
        let cache: TallyCache<usize> = TallyCache::default();
        let paths: Vec<PathBuf> = (0..MAX_TRACKED_TRANSCRIPTS)
            .map(|index| transcript(&dir, index))
            .collect();
        for path in &paths {
            assert_eq!(cache.tally(path, count_lines), 1);
        }
        // Polling the first again makes the second the least recently used.
        cache.tally(&paths[0], count_lines);
        let extra = transcript(&dir, MAX_TRACKED_TRANSCRIPTS);
        cache.tally(&extra, count_lines);

        assert!(cache.tracks(&paths[0]));
        assert!(!cache.tracks(&paths[1]));
        assert!(cache.tracks(&paths[2]));
        assert!(cache.tracks(&extra));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
