use std::collections::{HashMap, VecDeque};
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Instant;
use tauri::AppHandle;

use crate::pty::scrollback::{ScrollbackBuffer, SCROLLBACK_RING_BYTES};
use crate::system::paths::{scrollback_dir, scrollback_path};

use super::stream::align_to_char_boundary;
use super::{SCROLLBACK_CAP_BYTES, SCROLLBACK_COMPACT_BYTES};

/// The scrollback file for `id`, cached in `buffer` until the active profile changes. The folder
/// is created when the path is resolved, so the writer does not have to on every append.
pub(crate) fn scrollback_target(
    app: &AppHandle,
    id: &str,
    buffer: &mut ScrollbackBuffer,
) -> Result<PathBuf, String> {
    let generation = crate::system::paths::profile_generation();
    if let Some(path) = &buffer.path {
        if buffer.path_generation == generation {
            return Ok(path.clone());
        }
    }
    let path = scrollback_path(app, id)?;
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    buffer.path = Some(path.clone());
    buffer.path_generation = generation;
    Ok(path)
}

pub(super) fn reset_scrollback_buffer(buffer: &mut ScrollbackBuffer) {
    buffer.data.clear();
    buffer.pending.clear();
    buffer.dirty = false;
    buffer.last_flush = Instant::now();
}

pub fn load_scrollback(app: &AppHandle, id: &str) -> Result<VecDeque<u8>, String> {
    let path = scrollback_path(app, id)?;
    Ok(read_file_tail(&path, SCROLLBACK_RING_BYTES)?.into())
}

/// The last `max_bytes` of `path`, read from a seek instead of loading the whole file (it can
/// reach twice the cap before compaction). A missing file reads as empty.
pub(super) fn read_file_tail(path: &Path, max_bytes: usize) -> Result<Vec<u8>, String> {
    let mut file = match fs::File::open(path) {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error.to_string()),
    };
    let len = file.metadata().map_err(|error| error.to_string())?.len();
    let start = len.saturating_sub(max_bytes as u64);
    file.seek(SeekFrom::Start(start))
        .map_err(|error| error.to_string())?;
    let mut bytes = Vec::with_capacity((len - start) as usize);
    file.read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    Ok(bytes)
}

/// Copies the last `max_bytes` of the in-memory scrollback through `as_slices`, without
/// `make_contiguous`, which moves the whole ring while the PTY's reader waits on the lock.
pub(crate) fn deque_tail(data: &VecDeque<u8>, max_bytes: usize) -> Vec<u8> {
    let skip = data.len().saturating_sub(max_bytes);
    let (front, back) = data.as_slices();
    let mut tail = Vec::with_capacity(data.len() - skip);
    if skip < front.len() {
        tail.extend_from_slice(&front[skip..]);
        tail.extend_from_slice(back);
    } else {
        tail.extend_from_slice(&back[skip - front.len()..]);
    }
    tail
}

/// Decodes a tail cut at an arbitrary byte, dropping a split character at its start.
pub(super) fn lossy_from_char_boundary(bytes: &[u8]) -> String {
    let start = align_to_char_boundary(bytes, 0);
    String::from_utf8_lossy(&bytes[start..]).into_owned()
}

pub(crate) enum ScrollbackWrite {
    Append {
        path: PathBuf,
        bytes: Vec<u8>,
    },

    Overwrite {
        path: PathBuf,
        bytes: Vec<u8>,
    },

    /// Drops queued appends and the open file of a scrollback that is about to be deleted.
    Forget {
        path: PathBuf,
    },

    Barrier(std::sync::mpsc::Sender<()>),
}

/// Bound of the writer's queue. Appends that do not fit stay in the PTY's pending buffer and go
/// with its next flush, so a slow disk holds memory per PTY instead of in an unbounded queue.
const SCROLLBACK_QUEUE_LEN: usize = 256;
/// Most messages taken from the queue in one pass; appends to one file within it are merged.
const SCROLLBACK_WRITE_BATCH: usize = 512;
/// Most scrollback files kept open at once; the least recently written one is closed past it.
pub(super) const MAX_OPEN_SCROLLBACKS: usize = 64;

/// Runs `write` and, only when the folder is missing (deleted while the PTY was running), creates
/// it and tries once more. The folder is normally created once, when the path is resolved.
fn with_scrollback_dir<T>(
    path: &Path,
    write: impl Fn() -> std::io::Result<T>,
) -> std::io::Result<T> {
    match write() {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            if let Some(parent) = path.parent() {
                fs::create_dir_all(parent)?;
            }
            write()
        }
        other => other,
    }
}

pub(super) fn scrollback_tmp_path(path: &Path) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_os_string();
    name.push(".tmp");
    path.with_file_name(name)
}

/// Writes `bytes` to a temporary file beside `path` and renames it over `path`, so a crash or a
/// full disk mid-write leaves the previous scrollback instead of a truncated one.
fn write_scrollback_atomically(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let tmp = scrollback_tmp_path(path);
    let result = with_scrollback_dir(path, || {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(bytes)?;
        file.sync_all()
    })
    .and_then(|_| fs::rename(&tmp, path));
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result
}

pub(super) struct OpenScrollback {
    file: fs::File,
    len: u64,
    last_used: u64,
}

/// The writer thread's state: one open append handle per scrollback file instead of reopening the
/// file for every flush.
#[derive(Default)]
pub(super) struct ScrollbackFiles {
    pub(super) open: HashMap<PathBuf, OpenScrollback>,
    clock: u64,
}

