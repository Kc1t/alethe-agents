//! Claude Code transcripts (`~/.claude/projects/<folder>/<session>.jsonl`). Each assistant
//! content block is its own line keyed by its `uuid`; a tool's result comes back on a `user` line
//! whose `toolUseResult` holds the full result (the diff of an edit, the answers to a question).
//! Records are read into borrowed structs, and large fields stay raw until a mapping needs them.

use std::borrow::Cow;
use std::collections::HashMap;

use alethe_proto::model::{DiffLine, StatusKind, TimelineChange};
use serde::Deserialize;
use serde_json::value::RawValue;

use super::tools::{
    answered_from_labels, file_change, hunk_header, labeled, mcp_title, output_detail,
    question_set, relative, split_labels, title, whole_file, Ask,
};
use super::{parse_time, progress, Mapper, PendingTool};
use crate::remote::v2::timeline::{clip, Phase, Timeline};

const QUESTION_TOOL: &str = "AskUserQuestion";
const PLAN_TOOL: &str = "TodoWrite";
const INTERRUPTED: &str = "[Request interrupted by user";
const TITLE_CHARS: usize = 120;
/// User lines that are the CLI's own bookkeeping, not something the person wrote.
const HIDDEN_USER_PREFIXES: [&str; 7] = [
    "<local-command-stdout>",
    "<local-command-stderr>",
    "<local-command-caveat>",
    "<bash-input>",
    "<bash-stdout>",
    "<system-reminder>",
    "<task-notification>",
];

#[derive(Deserialize)]
struct Line<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(default, borrow)]
    subtype: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    uuid: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    timestamp: Option<Cow<'a, str>>,
    #[serde(default, rename = "isSidechain")]
    sidechain: Option<bool>,
    #[serde(default, rename = "isMeta")]
    meta: Option<bool>,
    #[serde(default, rename = "isApiErrorMessage")]
    api_error: Option<bool>,
    #[serde(default, rename = "promptSource", borrow)]
    prompt_source: Option<Cow<'a, str>>,
    #[serde(default, rename = "turnOrigin", borrow)]
    turn_origin: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    message: Option<&'a RawValue>,
    #[serde(default, rename = "toolUseResult", borrow)]
    tool_use_result: Option<&'a RawValue>,
    #[serde(default, rename = "aiTitle", borrow)]
    ai_title: Option<Cow<'a, str>>,
    #[serde(default, rename = "gitBranch", borrow)]
    git_branch: Option<Cow<'a, str>>,
}

#[derive(Deserialize)]
struct Message<'a> {
    #[serde(default, borrow)]
    content: Option<&'a RawValue>,
    #[serde(default, borrow)]
    stop_reason: Option<Cow<'a, str>>,
}

#[derive(Deserialize)]
struct Block<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(default, borrow)]
    text: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    id: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    name: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    input: Option<&'a RawValue>,
    #[serde(default, borrow)]
    tool_use_id: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    content: Option<&'a RawValue>,
    #[serde(default)]
    is_error: Option<bool>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct ToolInput<'a> {
    #[serde(borrow)]
    command: Option<Cow<'a, str>>,
    #[serde(borrow)]
    description: Option<Cow<'a, str>>,
    #[serde(borrow)]
    file_path: Option<Cow<'a, str>>,
    #[serde(borrow)]
    notebook_path: Option<Cow<'a, str>>,
    #[serde(borrow)]
    path: Option<Cow<'a, str>>,
    #[serde(borrow)]
    pattern: Option<Cow<'a, str>>,
    #[serde(borrow)]
    url: Option<Cow<'a, str>>,
    #[serde(borrow)]
    query: Option<Cow<'a, str>>,
    #[serde(borrow)]
    skill: Option<Cow<'a, str>>,
    questions: Option<Vec<AskInput>>,
}

#[derive(Deserialize)]
struct AskInput {
    question: String,
    #[serde(default)]
    header: Option<String>,
    #[serde(default)]
    options: Vec<AskOption>,
    #[serde(default, rename = "multiSelect")]
    multi_select: bool,
}

#[derive(Deserialize)]
struct AskOption {
    label: String,
    #[serde(default)]
    description: Option<String>,
}

#[derive(Deserialize)]
struct EditResult<'a> {
    #[serde(default, rename = "type", borrow)]
    kind: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    content: Option<Cow<'a, str>>,
    #[serde(default, rename = "structuredPatch")]
    patch: Vec<Hunk>,
}

