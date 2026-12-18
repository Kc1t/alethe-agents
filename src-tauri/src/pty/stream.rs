use std::time::{Duration, Instant};

pub(super) fn env_preview(value: &str, max_chars: usize) -> String {
    value.chars().take(max_chars).collect()
}

/// `from_utf8_lossy` seguinte.
pub(crate) fn align_to_char_boundary(slice: &[u8], start: usize) -> usize {
    let mut start = start.min(slice.len());
    while start < slice.len() && (slice[start] & 0xC0) == 0x80 {
        start += 1;
    }
    start
}

pub(super) fn pty_debug_enabled() -> bool {
    std::env::var("ALETHE_PTY_DEBUG").as_deref() == Ok("1")
}

/// The most a `pty://activity` event carries; each one is a script run on the UI thread. A hidden
/// pane is not drawn: its listeners (completion monitor, resume-error check) only need recent
/// output, and the screen is rebuilt from the replay or the scrollback when it is shown again.
pub(super) const ACTIVITY_TAIL_BYTES: usize = 4 * 1024;

/// Appends `text` to the pending activity payload and keeps only its last `cap` bytes, cut at a
/// character boundary.
pub(super) fn push_activity_tail(pending: &mut String, text: &str, cap: usize) {
    if text.len() >= cap {
        pending.clear();
        let start = align_to_char_boundary(text.as_bytes(), text.len() - cap);
        pending.push_str(&text[start..]);
        return;
    }
    pending.push_str(text);
    if pending.len() > cap {
        let start = align_to_char_boundary(pending.as_bytes(), pending.len() - cap);
        pending.drain(..start);
    }
}

/// Window used to coalesce PTY output into one event, and the most one event carries.
pub(super) const PTY_BATCH_WINDOW: Duration = Duration::from_millis(16);
pub(super) const PTY_BATCH_MAX_BYTES: usize = 64 * 1024;

/// Whether the output stream is in a burst. Only then is the batching window worth its latency: a
/// lone chunk (a keystroke echo, a prompt) is emitted at once. A burst is more output already
/// queued, or output arriving within one window of the previous emit.
pub(super) fn pty_stream_is_busy(more_queued: bool, since_last_emit: Option<Duration>) -> bool {
    more_queued || since_last_emit.is_some_and(|elapsed| elapsed < PTY_BATCH_WINDOW)
}

pub(super) fn activity_emit_due(last_activity_emit: Option<Instant>, interval_ms: u128) -> bool {
    match last_activity_emit {
        None => true,
        Some(last) => last.elapsed().as_millis() >= interval_ms,
    }
}
