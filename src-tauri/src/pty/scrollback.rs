//! A PTY's scrollback while it runs: a bounded in-memory tail of its output and the bytes waiting
//! for the writer thread in `pty.rs`, which keeps the full history on disk.

use std::collections::VecDeque;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::AppHandle;

use crate::pty::{scrollback_target, scrollback_writer, ScrollbackWrite};

/// Output kept in memory per PTY. Every reader takes at most 512 KB of it (the pane's replay and
/// remote viewers), and the full history (up to `SCROLLBACK_CAP_BYTES`) stays on disk, so a larger
/// ring only holds bytes nothing reads.
pub const SCROLLBACK_RING_BYTES: usize = 1024 * 1024;

/// Most output waiting for the writer per PTY. Past it, a stalled disk drops the oldest pending
/// bytes and the next flush rewrites the file from the ring instead.
pub const SCROLLBACK_PENDING_MAX_BYTES: usize = SCROLLBACK_RING_BYTES;

pub const SCROLLBACK_FLUSH_INTERVAL_MS: u128 = 250;

pub struct ScrollbackBuffer {
    pub data: VecDeque<u8>,
    pub last_flush: Instant,
    pub dirty: bool,

    pub pending: Vec<u8>,
    /// Pending bytes were dropped, so the file no longer matches what the PTY wrote: the next
    /// flush replaces it with the ring.
    pub rewrite_needed: bool,

    /// Scrollback file, resolved once at spawn and again only after a profile switch. Resolving
    /// it reads the profiles index, which is too costly to do on every flush.
    pub(crate) path: Option<PathBuf>,
    pub(crate) path_generation: u64,

    /// End of the output as a stream position (remote control v2): the restored scrollback plus
    /// every byte this PTY wrote since. Never goes back, even when the ring is cleared.
    pub(crate) written: u64,
    /// Identifies this PTY's stream; a later PTY gets a higher one.
    pub(crate) stream_epoch: u64,
    /// Set while a paired phone watches this terminal. Called under this lock, so output and
    /// size changes reach it in the order the PTY produced them.
    pub(crate) tap: Option<Arc<dyn OutputTap>>,
}

/// Receives a PTY's output as it is written (remote control v2).
pub(crate) trait OutputTap: Send + Sync {
    fn output(&self, epoch: u64, offset: u64, data: &[u8]);
    fn resized(&self, cols: u16, rows: u16);
}

/// A stream epoch above every earlier one: the spawn time in milliseconds, bumped on a tie.
fn next_stream_epoch() -> u64 {
    static LAST: AtomicU64 = AtomicU64::new(0);
    let now = crate::agents::provider_common::now_ms();
    let mut last = LAST.load(Ordering::Relaxed);
    loop {
        let next = now.max(last + 1);
        match LAST.compare_exchange_weak(last, next, Ordering::Relaxed, Ordering::Relaxed) {
            Ok(_) => return next,
            Err(seen) => last = seen,
        }
    }
}

impl ScrollbackBuffer {
    pub fn new(initial: VecDeque<u8>) -> Self {
        let written = initial.len() as u64;
        Self {
            data: initial,
            last_flush: Instant::now(),
            dirty: false,
            pending: Vec::new(),
            rewrite_needed: false,
            path: None,
            path_generation: 0,
            written,
            stream_epoch: next_stream_epoch(),
            tap: None,
        }
    }
}

/// Appends `bytes` to the ring, dropping the oldest bytes first so it never holds more than
/// `SCROLLBACK_RING_BYTES` and never has to grow past that to make room.
fn push_ring(ring: &mut VecDeque<u8>, bytes: &[u8]) {
    let bytes = &bytes[bytes.len().saturating_sub(SCROLLBACK_RING_BYTES)..];
    let excess = (ring.len() + bytes.len()).saturating_sub(SCROLLBACK_RING_BYTES);
    ring.drain(..excess.min(ring.len()));
    ring.extend(bytes);
}

