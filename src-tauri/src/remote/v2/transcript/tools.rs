//! Short titles for tool calls and diffs for file changes, shared by both transcript formats.

use alethe_proto::model::{Answered, DiffLine, DiffLineKind, FileChange, Question, QuestionOption};

use crate::remote::v2::timeline::{clip, AskedQuestion, QuestionSet};

/// Lines of a diff sent with a file change; the counts still cover the whole change.
const MAX_DIFF_LINES: usize = 400;
const TITLE_CHARS: usize = 120;
const DETAIL_CHARS: usize = 300;

/// `path` relative to `cwd` when it lies inside it, with `/` separators either way.
pub(crate) fn relative(path: &str, cwd: &str) -> String {
    let path = path.trim().replace('\\', "/");
    let cwd = cwd.trim().replace('\\', "/");
    let cwd = cwd.trim_end_matches('/');
    if !cwd.is_empty() {
        // ASCII case folding keeps byte lengths, so the cut stays on a character boundary.
        let prefix = format!("{cwd}/");
        let head = path.as_bytes().get(..prefix.len());
        if head.is_some_and(|head| head.eq_ignore_ascii_case(prefix.as_bytes()))
            && path.is_char_boundary(prefix.len())
        {
            return path[prefix.len()..].to_owned();
        }
    }
    path
}

pub(crate) fn title(text: &str) -> String {
    clip(text.lines().next().unwrap_or("").trim(), TITLE_CHARS)
}

/// "Name detail" when there is a detail.
pub(crate) fn labeled(name: &str, detail: Option<&str>) -> String {
    match detail.map(str::trim).filter(|detail| !detail.is_empty()) {
        Some(detail) => title(&format!("{name} {detail}")),
        None => title(name),
    }
}

/// `mcp__server__tool` reads as "server: tool".
pub(crate) fn mcp_title(name: &str) -> Option<String> {
    let (server, tool) = name.strip_prefix("mcp__")?.split_once("__")?;
    Some(title(&format!("{server}: {}", tool.replace('_', " "))))
}

/// The end of a tool's output, for a failed step.
pub(super) fn output_detail(output: &str) -> Option<String> {
    let lines: Vec<&str> = output
        .lines()
        .map(str::trim_end)
        .filter(|line| !line.trim().is_empty())
        .collect();
    if lines.is_empty() {
        return None;
    }
    let tail = lines[lines.len().saturating_sub(4)..].join("\n");
    Some(clip(&tail, DETAIL_CHARS))
}

/// Builds a file change from diff lines, keeping the first [`MAX_DIFF_LINES`].
pub(crate) fn file_change(path: String, lines: impl Iterator<Item = DiffLine>) -> FileChange {
    let mut change = FileChange {
        path,
        added: 0,
        removed: 0,
        lines: Vec::new(),
        truncated: false,
    };
    for line in lines {
        match line.kind {
            DiffLineKind::Added => change.added += 1,
            DiffLineKind::Removed => change.removed += 1,
            DiffLineKind::Hunk | DiffLineKind::Context => {}
        }
        if change.lines.len() < MAX_DIFF_LINES {
            change.lines.push(line);
        } else {
            change.truncated = true;
        }
    }
    change
}

/// A unified diff (Codex `unified_diff`), without its `---`/`+++` header lines.
pub(super) fn unified_diff(path: String, diff: &str) -> FileChange {
    let lines = diff
        .lines()
        .filter(|line| !line.starts_with("--- ") && !line.starts_with("+++ "))
        .filter(|line| !line.starts_with("diff --git") && !line.starts_with("index "))
        .map(DiffLine::parse);
    file_change(path, lines)
}

/// A whole file added (`added`) or deleted.
pub(crate) fn whole_file(path: String, content: &str, added: bool) -> FileChange {
    let kind = if added {
        DiffLineKind::Added
    } else {
        DiffLineKind::Removed
    };
    file_change(path, content.lines().map(|line| DiffLine::new(kind, line)))
}

/// A hunk header in unified diff form.
pub(super) fn hunk_header(
    old_start: u64,
    old_lines: u64,
    new_start: u64,
    new_lines: u64,
) -> DiffLine {
    DiffLine::new(
        DiffLineKind::Hunk,
        format!("@@ -{old_start},{old_lines} +{new_start},{new_lines} @@"),
    )
}

/// Questions in one set and options per question, as the agents' tools allow.
const MAX_QUESTIONS: usize = 4;
const MAX_OPTIONS: usize = 8;
const RECOMMENDED_MARK: &str = "(Recommended)";