#[derive(Deserialize)]
struct Hunk {
    #[serde(rename = "oldStart")]
    old_start: u64,
    #[serde(rename = "oldLines")]
    old_lines: u64,
    #[serde(rename = "newStart")]
    new_start: u64,
    #[serde(rename = "newLines")]
    new_lines: u64,
    #[serde(default)]
    lines: Vec<String>,
}

#[derive(Deserialize)]
struct QuestionResult {
    #[serde(default)]
    answers: HashMap<String, AnswerValue>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum AnswerValue {
    One(String),
    Many(Vec<String>),
}

enum Content<'a> {
    Text(String),
    Blocks(Vec<Block<'a>>),
}

fn content(raw: &RawValue) -> Option<Content<'_>> {
    let text = raw.get();
    if text.starts_with('"') {
        serde_json::from_str::<String>(text).ok().map(Content::Text)
    } else {
        serde_json::from_str::<Vec<Block<'_>>>(text)
            .ok()
            .map(Content::Blocks)
    }
}

/// The text of a tool result: a string, or text blocks.
fn result_text(raw: &RawValue) -> String {
    match content(raw) {
        Some(Content::Text(text)) => text,
        Some(Content::Blocks(blocks)) => blocks
            .iter()
            .filter(|block| block.kind == "text")
            .filter_map(|block| block.text.as_deref())
            .collect::<Vec<_>>()
            .join("\n"),
        None => String::new(),
    }
}

pub(super) fn apply(
    mapper: &mut Mapper,
    timeline: &mut Timeline,
    offset: u64,
    line: &[u8],
    out: &mut Vec<TimelineChange>,
) {
    let Ok(record) = serde_json::from_slice::<Line<'_>>(line) else {
        return;
    };
    if record.sidechain == Some(true) {
        return;
    }
    let at = record.timestamp.as_deref().and_then(parse_time);
    if let Some(branch) = record.git_branch.as_deref().map(str::trim) {
        if !branch.is_empty() && timeline.branch.as_deref() != Some(branch) {
            timeline.branch = Some(clip(branch, TITLE_CHARS));
        }
    }
    let fallback_id = format!("line:{offset}");
    let id = record.uuid.as_deref().unwrap_or(&fallback_id);
    match record.kind.as_ref() {
        "user" => user(mapper, timeline, &record, id, at, offset, out),
        "assistant" => assistant(mapper, timeline, &record, id, at, offset, out),
        "system" => match record.subtype.as_deref() {
            Some("compact_boundary") => {
                timeline.status(id, at, offset, "Context compacted", StatusKind::Info, out)
            }
            Some("turn_duration") => timeline.turn_ended(Phase::Idle, at, out),
            _ => {}
        },
        "ai-title" => {
            if let Some(name) = record.ai_title.as_deref().map(str::trim) {
                if !name.is_empty() {
                    timeline.title = Some(clip(name, TITLE_CHARS));
                }
            }
        }
        _ => {}
    }
}

fn message<'a>(record: &Line<'a>) -> Option<Message<'a>> {
    serde_json::from_str(record.message?.get()).ok()
}

fn user(
    mapper: &mut Mapper,
    timeline: &mut Timeline,
    record: &Line<'_>,
    id: &str,
    at: Option<u64>,
    offset: u64,
    out: &mut Vec<TimelineChange>,
) {
    if record.meta == Some(true)
        || record.turn_origin.as_deref() == Some("task_notification")
        || record.prompt_source.as_deref() == Some("system")
    {
        return;
    }
    let Some(content) = message(record).and_then(|message| message.content.and_then(content))
    else {
        return;
    };
    match content {
        Content::Text(text) => user_text(timeline, id, at, offset, &text, 0, out),
        Content::Blocks(blocks) => {
            let results: Vec<&Block<'_>> = blocks
                .iter()
                .filter(|block| block.kind == "tool_result")
                .collect();
            if !results.is_empty() {
                let full = (results.len() == 1)
                    .then_some(record.tool_use_result)
                    .flatten();
                for result in results {
                    tool_result(mapper, timeline, result, full, at, offset, out);
                }
                return;
            }
            let text = blocks
                .iter()
                .filter(|block| block.kind == "text")
                .filter_map(|block| block.text.as_deref())
                .collect::<Vec<_>>()
                .join("\n");
            let images = blocks.iter().filter(|block| block.kind == "image").count();
            user_text(timeline, id, at, offset, &text, images as u32, out);
        }
    }
}