/// Gives back what a ring allocated past its size. One loaded from disk is allocated to fit and
/// doubles on its first output; after one trim it stays at the ring size.
fn trim_ring_capacity(ring: &mut VecDeque<u8>) {
    if ring.capacity() > SCROLLBACK_RING_BYTES {
        ring.shrink_to(SCROLLBACK_RING_BYTES);
    }
}

/// Appends to the bytes waiting for the writer. Returns true when older bytes had to be dropped.
fn push_pending(pending: &mut Vec<u8>, bytes: &[u8]) -> bool {
    pending.extend_from_slice(bytes);
    let excess = pending.len().saturating_sub(SCROLLBACK_PENDING_MAX_BYTES);
    if excess == 0 {
        return false;
    }
    pending.drain(..excess);
    true
}

/// What the next flush sends: the ring when the file has to be rewritten, else the pending bytes.
fn take_flush(buffer: &mut ScrollbackBuffer, path: PathBuf) -> Option<ScrollbackWrite> {
    if buffer.rewrite_needed {
        buffer.pending.clear();
        let bytes = buffer.data.iter().copied().collect();
        return Some(ScrollbackWrite::Overwrite { path, bytes });
    }
    let bytes = std::mem::take(&mut buffer.pending);
    (!bytes.is_empty()).then_some(ScrollbackWrite::Append { path, bytes })
}

/// Puts back a write the full queue refused, for the next flush to send.
fn restore_flush(buffer: &mut ScrollbackBuffer, write: ScrollbackWrite) {
    if let ScrollbackWrite::Append { bytes, .. } = write {
        let mut bytes = bytes;
        bytes.append(&mut buffer.pending);
        buffer.pending = bytes;
    }
    buffer.dirty = true;
}

pub fn push_scrollback(
    app: &AppHandle,
    id: &str,
    scrollback: &Arc<Mutex<ScrollbackBuffer>>,
    data: &[u8],
) -> Result<(), String> {
    let mut buffer = scrollback
        .lock()
        .map_err(|_| "PTY scrollback lock poisoned".to_string())?;
    push_ring(&mut buffer.data, data);
    let offset = buffer.written;
    buffer.written += data.len() as u64;
    if let Some(tap) = &buffer.tap {
        tap.output(buffer.stream_epoch, offset, data);
    }
    if push_pending(&mut buffer.pending, data) {
        buffer.rewrite_needed = true;
    }
    buffer.dirty = true;

    if buffer.last_flush.elapsed().as_millis() < SCROLLBACK_FLUSH_INTERVAL_MS {
        return Ok(());
    }

    trim_ring_capacity(&mut buffer.data);
    buffer.last_flush = Instant::now();
    buffer.dirty = false;
    let path = scrollback_target(app, id, &mut buffer)?;
    let Some(write) = take_flush(&mut buffer, path) else {
        return Ok(());
    };
    // Never blocks the output loop: on a full queue the write waits for the next flush.
    match scrollback_writer().try_send(write) {
        Ok(()) => buffer.rewrite_needed = false,
        Err(std::sync::mpsc::TrySendError::Full(write)) => restore_flush(&mut buffer, write),
        Err(std::sync::mpsc::TrySendError::Disconnected(_)) => {}
    }
    Ok(())
}

/// Tells a watching phone that the PTY's size changed, in order with its output.
pub(crate) fn notify_resized(scrollback: &Mutex<ScrollbackBuffer>, cols: u16, rows: u16) {
    if let Ok(buffer) = scrollback.lock() {
        if let Some(tap) = &buffer.tap {
            tap.resized(cols.max(1), rows.max(1));
        }
    }
}