impl ScrollbackFiles {
    pub(super) fn append(&mut self, path: &Path, bytes: &[u8]) {
        self.clock += 1;
        if !self.open.contains_key(path) {
            let open = || fs::OpenOptions::new().create(true).append(true).open(path);
            let Ok(file) = with_scrollback_dir(path, open) else {
                return;
            };
            let len = file.metadata().map(|m| m.len()).unwrap_or(0);
            self.evict_if_full();
            self.open.insert(
                path.to_path_buf(),
                OpenScrollback {
                    file,
                    len,
                    last_used: 0,
                },
            );
        }
        let Some(entry) = self.open.get_mut(path) else {
            return;
        };
        entry.last_used = self.clock;
        if entry.file.write_all(bytes).is_err() {
            // Reopened on the next append, in case the file or its folder went away.
            self.open.remove(path);
            return;
        }
        entry.len += bytes.len() as u64;
        if entry.len > SCROLLBACK_COMPACT_BYTES {
            self.open.remove(path);
            compact_scrollback(path);
        }
    }

    fn overwrite(&mut self, path: &Path, bytes: &[u8]) {
        self.open.remove(path);
        let _ = write_scrollback_atomically(path, bytes);
    }

    fn close(&mut self, path: &Path) {
        self.open.remove(path);
    }

    fn evict_if_full(&mut self) {
        if self.open.len() < MAX_OPEN_SCROLLBACKS {
            return;
        }
        let oldest = self
            .open
            .iter()
            .min_by_key(|(_, entry)| entry.last_used)
            .map(|(path, _)| path.clone());
        if let Some(path) = oldest {
            self.open.remove(&path);
        }
    }

    /// Applies one pass of queued writes. Appends to the same file are merged into one write,
    /// and appends queued before an overwrite or a forget of their file are dropped, since the
    /// file ends up replaced or deleted anyway.
    pub(super) fn apply(&mut self, batch: Vec<ScrollbackWrite>) {
        let mut appends: Vec<(PathBuf, Vec<u8>)> = Vec::new();
        for write in batch {
            match write {
                ScrollbackWrite::Append { path, bytes } => {
                    match appends.iter_mut().find(|(queued, _)| *queued == path) {
                        Some((_, queued)) => queued.extend_from_slice(&bytes),
                        None => appends.push((path, bytes)),
                    }
                }
                ScrollbackWrite::Overwrite { path, bytes } => {
                    appends.retain(|(queued, _)| *queued != path);
                    self.overwrite(&path, &bytes);
                }
                ScrollbackWrite::Forget { path } => {
                    appends.retain(|(queued, _)| *queued != path);
                    self.close(&path);
                }
                ScrollbackWrite::Barrier(done) => {
                    self.flush_appends(&mut appends);
                    let _ = done.send(());
                }
            }
        }
        self.flush_appends(&mut appends);
    }

    fn flush_appends(&mut self, appends: &mut Vec<(PathBuf, Vec<u8>)>) {
        for (path, bytes) in appends.drain(..) {
            self.append(&path, &bytes);
        }
    }
}

/// Keeps the last `SCROLLBACK_CAP_BYTES` of a file that grew past the compaction size, reading
/// only that tail and replacing the file atomically.
pub(super) fn compact_scrollback(path: &Path) {
    let Ok(len) = fs::metadata(path).map(|m| m.len()) else {
        return;
    };
    if len <= SCROLLBACK_CAP_BYTES as u64 {
        return;
    }
    if let Ok(tail) = read_file_tail(path, SCROLLBACK_CAP_BYTES) {
        let _ = write_scrollback_atomically(path, &tail);
    }
}

pub(crate) fn scrollback_writer() -> &'static std::sync::mpsc::SyncSender<ScrollbackWrite> {
    static WRITER: std::sync::OnceLock<std::sync::mpsc::SyncSender<ScrollbackWrite>> =
        std::sync::OnceLock::new();
    WRITER.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::sync_channel::<ScrollbackWrite>(SCROLLBACK_QUEUE_LEN);
        thread::spawn(move || {
            let mut files = ScrollbackFiles::default();
            while let Ok(first) = rx.recv() {
                let mut batch = vec![first];
                while batch.len() < SCROLLBACK_WRITE_BATCH {
                    match rx.try_recv() {
                        Ok(write) => batch.push(write),
                        Err(_) => break,
                    }
                }
                files.apply(batch);
            }
        });
        tx
    })
}

pub(crate) fn wait_for_scrollback_writer() -> Result<(), String> {
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    scrollback_writer()
        .send(ScrollbackWrite::Barrier(done_tx))
        .map_err(|_| "scrollback writer unavailable".to_string())?;
    done_rx
        .recv_timeout(std::time::Duration::from_secs(3))
        .map_err(|_| "scrollback writer barrier timed out".to_string())
}

pub fn delete_scrollback(app: &AppHandle, id: &str) -> Result<(), String> {
    let path = scrollback_path(app, id)?;
    // Close the writer's handle and drop its queued appends first, so it neither keeps the file
    // open (Windows would hold the name) nor writes it back after the delete.
    if scrollback_writer()
        .send(ScrollbackWrite::Forget { path: path.clone() })
        .is_ok()
    {
        let _ = wait_for_scrollback_writer();
    }
    if path.exists() {
        fs::remove_file(path).map_err(|error| error.to_string())?;
    }
    let _ = scrollback_dir(app);
    Ok(())
}
