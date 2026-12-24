//! Agent transcripts (Claude Code and Codex JSONL) read incrementally: the tail once, then only
//! the bytes appended since, and older parts only when a phone pages back. Each complete line is
//! handed to the format's mapper, which turns it into timeline items.

pub(crate) mod claude;
pub(crate) mod codex;
mod tools;

use std::collections::HashMap;
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};

use alethe_proto::model::TimelineChange;

use super::timeline::Timeline;

/// Bytes read from the end of a transcript when a session is first loaded.
pub(crate) const INITIAL_TAIL_BYTES: u64 = 512 * 1024;
/// Bytes read per step when a phone pages back past what is in memory.
pub(crate) const OLDER_CHUNK_BYTES: u64 = 512 * 1024;
/// Most bytes read in one pass, so a burst never stalls the worker.
const MAX_READ_PER_PASS: u64 = 4 * 1024 * 1024;
/// Longer lines (a huge tool result) are skipped rather than buffered.
pub(crate) const MAX_LINE_BYTES: usize = 4 * 1024 * 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(crate) enum Format {
    Claude,
    Codex,
}

/// What one read pass found.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum Outcome {
    Unchanged,
    Read,
    /// More bytes wait; read again.
    More,
    /// The file is shorter than what was read: it was replaced.
    Replaced,
}

/// A transcript file read from a byte offset on.
pub(crate) struct Tail {
    path: PathBuf,
    /// Next byte to read.
    read_to: u64,
    /// Start of the oldest line read so far.
    loaded_from: u64,
    /// Bytes before the first line break are part of a line that started earlier.
    align: bool,
    partial: Vec<u8>,
    partial_at: u64,
    /// The current line is longer than [`MAX_LINE_BYTES`]; its rest is skipped.
    skipping: bool,
}

impl Tail {
    /// Prepares to read the last [`INITIAL_TAIL_BYTES`] of `path`.
    pub(crate) fn open(path: &Path) -> io::Result<Tail> {
        let len = std::fs::metadata(path)?.len();
        let start = len.saturating_sub(INITIAL_TAIL_BYTES);
        // One byte early: a line break there means `start` begins a whole line.
        let from = start.saturating_sub(1);
        Ok(Tail {
            path: path.to_path_buf(),
            read_to: from,
            loaded_from: start,
            align: start > 0,
            partial: Vec::new(),
            partial_at: from,
            skipping: false,
        })
    }

    pub(crate) fn path(&self) -> &Path {
        &self.path
    }

    /// Whether the file has lines before the oldest one read.
    pub(crate) fn has_older(&self) -> bool {
        self.loaded_from > 0
    }

    pub(crate) fn loaded_from(&self) -> u64 {
        self.loaded_from
    }

    pub(crate) fn read_to(&self) -> u64 {
        self.read_to
    }

    /// Reads what was appended since the last pass and hands each complete line to `each` with
    /// the offset it starts at.
    pub(crate) fn read_new(&mut self, mut each: impl FnMut(u64, &[u8])) -> io::Result<Outcome> {
        let mut file = File::open(&self.path)?;
        let len = file.metadata()?.len();
        if len < self.read_to {
            return Ok(Outcome::Replaced);
        }
        if len == self.read_to {
            return Ok(Outcome::Unchanged);
        }
        let end = len.min(self.read_to + MAX_READ_PER_PASS);
        file.seek(SeekFrom::Start(self.read_to))?;
        let mut chunk = Vec::with_capacity((end - self.read_to) as usize);
        file.take(end - self.read_to).read_to_end(&mut chunk)?;
        let base = self.read_to;
        self.read_to = base + chunk.len() as u64;
        let mut position = 0;
        if self.align {
            match memchr::memchr(b'\n', &chunk) {
                Some(newline) => {
                    position = newline + 1;
                    self.align = false;
                    self.loaded_from = base + position as u64;
                }
                None => return Ok(self.outcome(len)),
            }
        }
        while let Some(found) = memchr::memchr(b'\n', &chunk[position..]) {
            let line_end = position + found;
            let line = &chunk[position..line_end];
            if self.skipping {
                self.skipping = false;
                self.partial.clear();
            } else if self.partial.is_empty() {
                each(base + position as u64, line);
            } else if self.partial.len() + line.len() <= MAX_LINE_BYTES {
                self.partial.extend_from_slice(line);
                let whole = std::mem::take(&mut self.partial);
                each(self.partial_at, &whole);
            } else {
                self.partial.clear();
            }
            position = line_end + 1;
        }
        let rest = &chunk[position..];
        if !rest.is_empty() && !self.skipping {
            if self.partial.is_empty() {
                self.partial_at = base + position as u64;
            }
            if self.partial.len() + rest.len() > MAX_LINE_BYTES {
                self.partial = Vec::new();
                self.skipping = true;
            } else {
                self.partial.extend_from_slice(rest);
            }
        }
        Ok(self.outcome(len))
    }