fn user_text(
    timeline: &mut Timeline,
    id: &str,
    at: Option<u64>,
    offset: u64,
    text: &str,
    images: u32,
    out: &mut Vec<TimelineChange>,
) {
    let trimmed = text.trim_start();
    if trimmed.starts_with(INTERRUPTED) {
        timeline.status(id, at, offset, "Interrupted", StatusKind::Warning, out);
        timeline.turn_ended(Phase::Interrupted, at, out);
        return;
    }
    if let Some(command) = slash_command(trimmed) {
        timeline.status(id, at, offset, &command, StatusKind::Info, out);
        return;
    }
    if HIDDEN_USER_PREFIXES
        .iter()
        .any(|prefix| trimmed.starts_with(prefix))
        || (trimmed.is_empty() && images == 0)
    {
        return;
    }
    timeline.user_message(id, at, offset, text, images, out);
}

/// `<command-name>/clear</command-name> … <command-args>x</command-args>` reads "/clear x".
fn slash_command(text: &str) -> Option<String> {
    if !text.starts_with("<command-name>") && !text.starts_with("<command-message>") {
        return None;
    }
    let between = |open: &str, close: &str| {
        let start = text.find(open)? + open.len();
        let end = text[start..].find(close)? + start;
        Some(text[start..end].trim().to_owned())
    };
    let name = between("<command-name>", "</command-name>")?;
    let args = between("<command-args>", "</command-args>").unwrap_or_default();
    Some(title(format!("{name} {args}").trim()))
}

fn assistant(
    mapper: &mut Mapper,
    timeline: &mut Timeline,
    record: &Line<'_>,
    id: &str,
    at: Option<u64>,
    offset: u64,
    out: &mut Vec<TimelineChange>,
) {
    let Some(message) = message(record) else {
        return;
    };
    let Some(content) = message.content.and_then(content) else {
        return;
    };
    if record.api_error == Some(true) {
        let text = match &content {
            Content::Text(text) => text.clone(),
            Content::Blocks(blocks) => blocks
                .iter()
                .filter_map(|block| block.text.as_deref())
                .collect::<Vec<_>>()
                .join("\n"),
        };
        let text = clip(text.trim(), 300);
        timeline.status(id, at, offset, &text, StatusKind::Error, out);
        timeline.turn_ended(Phase::Failed(text), at, out);
        return;
    }
    match content {
        Content::Text(text) => timeline.agent_text(id, at, offset, &text, out),
        Content::Blocks(blocks) => {
            let single = blocks.len() == 1;
            for (index, block) in blocks.iter().enumerate() {
                let item_id = if single {
                    id.to_owned()
                } else {
                    format!("{id}:{index}")
                };
                match block.kind.as_ref() {
                    "text" => {
                        let text = block.text.as_deref().unwrap_or("");
                        timeline.agent_text(&item_id, at, offset, text, out);
                    }
                    "tool_use" => tool_use(mapper, timeline, block, at, offset, out),
                    _ => {}
                }
            }
        }
    }
    if message.stop_reason.as_deref() == Some("end_turn") {
        timeline.turn_ended(Phase::Idle, at, out);
    }
}

fn tool_use(
    mapper: &mut Mapper,
    timeline: &mut Timeline,
    block: &Block<'_>,
    at: Option<u64>,
    offset: u64,
    out: &mut Vec<TimelineChange>,
) {
    let Some(call) = block.id.as_deref() else {
        return;
    };
    let name = block.name.as_deref().unwrap_or("Tool");
    let mut input: ToolInput<'_> = block
        .input
        .and_then(|raw| serde_json::from_str(raw.get()).ok())
        .unwrap_or_default();
    if name == QUESTION_TOOL {
        let asks = input
            .questions
            .take()
            .unwrap_or_default()
            .into_iter()
            .map(|question| Ask {
                title: question.header.unwrap_or_default(),
                prompt: question.question,
                options: question
                    .options
                    .into_iter()
                    .map(|option| (option.label, option.description))
                    .collect(),
                multiple: question.multi_select,
            })
            .collect();
        if let Some((set, details)) = question_set(call, asks) {
            mapper.remember(call, PendingTool::Question);
            timeline.ask(set, at, offset, details, out);
            return;
        }
    }
    let pending = match name {
        "Edit" | "MultiEdit" | "Write" | "NotebookEdit" => PendingTool::Edit {
            path: input
                .file_path
                .as_deref()
                .or(input.notebook_path.as_deref())
                .map(|path| relative(path, &mapper.cwd))
                .unwrap_or_default(),
        },
        _ => PendingTool::Other,
    };
    let step_title = tool_title(name, &input, &mapper.cwd);
    mapper.remember(call, pending);
    timeline.tool_started(call, at, offset, step_title, out);
    if name == PLAN_TOOL {
        timeline.planned(at, progress::claude_todos(block.input));
    }
}

