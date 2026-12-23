//! What a chat shell command printed: captured from both pipes as it arrives, capped, and cleaned
//! of terminal control codes so it reads as plain text in the chat.

use std::iter::Peekable;
use std::str::Chars;

/// Output kept per run. Past this only the last bytes are kept, where errors usually are.
pub(super) const OUTPUT_LIMIT: usize = 64 * 1024;

const ESC: char = '\u{1b}';
const BEL: char = '\u{7}';

/// Bytes read from stdout and stderr in the order they arrived, holding at most the last
/// `limit` bytes.
pub(super) struct Captured {
    bytes: Vec<u8>,
    limit: usize,
    truncated: bool,
}

impl Captured {
    pub(super) fn new(limit: usize) -> Self {
        Self {
            bytes: Vec::new(),
            limit,
            truncated: false,
        }
    }

    pub(super) fn push(&mut self, chunk: &[u8]) {
        self.bytes.extend_from_slice(chunk);
        // Trim only once it is well past the limit, so a chatty command is not trimmed per read.
        if self.bytes.len() > self.limit * 2 {
            let excess = self.bytes.len() - self.limit;
            self.bytes.drain(..excess);
            self.truncated = true;
        }
    }

    /// The text kept, and whether earlier output was dropped to fit.
    pub(super) fn finish(mut self) -> (String, bool) {
        if self.bytes.len() > self.limit {
            let excess = self.bytes.len() - self.limit;
            self.bytes.drain(..excess);
            self.truncated = true;
        }
        let text = String::from_utf8_lossy(&self.bytes).into_owned();
        let text = if self.truncated {
            // Start on a whole line instead of mid-character or mid-word.
            match text.find('\n') {
                Some(index) => text[index + 1..].to_string(),
                None => text,
            }
        } else {
            text
        };
        (clean_output(&text), self.truncated)
    }
}

/// Drops escape sequences (colors, cursor moves, window titles) and keeps what a terminal would
/// finally show on a line rewritten with carriage returns, such as a progress bar.
pub(crate) fn clean_output(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut line = String::new();
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            ESC => skip_escape(&mut chars),
            '\r' => {
                if chars.peek() != Some(&'\n') {
                    line.clear();
                }
            }
            '\n' => {
                out.push_str(line.trim_end());
                out.push('\n');
                line.clear();
            }
            '\t' => line.push(c),
            c if c.is_control() => {}
            c => line.push(c),
        }
    }
    out.push_str(line.trim_end());
    out.trim_end_matches('\n').to_string()
}

fn skip_escape(chars: &mut Peekable<Chars<'_>>) {
    match chars.peek() {
        // CSI: parameters, then one final byte in @..~
        Some('[') => {
            chars.next();
            for c in chars.by_ref() {
                if ('@'..='~').contains(&c) {
                    break;
                }
            }
        }
        // OSC: ends with BEL or ESC backslash
        Some(']') => {
            chars.next();
            while let Some(c) = chars.next() {
                if c == BEL {
                    break;
                }
                if c == ESC {
                    if chars.peek() == Some(&'\\') {
                        chars.next();
                    }
                    break;
                }
            }
        }
        Some(_) => {
            chars.next();
        }
        None => {}
    }
}
