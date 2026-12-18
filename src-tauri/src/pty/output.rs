//! Live PTY output for the terminal view, sent as raw bytes over a `tauri::ipc::Channel` instead of
//! a JSON `pty://data` event. An event carried every batch as a JSON string, so each escape byte
//! became `\u001b` and TUI output grew 1.5–3× before it reached the webview.
//!
//! The frontend opens one channel per PTY id and window (`src/lib/tauri/ptyOutput.ts`) and hands
//! it over with `connect_pty_output` before it spawns or attaches. Sinks are kept by PTY id,
//! outside the session, so a restart keeps streaming to the pane that was showing it.

use std::borrow::Cow;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{Runtime, Webview};

pub type PtyOutputChannel = Channel<InvokeResponseBody>;

/// Tauri inlines a raw payload below this size into an `eval` as a JSON number array, about
/// 3.5 characters per byte; above it the webview fetches the bytes. A small batch that is whole
/// UTF-8 goes as a JSON string instead, which is about one character per byte.
const INLINE_TEXT_MAX_BYTES: usize = 1024;

/// One window's channel for one PTY. A window that reloads connects again under the same label
/// and replaces the channel its old page left behind.
struct Sink {
    window: String,
    channel: PtyOutputChannel,
}

type Sinks = HashMap<String, Vec<Sink>>;

fn sinks() -> std::sync::MutexGuard<'static, Sinks> {
    static SINKS: OnceLock<Mutex<Sinks>> = OnceLock::new();
    SINKS
        .get_or_init(|| Mutex::new(HashMap::new()))
        .lock()
        .unwrap_or_else(|p| p.into_inner())
}

fn connect(id: &str, window: &str, channel: PtyOutputChannel) {
    let mut sinks = sinks();
    let list = sinks.entry(id.to_string()).or_default();
    list.retain(|sink| sink.window != window);
    list.push(Sink {
        window: window.to_string(),
        channel,
    });
}

fn disconnect(id: &str, channel_id: u32) {
    let mut sinks = sinks();
    if let Some(list) = sinks.get_mut(id) {
        list.retain(|sink| sink.channel.id() != channel_id);
        if list.is_empty() {
            sinks.remove(id);
        }
    }
}

/// Sends one batch to every window connected to `id`, outside the registry lock. A channel whose
/// page is gone is dropped.
pub(crate) fn send(id: &str, bytes: &[u8]) {
    let channels: Vec<PtyOutputChannel> = match sinks().get(id) {
        Some(list) => list.iter().map(|sink| sink.channel.clone()).collect(),
        None => return,
    };
    for channel in channels {
        if channel.send(body_for(bytes)).is_err() {
            disconnect(id, channel.id());
        }
    }
}

/// A small batch of whole UTF-8 goes as text, anything else as bytes. Text is only chosen for a
/// batch that is valid UTF-8 from its first byte to its last, so a character split across two
/// batches always arrives as bytes on both sides and the view's byte decoder joins it.
fn body_for(bytes: &[u8]) -> InvokeResponseBody {
    if bytes.len() < INLINE_TEXT_MAX_BYTES {
        if let Ok(text) = std::str::from_utf8(bytes) {
            if let Ok(json) = serde_json::to_string(text) {
                return InvokeResponseBody::Json(json);
            }
        }
    }
    InvokeResponseBody::Raw(bytes.to_vec())
}

#[tauri::command(async)]
pub fn connect_pty_output<R: Runtime>(webview: Webview<R>, id: String, output: PtyOutputChannel) {
    connect(&id, webview.label(), output);
}

/// Only drops the channel `channel_id`, so a late disconnect never cuts off a newer connect.
#[tauri::command(async)]
pub fn disconnect_pty_output(id: String, channel_id: u32) {
    disconnect(&id, channel_id);
}

/// Decodes a byte stream that may split characters between batches, for the consumers that need
/// text: the hidden-pane backlog and activity tail, and remote viewers. Holds back at most the
/// three bytes of an unfinished character.
#[derive(Default)]
pub(crate) struct Utf8Stream {
    carry: Vec<u8>,
}

impl Utf8Stream {
    pub(crate) fn push<'a>(&mut self, bytes: &'a [u8]) -> Cow<'a, str> {
        if self.carry.is_empty() {
            let keep = incomplete_suffix_len(bytes);
            let (body, tail) = bytes.split_at(bytes.len() - keep);
            self.carry.extend_from_slice(tail);
            return String::from_utf8_lossy(body);
        }
        let mut data = std::mem::take(&mut self.carry);
        data.extend_from_slice(bytes);
        let keep = incomplete_suffix_len(&data);
        self.carry = data.split_off(data.len() - keep);
        Cow::Owned(String::from_utf8_lossy(&data).into_owned())
    }

    /// What is left at the end of the stream, replaced as invalid.
    pub(crate) fn finish(&mut self) -> Option<String> {
        if self.carry.is_empty() {
            return None;
        }
        let rest = std::mem::take(&mut self.carry);
        Some(String::from_utf8_lossy(&rest).into_owned())
    }
}