    fn outcome(&self, len: u64) -> Outcome {
        if self.read_to < len {
            Outcome::More
        } else {
            Outcome::Read
        }
    }

    /// Reads the lines just before the oldest one read so far, oldest first, and moves the start
    /// back. Returns `false` when the start of the file was already reached.
    pub(crate) fn read_older(&mut self, mut each: impl FnMut(u64, &[u8])) -> io::Result<bool> {
        if self.loaded_from == 0 {
            return Ok(false);
        }
        let end = self.loaded_from;
        let mut span = OLDER_CHUNK_BYTES;
        let mut file = File::open(&self.path)?;
        loop {
            let start = end.saturating_sub(span);
            // One byte early, as in `open`.
            let from = start.saturating_sub(1);
            file.seek(SeekFrom::Start(from))?;
            let mut chunk = Vec::with_capacity((end - from) as usize);
            (&mut file).take(end - from).read_to_end(&mut chunk)?;
            let first = if start == 0 {
                Some(0)
            } else {
                memchr::memchr(b'\n', &chunk).map(|newline| newline + 1)
            };
            let Some(first) = first else {
                // One line longer than the span: widen it, up to the line limit.
                if span as usize >= MAX_LINE_BYTES {
                    self.loaded_from = start;
                    return Ok(true);
                }
                span *= 2;
                continue;
            };
            let mut position = first;
            while position < chunk.len() {
                let line_end = memchr::memchr(b'\n', &chunk[position..])
                    .map(|found| position + found)
                    .unwrap_or(chunk.len());
                each(from + position as u64, &chunk[position..line_end]);
                position = line_end + 1;
            }
            self.loaded_from = from + first as u64;
            return Ok(true);
        }
    }
}

/// A tool call the mapper still waits a result for.
#[derive(Clone, Debug)]
pub(crate) enum PendingTool {
    /// A call that edits `path`; its result carries the diff.
    Edit { path: String },
    /// A question set; its result carries the answers.
    Question,
    Other,
}

/// Turns transcript lines into timeline changes for one session.
pub(crate) struct Mapper {
    pub(crate) format: Format,
    /// The session's folder, for relative paths in titles.
    pub(crate) cwd: String,
    pending: HashMap<String, PendingTool>,
}

/// Calls still waiting past this are forgotten (their steps settle when the turn ends).
const MAX_PENDING_TOOLS: usize = 512;

impl Mapper {
    pub(crate) fn new(format: Format, cwd: &str) -> Mapper {
        Mapper {
            format,
            cwd: cwd.to_owned(),
            pending: HashMap::new(),
        }
    }

    pub(crate) fn apply(
        &mut self,
        timeline: &mut Timeline,
        offset: u64,
        line: &[u8],
        out: &mut Vec<TimelineChange>,
    ) {
        if line.iter().all(u8::is_ascii_whitespace) {
            return;
        }
        match self.format {
            Format::Claude => claude::apply(self, timeline, offset, line, out),
            Format::Codex => codex::apply(self, timeline, offset, line, out),
        }
    }

    fn remember(&mut self, call: &str, tool: PendingTool) {
        if self.pending.len() >= MAX_PENDING_TOOLS {
            self.pending.clear();
        }
        self.pending.insert(call.to_owned(), tool);
    }

    fn take(&mut self, call: &str) -> Option<PendingTool> {
        self.pending.remove(call)
    }
}

/// Epoch milliseconds of an RFC 3339 timestamp.
pub(crate) fn parse_time(text: &str) -> Option<u64> {
    let time = chrono::DateTime::parse_from_rfc3339(text).ok()?;
    u64::try_from(time.timestamp_millis()).ok()
}

#[cfg(test)]
mod tests;