/// One question as an agent asked it: a short header (possibly empty), prompt, options (label and
/// detail), multiple choice.
pub(super) struct Ask {
    pub(super) title: String,
    pub(super) prompt: String,
    pub(super) options: Vec<(String, Option<String>)>,
    pub(super) multiple: bool,
}

/// The set and its question items. Item ids are `q:<set>:<index>`; option ids are indexes.
pub(super) fn question_set(set_id: &str, asks: Vec<Ask>) -> Option<(QuestionSet, Vec<Question>)> {
    let mut items = Vec::new();
    let mut asked = Vec::new();
    let mut details = Vec::new();
    for (index, ask) in asks.into_iter().take(MAX_QUESTIONS).enumerate() {
        let prompt = ask.prompt.trim().to_owned();
        if prompt.is_empty() {
            continue;
        }
        let options: Vec<QuestionOption> = ask
            .options
            .into_iter()
            .filter(|(label, _)| !label.trim().is_empty())
            .take(MAX_OPTIONS)
            .enumerate()
            .map(|(number, (label, detail))| QuestionOption {
                id: number.to_string(),
                recommended: label.contains(RECOMMENDED_MARK),
                label,
                detail: detail.filter(|detail| !detail.trim().is_empty()),
            })
            .collect();
        let item = format!("q:{set_id}:{index}");
        asked.push(AskedQuestion {
            title: ask.title.trim().to_owned(),
            prompt: prompt.clone(),
            labels: options.iter().map(|option| option.label.clone()).collect(),
            multiple: ask.multiple,
        });
        details.push(Question {
            question_id: item.clone(),
            prompt,
            options,
            multiple: ask.multiple,
            answered: None,
        });
        items.push(item);
    }
    if items.is_empty() {
        return None;
    }
    let set = QuestionSet {
        id: set_id.to_owned(),
        items,
        questions: asked,
        answered: false,
    };
    Some((set, details))
}

/// Answers given as labels (what the agents record), matched back to option ids. Text that is
/// no label is a typed answer.
pub(super) fn answered_from_labels(question: &AskedQuestion, values: &[String]) -> Answered {
    let mut option_ids = Vec::new();
    let mut typed = Vec::new();
    for value in values {
        let value = value.trim();
        match question.labels.iter().position(|label| label == value) {
            Some(index) => option_ids.push(index.to_string()),
            None if !value.is_empty() => typed.push(value.to_owned()),
            None => {}
        }
    }
    Answered {
        option_ids,
        text: (!typed.is_empty()).then(|| typed.join(", ")),
    }
}

/// Splits Claude's "label, label" answer, unless the whole text is one label.
pub(super) fn split_labels(question: &AskedQuestion, text: &str) -> Vec<String> {
    if question.labels.iter().any(|label| label == text.trim()) || !question.multiple {
        return vec![text.trim().to_owned()];
    }
    text.split(", ").map(str::to_owned).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_inside_the_folder_read_relative() {
        assert_eq!(relative("/work/app/src/a.rs", "/work/app"), "src/a.rs");
        assert_eq!(
            relative(r"D:\Work\App\src\a.rs", r"d:\work\app\"),
            "src/a.rs"
        );
        assert_eq!(relative("/elsewhere/b.rs", "/work/app"), "/elsewhere/b.rs");
    }

    #[test]
    fn unified_diffs_count_lines_and_drop_headers() {
        let change = unified_diff(
            "a.rs".into(),
            "--- a/a.rs\n+++ b/a.rs\n@@ -1,2 +1,2 @@\n keep\n-old\n+new\n",
        );
        assert_eq!((change.added, change.removed), (1, 1));
        assert_eq!(change.lines.len(), 4);
        assert_eq!(change.lines[0].kind, DiffLineKind::Hunk);
    }

    #[test]
    fn long_diffs_are_cut_but_still_counted() {
        let content = "line\n".repeat(MAX_DIFF_LINES + 10);
        let change = whole_file("big.txt".into(), &content, true);
        assert_eq!(change.added as usize, MAX_DIFF_LINES + 10);
        assert_eq!(change.lines.len(), MAX_DIFF_LINES);
        assert!(change.truncated);
    }

    #[test]
    fn tool_titles_are_short() {
        assert_eq!(
            mcp_title("mcp__github__create_issue").unwrap(),
            "github: create issue"
        );
        assert_eq!(labeled("Read", Some(" src/a.rs ")), "Read src/a.rs");
        assert_eq!(output_detail("a\n\nb\nc\nd\ne\n").unwrap(), "b\nc\nd\ne");
    }
}
