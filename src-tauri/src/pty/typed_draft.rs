//! Whether somebody is typing in a terminal, told from what is written into it: agents do not say
//! that they hold text nobody sent yet.

use std::time::{Duration, Instant};

use serde::Deserialize;

/// How long after the last key a person still counts as typing.
const PAUSE: Duration = Duration::from_secs(5);

/// A piece of what Alethe types for an agent. It is no draft of the person's.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TypedByAgent {
    /// The first one, refused while the person types: it would end up in what they are writing.
    Start,
    Rest,
}

/// Where in an escape sequence the text is.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
enum Sequence {
    #[default]
    None,
    Escape,
    Control,
    Function,
    Text,
    TextEscape,
}

/// The text left in an agent's prompt, as far as the keys tell. It counts too much rather than too
/// little: a draft that was not there only makes Alethe wait for the next Enter.
#[derive(Debug, Default)]
pub struct TypedDraft {
    sequence: Sequence,
    parameters: String,
    is_pasting: bool,
    characters: usize,
    typed_at: Option<Instant>,
}

impl TypedDraft {
    pub fn is_open(&self, now: Instant) -> bool {
        // A single key left alone answered a question, as "2" or "y" do in an agent's menu.
        self.characters > 1
            || self
                .typed_at
                .is_some_and(|at| now.saturating_duration_since(at) < PAUSE)
    }

    /// Notes what the person writes, and refuses an agent's message on top of it.
    pub fn accept(
        &mut self,
        text: &str,
        by_agent: Option<TypedByAgent>,
        now: Instant,
    ) -> Result<(), String> {
        match by_agent {
            Some(TypedByAgent::Start) if self.is_open(now) => {
                return Err("the person left unsent text in that terminal".to_string());
            }
            Some(_) => {}
            None => self.input(text, now),
        }
        Ok(())
    }

    /// Reads one write. A terminal sends each of its sequences in one piece.
    fn input(&mut self, text: &str, now: Instant) {
        for letter in text.chars() {
            self.read(letter, now);
        }
        // Nothing followed, so that was the Esc key. The next text is not the rest of a sequence.
        if self.sequence == Sequence::Escape {
            self.sequence = Sequence::None;
            self.typed_at = Some(now);
        }
    }

    fn read(&mut self, letter: char, now: Instant) {
        match self.sequence {
            Sequence::None => self.read_plain(letter, now),
            Sequence::Escape => {
                self.parameters.clear();
                self.sequence = match letter {
                    '[' => Sequence::Control,
                    'O' => Sequence::Function,
                    ']' | 'P' | '_' | '^' | 'X' => Sequence::Text,
                    _ => Sequence::None,
                };
                if self.sequence == Sequence::None {
                    self.count_as_text(now);
                }
            }
            Sequence::Control => self.read_control(letter, now),
            Sequence::Function => {
                self.sequence = Sequence::None;
                if recalls_a_prompt(letter) {
                    self.count_as_text(now);
                }
            }
            Sequence::Text => match letter {
                '\u{7}' => self.sequence = Sequence::None,
                '\u{1b}' => self.sequence = Sequence::TextEscape,
                _ => {}
            },
            Sequence::TextEscape => {
                self.sequence = if letter == '\\' {
                    Sequence::None
                } else {
                    Sequence::Text
                };
            }
        }
    }

    fn read_plain(&mut self, letter: char, now: Instant) {
        match letter {
            '\u{1b}' => self.sequence = Sequence::Escape,
            _ if self.is_pasting => self.count(now),
            // Enter, Ctrl+C and Ctrl+U.
            '\r' | '\u{3}' | '\u{15}' => self.characters = 0,
            '\u{8}' | '\u{7f}' => {
                self.characters = self.characters.saturating_sub(1);
                self.typed_at = Some(now);
            }
            // A line break, Tab, and Ctrl+V, which pastes an image.
            '\n' | '\t' | '\u{16}' => self.count_as_text(now),
            _ if !letter.is_ascii_control() => self.count(now),
            _ => {}
        }
    }

    fn read_control(&mut self, letter: char, now: Instant) {
        if !('\u{40}'..='\u{7e}').contains(&letter) {
            self.parameters.push(letter);
            return;
        }
        self.sequence = Sequence::None;
        match (self.parameters.as_str(), letter) {
            ("200", '~') => self.is_pasting = true,
            ("201", '~') => self.is_pasting = false,
            // Ctrl+C and Ctrl+U, as terminals with the newer keyboard protocol send them.
            ("99;5", 'u') | ("117;5", 'u') => self.characters = 0,
            _ if recalls_a_prompt(letter) => self.count_as_text(now),
            _ => {}
        }
    }

