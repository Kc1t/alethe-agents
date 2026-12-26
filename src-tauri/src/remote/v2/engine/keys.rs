//! Keystrokes for the agents' terminal prompts. The same sequences v1 remote control types:
//! both agents draw a question as a list with the cursor on the first option, an extra row for
//! typing an answer, and Enter to confirm.

use crate::remote::v2::timeline::AskedQuestion;

const UP: &str = "\x1b[A";
const DOWN: &str = "\x1b[B";
pub(super) const ENTER: &str = "\r";
/// Interrupts the running turn in both agents' terminals, and does nothing harmful when idle.
pub(super) const ESCAPE: &str = "\x1b";

/// One question's answer: option indexes, or typed text.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(super) struct Pick {
    pub(super) options: Vec<usize>,
    pub(super) text: Option<String>,
}

/// The keys that answer a whole question set, one question after another.
pub(super) fn answer(questions: &[AskedQuestion], picks: &[Pick]) -> String {
    let mut input = String::new();
    for (question, pick) in questions.iter().zip(picks) {
        let options = question.labels.len();
        // From anywhere in the list back to the top first.
        let top = UP.repeat(options + 2);
        if let Some(text) = &pick.text {
            input.push_str(&top);
            input.push_str(&DOWN.repeat(options));
            input.push_str(ENTER);
            input.push_str(text);
        } else if question.multiple {
            for index in &pick.options {
                input.push_str(&top);
                input.push_str(&DOWN.repeat(*index));
                input.push(' ');
            }
        } else if let Some(index) = pick.options.first() {
            input.push_str(&top);
            input.push_str(&DOWN.repeat(*index));
        }
        input.push_str(ENTER);
    }
    input
}

#[cfg(test)]
mod tests {
    use super::*;

    fn question(options: usize, multiple: bool) -> AskedQuestion {
        AskedQuestion {
            title: String::new(),
            prompt: "Which?".into(),
            labels: (0..options)
                .map(|index| format!("Option {index}"))
                .collect(),
            multiple,
        }
    }

    #[test]
    fn single_choice_moves_from_the_top() {
        let pick = Pick {
            options: vec![1],
            text: None,
        };
        let keys = answer(&[question(2, false)], &[pick]);
        assert_eq!(keys, format!("{}{}\r", UP.repeat(4), DOWN));
    }

    #[test]
    fn several_choices_toggle_each_one_then_confirm() {
        let pick = Pick {
            options: vec![0, 2],
            text: None,
        };
        let keys = answer(&[question(3, true)], &[pick]);
        let top = UP.repeat(5);
        assert_eq!(keys, format!("{top} {top}{}{} \r", DOWN, DOWN));
    }

    #[test]
    fn typed_answers_go_to_the_row_below_the_options() {
        let pick = Pick {
            options: Vec::new(),
            text: Some("Use the staging bucket".into()),
        };
        let keys = answer(&[question(2, false)], &[pick]);
        assert_eq!(
            keys,
            format!(
                "{}{}\rUse the staging bucket\r",
                UP.repeat(4),
                DOWN.repeat(2)
            )
        );
    }
}