/// Length of a trailing character that has started but not finished: 0 when the data ends on a
/// whole character (or on a byte that can never start one, which the lossy decode replaces).
fn incomplete_suffix_len(data: &[u8]) -> usize {
    for back in 1..=data.len().min(3) {
        let byte = data[data.len() - back];
        if byte & 0xC0 == 0x80 {
            continue;
        }
        let needed = match byte {
            0xC2..=0xDF => 2,
            0xE0..=0xEF => 3,
            0xF0..=0xF4 => 4,
            _ => 1,
        };
        return if needed > back { back } else { 0 };
    }
    0
}

#[cfg(test)]
mod tests {
    use super::*;

    fn decode_in_pieces(text: &str, cut: usize) -> String {
        let bytes = text.as_bytes();
        let mut stream = Utf8Stream::default();
        let mut out = stream.push(&bytes[..cut]).into_owned();
        out.push_str(&stream.push(&bytes[cut..]));
        out.push_str(&stream.finish().unwrap_or_default());
        out
    }

    #[test]
    fn a_character_split_between_batches_is_joined() {
        let text = "a─b😀c";
        for cut in 0..=text.len() {
            assert_eq!(decode_in_pieces(text, cut), text, "cut at {cut}");
        }
    }

    #[test]
    fn whole_text_is_passed_through_without_a_copy() {
        let mut stream = Utf8Stream::default();
        assert!(matches!(stream.push(b"\x1b[1mhi"), Cow::Borrowed(_)));
        assert!(stream.finish().is_none());
    }

    #[test]
    fn invalid_bytes_are_replaced_and_never_held_back() {
        let mut stream = Utf8Stream::default();
        assert_eq!(stream.push(&[b'a', 0xFF, b'b']), "a\u{FFFD}b");
        assert!(stream.finish().is_none());
    }

    #[test]
    fn an_unfinished_character_at_the_end_is_flushed_as_replaced() {
        let mut stream = Utf8Stream::default();
        assert_eq!(stream.push(&[b'x', 0xE2, 0x94]), "x");
        assert_eq!(stream.finish().as_deref(), Some("\u{FFFD}"));
    }

    fn recording_channel() -> (PtyOutputChannel, std::sync::Arc<Mutex<Vec<Vec<u8>>>>) {
        let seen = std::sync::Arc::new(Mutex::new(Vec::new()));
        let sink = std::sync::Arc::clone(&seen);
        let channel = Channel::new(move |body| {
            let bytes = match body {
                InvokeResponseBody::Raw(bytes) => bytes,
                InvokeResponseBody::Json(json) => {
                    serde_json::from_str::<String>(&json).unwrap().into_bytes()
                }
            };
            sink.lock().unwrap().push(bytes);
            Ok(())
        });
        (channel, seen)
    }

    #[test]
    fn each_window_gets_the_output_and_a_reload_replaces_its_channel() {
        let id = "pty-output-test-windows";
        let (old_main, old_seen) = recording_channel();
        let (main, main_seen) = recording_channel();
        let (board, board_seen) = recording_channel();
        connect(id, "main", old_main);
        connect(id, "main", main);
        connect(id, "board", board);
        send(id, b"hi");
        assert!(old_seen.lock().unwrap().is_empty());
        assert_eq!(*main_seen.lock().unwrap(), vec![b"hi".to_vec()]);
        assert_eq!(*board_seen.lock().unwrap(), vec![b"hi".to_vec()]);
        sinks().remove(id);
    }

    #[test]
    fn a_late_disconnect_leaves_a_newer_channel_connected() {
        let id = "pty-output-test-late";
        let (first, _) = recording_channel();
        let first_id = first.id();
        let (second, seen) = recording_channel();
        connect(id, "main", first);
        connect(id, "main", second);
        disconnect(id, first_id);
        send(id, &[0xE2, 0x94]);
        assert_eq!(*seen.lock().unwrap(), vec![vec![0xE2, 0x94]]);
        sinks().remove(id);
    }

    #[test]
    fn small_whole_text_goes_as_json_and_the_rest_as_bytes() {
        assert!(
            matches!(body_for(b"\x1b[2Jhello"), InvokeResponseBody::Json(json) if json == "\"\\u001b[2Jhello\"")
        );
        assert!(matches!(
            body_for(&[b'a', 0xE2]),
            InvokeResponseBody::Raw(_)
        ));
        let large = vec![b'x'; INLINE_TEXT_MAX_BYTES];
        assert!(
            matches!(body_for(&large), InvokeResponseBody::Raw(bytes) if bytes.len() == large.len())
        );
    }
}