    /// One key that leaves more than a letter: a recalled prompt, a line break or an image.
    fn count_as_text(&mut self, now: Instant) {
        self.characters = self.characters.max(1);
        self.count(now);
    }

    fn count(&mut self, now: Instant) {
        self.characters += 1;
        self.typed_at = Some(now);
    }
}

/// The up and down arrows, which bring back an earlier prompt.
fn recalls_a_prompt(letter: char) -> bool {
    matches!(letter, 'A' | 'B')
}

#[cfg(test)]
mod tests {
    use super::*;

    fn is_open_after(inputs: &[&str], pause: u64) -> bool {
        let start = Instant::now();
        let mut draft = TypedDraft::default();
        for input in inputs {
            draft.input(input, start);
        }
        draft.is_open(start + Duration::from_secs(pause))
    }

    fn is_open(inputs: &[&str]) -> bool {
        is_open_after(inputs, 60)
    }

    #[test]
    fn text_stays_open_until_it_is_sent_or_cleared() {
        assert!(is_open(&["fix the"]));
        assert!(!is_open(&["fix the", "\r"]));
        assert!(!is_open(&["fix", "\u{3}"]));
        assert!(!is_open(&["fix", "\u{1b}[99;5u"]));
        assert!(!is_open(&["ab", "\u{7f}\u{7f}"]));
        assert!(is_open(&["abc", "\u{7f}"]));
    }

    #[test]
    fn a_key_that_answered_a_menu_is_no_draft() {
        assert!(is_open_after(&["2"], 1));
        assert!(!is_open(&["2"]));
        assert!(!is_open(&["y"]));
        assert!(is_open(&["2x"]));
        assert!(is_open(&["\u{16}"]));
    }

    #[test]
    fn a_pasted_return_does_not_send_it() {
        assert!(is_open(&["\u{1b}[200~one\rtwo\r\u{1b}[201~"]));
        assert!(!is_open(&["\u{1b}[200~one\rtwo\u{1b}[201~", "\r"]));
        // A long paste arrives in several writes.
        assert!(is_open(&["\u{1b}[200~", "one\r", "\u{1b}[201~"]));
    }

    #[test]
    fn a_recalled_prompt_counts_as_text() {
        assert!(is_open(&["\u{1b}[A"]));
        assert!(is_open(&["\u{1b}OA"]));
        assert!(is_open(&["\u{1b}\r"]));
    }

    #[test]
    fn what_the_terminal_answers_is_not_typing() {
        let quiet = |inputs: &[&str]| !is_open_after(inputs, 0);
        assert!(quiet(&[
            "\u{1b}[I",
            "\u{1b}[O",
            "\u{1b}[?62;4c",
            "\u{1b}[24;80R"
        ]));
        assert!(quiet(&["\u{1b}[<35;10;12M", "\u{1b}[<0;1;1m"]));
        assert!(quiet(&[
            "\u{1b}]11;rgb:0/0/0\u{1b}\\",
            "\u{1b}P>|xterm\u{1b}\\",
            "\u{1b}]10;x\u{7}"
        ]));
    }

    #[test]
    fn a_recent_key_keeps_it_open_for_a_moment() {
        assert!(is_open_after(&["a", "\u{7f}"], 1));
        assert!(!is_open_after(&["a", "\u{7f}"], 6));
    }

    #[test]
    fn an_agents_message_waits_for_the_person_and_is_no_draft() {
        let now = Instant::now();
        let mut draft = TypedDraft::default();
        let agent = |draft: &mut TypedDraft, piece, now| draft.accept("News", Some(piece), now);
        assert_eq!(agent(&mut draft, TypedByAgent::Start, now), Ok(()));
        assert_eq!(agent(&mut draft, TypedByAgent::Start, now), Ok(()));

        assert_eq!(draft.accept("fix", None, now), Ok(()));
        assert!(agent(&mut draft, TypedByAgent::Start, now).is_err());
        // A message that already started is typed to its end.
        assert_eq!(agent(&mut draft, TypedByAgent::Rest, now), Ok(()));
        assert_eq!(draft.accept("\r", None, now), Ok(()));
        assert!(agent(&mut draft, TypedByAgent::Start, now).is_err());
        assert_eq!(agent(&mut draft, TypedByAgent::Start, now + PAUSE), Ok(()));
    }

    #[test]
    fn the_esc_key_does_not_swallow_what_is_typed_after_it() {
        assert!(is_open_after(&["\u{1b}"], 1));
        assert!(!is_open(&["\u{1b}"]));
        for text in ["Please", "Open it", "[x] done", "] x"] {
            assert!(is_open(&["\u{1b}", text]), "{text}");
        }
    }
}
