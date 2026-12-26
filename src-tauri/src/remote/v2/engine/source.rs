//! A session's transcript: found through the desktop, read from its tail once, then only for the
//! bytes appended since. Reading takes the transcript's own lock; mapping the lines happens
//! under the engine lock, after.

use std::io;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};

use crate::remote::v2::desktop::{AgentKind, AgentTab, Desktop};
use crate::remote::v2::timeline::Timeline;
use crate::remote::v2::transcript::{Format, Mapper, Outcome, Tail};

/// Read passes per call (each at most 4 MiB), so a burst is spread over a few wake-ups.
const MAX_PASSES: usize = 4;
/// Calls while loading a transcript, so one that grows nonstop still loads.
const MAX_LOAD_ROUNDS: usize = 16;

pub(super) struct Feed {
    pub(super) path: PathBuf,
    tail: Mutex<Tail>,
}

pub(super) struct Source {
    pub(super) feed: Arc<Feed>,
    pub(super) mapper: Mapper,
}

/// A transcript read from its tail into a fresh timeline.
pub(super) struct Loaded {
    pub(super) source: Source,
    pub(super) timeline: Timeline,
    pub(super) history_from: u64,
    pub(super) read_to: u64,
}

pub(super) enum Read {
    Nothing,
    Lines {
        lines: Vec<(u64, Vec<u8>)>,
        read_to: u64,
    },
    /// The file is shorter than what was read: it was replaced.
    Replaced,
}

pub(super) fn format_of(agent: AgentKind) -> Format {
    match agent {
        AgentKind::Claude => Format::Claude,
        AgentKind::Codex => Format::Codex,
    }
}

/// Finds the tab's transcript and reads its tail. `None` while there is none.
pub(super) fn load(desktop: &dyn Desktop, tab: &AgentTab) -> Option<Loaded> {
    let found = desktop.transcript(tab)?;
    // File events carry canonical paths (macOS, Windows), so feeds use them too.
    let path = std::fs::canonicalize(&found).unwrap_or(found);
    let tail = Tail::open(&path).ok()?;
    let feed = Arc::new(Feed {
        path,
        tail: Mutex::new(tail),
    });
    let mut mapper = Mapper::new(format_of(tab.agent), &tab.cwd);
    let mut timeline = Timeline::default();
    let mut ignored = Vec::new();
    let mut read_to = 0;
    for _ in 0..MAX_LOAD_ROUNDS {
        match read_new(&feed).ok()? {
            Read::Lines {
                lines,
                read_to: end,
            } => {
                for (offset, line) in &lines {
                    mapper.apply(&mut timeline, *offset, line, &mut ignored);
                    ignored.clear();
                }
                read_to = end;
            }
            Read::Nothing => break,
            Read::Replaced => return None,
        }
    }
    let mut history_from = feed.lock_tail().loaded_from();
    let before = timeline.len();
    timeline.trim();
    if timeline.len() < before {
        history_from = timeline.first_offset().unwrap_or(history_from);
    }
    timeline.has_older = history_from > 0;
    Some(Loaded {
        source: Source { feed, mapper },
        timeline,
        history_from,
        read_to,
    })
}

impl Feed {
    fn lock_tail(&self) -> std::sync::MutexGuard<'_, Tail> {
        self.tail
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// Reads what was appended since the last call.
pub(super) fn read_new(feed: &Feed) -> io::Result<Read> {
    let mut tail = feed.lock_tail();
    let mut lines = Vec::new();
    for _ in 0..MAX_PASSES {
        match tail.read_new(|offset, line| lines.push((offset, line.to_vec())))? {
            Outcome::Replaced => return Ok(Read::Replaced),
            Outcome::More => continue,
            Outcome::Read | Outcome::Unchanged => break,
        }
    }
    if lines.is_empty() {
        return Ok(Read::Nothing);
    }
    Ok(Read::Lines {
        lines,
        read_to: tail.read_to(),
    })
}

/// Maps lines read from an older part of a transcript into a timeline of their own. Steps
/// still running there ended long ago.
pub(super) fn history(format: Format, cwd: &str, lines: &[(u64, Vec<u8>)]) -> Timeline {
    let mut mapper = Mapper::new(format, cwd);
    let mut timeline = Timeline::default();
    let mut ignored = Vec::new();
    for (offset, line) in lines {
        mapper.apply(&mut timeline, *offset, line, &mut ignored);
        ignored.clear();
    }
    timeline.close_history();
    timeline
}