fn tool_title(name: &str, input: &ToolInput<'_>, cwd: &str) -> String {
    let path = |value: &Option<Cow<'_, str>>| value.as_deref().map(|path| relative(path, cwd));
    match name {
        "Bash" => input
            .command
            .as_deref()
            .map(title)
            .unwrap_or_else(|| name.to_owned()),
        "Read" => labeled("Read", path(&input.file_path).as_deref()),
        "Edit" | "MultiEdit" | "NotebookEdit" => labeled(
            "Edit",
            path(&input.file_path)
                .or_else(|| path(&input.notebook_path))
                .as_deref(),
        ),
        "Write" => labeled("Write", path(&input.file_path).as_deref()),
        "Grep" => labeled("Search", input.pattern.as_deref()),
        "Glob" => labeled("Find", input.pattern.as_deref()),
        "WebFetch" => labeled("Fetch", input.url.as_deref()),
        "WebSearch" => labeled("Search the web for", input.query.as_deref()),
        "Task" | "Agent" => labeled("Agent", input.description.as_deref()),
        PLAN_TOOL => "Update the plan".to_owned(),
        "Skill" => labeled("Skill", input.skill.as_deref()),
        "LS" => labeled("List", path(&input.path).as_deref()),
        _ => mcp_title(name).unwrap_or_else(|| title(name)),
    }
}

fn tool_result(
    mapper: &mut Mapper,
    timeline: &mut Timeline,
    block: &Block<'_>,
    full: Option<&RawValue>,
    at: Option<u64>,
    offset: u64,
    out: &mut Vec<TimelineChange>,
) {
    let Some(call) = block.tool_use_id.as_deref() else {
        return;
    };
    let failed = block.is_error == Some(true);
    let detail = || {
        failed
            .then(|| block.content.map(result_text))
            .flatten()
            .and_then(|text| output_detail(&text))
    };
    match mapper.take(call) {
        Some(PendingTool::Question) => {
            let answers = question_answers(timeline, call, full);
            timeline.answered(call, &answers, out);
        }
        Some(PendingTool::Edit { path }) => {
            timeline.tool_finished(call, !failed, detail(), out);
            if let Some(change) = full
                .filter(|_| !failed)
                .and_then(|raw| edit_change(raw, path))
            {
                timeline.file_change(&format!("file:{call}"), at, offset, change, out);
            }
        }
        Some(PendingTool::Other) | None => timeline.tool_finished(call, !failed, detail(), out),
    }
}

fn question_answers(
    timeline: &Timeline,
    set: &str,
    full: Option<&RawValue>,
) -> Vec<alethe_proto::model::Answered> {
    let Some(asked) = timeline.question_set(set) else {
        return Vec::new();
    };
    let answers = full
        .and_then(|raw| serde_json::from_str::<QuestionResult>(raw.get()).ok())
        .map(|result| result.answers)
        .unwrap_or_default();
    asked
        .questions
        .iter()
        .map(|question| {
            let values = match answers.get(&question.prompt) {
                Some(AnswerValue::One(text)) => split_labels(question, text),
                Some(AnswerValue::Many(values)) => values.clone(),
                None => Vec::new(),
            };
            answered_from_labels(question, &values)
        })
        .collect()
}

fn edit_change(raw: &RawValue, path: String) -> Option<alethe_proto::model::FileChange> {
    let result: EditResult<'_> = serde_json::from_str(raw.get()).ok()?;
    if result.kind.as_deref() == Some("create") && result.patch.is_empty() {
        return Some(whole_file(
            path,
            result.content.as_deref().unwrap_or(""),
            true,
        ));
    }
    if result.patch.is_empty() {
        return None;
    }
    let lines = result.patch.into_iter().flat_map(|hunk| {
        let header = hunk_header(
            hunk.old_start,
            hunk.old_lines,
            hunk.new_start,
            hunk.new_lines,
        );
        std::iter::once(header).chain(hunk.lines.into_iter().map(|line| DiffLine::parse(&line)))
    });
    Some(file_change(path, lines))
}