/// Sends what is still pending when the PTY ends. It appends, like every flush, so the file keeps
/// the history it holds beyond the ring.
pub fn flush_scrollback(
    app: &AppHandle,
    id: &str,
    scrollback: &Arc<Mutex<ScrollbackBuffer>>,
) -> Result<(), String> {
    let mut buffer = scrollback
        .lock()
        .map_err(|_| "PTY scrollback lock poisoned".to_string())?;
    if !buffer.dirty && !buffer.rewrite_needed {
        return Ok(());
    }
    buffer.last_flush = Instant::now();
    buffer.dirty = false;
    let path = scrollback_target(app, id, &mut buffer)?;
    let write = take_flush(&mut buffer, path);
    buffer.rewrite_needed = false;
    drop(buffer);

    if let Some(write) = write {
        let _ = scrollback_writer().send(write);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_ring_keeps_only_the_newest_bytes() {
        let mut ring = VecDeque::new();
        push_ring(&mut ring, &vec![b'a'; SCROLLBACK_RING_BYTES - 2]);
        push_ring(&mut ring, b"bcde");
        assert_eq!(ring.len(), SCROLLBACK_RING_BYTES);
        assert_eq!(
            ring.iter().rev().take(4).copied().collect::<Vec<_>>(),
            b"edcb"
        );
        assert_eq!(ring.front(), Some(&b'a'));
    }

    #[test]
    fn a_chunk_larger_than_the_ring_keeps_its_tail() {
        let mut ring = VecDeque::from(b"old".to_vec());
        let mut chunk = vec![b'x'; SCROLLBACK_RING_BYTES];
        chunk.extend_from_slice(b"end");
        push_ring(&mut ring, &chunk);
        assert_eq!(ring.len(), SCROLLBACK_RING_BYTES);
        assert_eq!(ring.back(), Some(&b'd'));
        assert!(!ring.contains(&b'o'));
    }

    #[test]
    fn a_full_ring_does_not_grow_past_its_size() {
        let mut ring = VecDeque::from(vec![b'x'; SCROLLBACK_RING_BYTES]);
        push_ring(&mut ring, &[b'y'; 64 * 1024]);
        trim_ring_capacity(&mut ring);
        for _ in 0..64 {
            push_ring(&mut ring, &[b'z'; 64 * 1024]);
        }
        assert!(ring.capacity() <= SCROLLBACK_RING_BYTES * 2);
        trim_ring_capacity(&mut ring);
        assert!(ring.capacity() <= SCROLLBACK_RING_BYTES + 64);
    }

    #[test]
    fn pending_past_its_cap_drops_the_oldest_bytes() {
        let mut pending = vec![b'a'; SCROLLBACK_PENDING_MAX_BYTES];
        assert!(push_pending(&mut pending, b"new"));
        assert_eq!(pending.len(), SCROLLBACK_PENDING_MAX_BYTES);
        assert!(pending.ends_with(b"new"));
        assert!(!push_pending(&mut Vec::new(), b"small"));
    }

    #[test]
    fn a_dropped_pending_turns_the_next_flush_into_a_rewrite_of_the_ring() {
        let mut buffer = ScrollbackBuffer::new(VecDeque::from(b"ring".to_vec()));
        buffer.pending = b"tail".to_vec();
        buffer.rewrite_needed = true;
        match take_flush(&mut buffer, PathBuf::from("x.bin")) {
            Some(ScrollbackWrite::Overwrite { bytes, .. }) => assert_eq!(bytes, b"ring"),
            _ => panic!("expected an overwrite"),
        }
        assert!(buffer.pending.is_empty());
    }

    #[test]
    fn a_refused_append_goes_back_ahead_of_newer_output() {
        let mut buffer = ScrollbackBuffer::new(VecDeque::new());
        buffer.pending = b"one".to_vec();
        let write = take_flush(&mut buffer, PathBuf::from("x.bin")).unwrap();
        buffer.pending.extend_from_slice(b"two");
        restore_flush(&mut buffer, write);
        assert_eq!(buffer.pending, b"onetwo");
        assert!(buffer.dirty);
    }
}
