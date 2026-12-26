//! Codex rollouts (`~/.codex/sessions/YYYY/MM/DD/rollout-*.jsonl`). Current versions record each
//! finished turn item as an `event_msg` `item_completed` (user and agent messages, commands, file
//! changes, MCP calls); older ones wrote `user_message`, `agent_message` and `exec_command_end`
//! events instead. Both are read, and they never appear in the same file.

use std::borrow::Cow;
use std::collections::BTreeMap;

use alethe_proto::model::{Answered, StatusKind, TimelineChange};
use serde::Deserialize;
use serde_json::value::RawValue;

use super::tools::{
    labeled, output_detail, question_set, relative, title, unified_diff, whole_file, Ask,
};
use super::{parse_time, progress, Mapper, PendingTool};
use crate::remote::v2::timeline::{clip, Phase, Timeline};

const QUESTION_TOOLS: [&str; 2] = ["request_user_input", "request_user_input_async"];
const PLAN_TOOL: &str = "update_plan";

#[derive(Deserialize)]
struct Line<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(default, borrow)]
    timestamp: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    payload: Option<&'a RawValue>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Payload<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(borrow)]
    item: Option<&'a RawValue>,
    #[serde(borrow)]
    message: Option<Cow<'a, str>>,
    #[serde(borrow)]
    name: Option<Cow<'a, str>>,
    #[serde(borrow)]
    arguments: Option<Cow<'a, str>>,
    #[serde(borrow)]
    call_id: Option<Cow<'a, str>>,
    #[serde(borrow)]
    command: Option<&'a RawValue>,
    exit_code: Option<i64>,
    #[serde(borrow)]
    aggregated_output: Option<Cow<'a, str>>,
    #[serde(borrow)]
    stderr: Option<Cow<'a, str>>,
    images: Option<Vec<serde::de::IgnoredAny>>,
}

#[derive(Deserialize)]
struct Item<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(default, borrow)]
    id: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    content: Option<&'a RawValue>,
    #[serde(default, borrow)]
    command: Option<&'a RawValue>,
    #[serde(default, borrow)]
    parsed_cmd: Option<&'a RawValue>,
    #[serde(default, borrow)]
    status: Option<Cow<'a, str>>,
    #[serde(default)]
    exit_code: Option<i64>,
    #[serde(default, borrow)]
    aggregated_output: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    changes: Option<&'a RawValue>,
    #[serde(default, borrow)]
    server: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    tool: Option<Cow<'a, str>>,
}

#[derive(Deserialize)]
struct Part<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(default, borrow)]
    text: Option<Cow<'a, str>>,
}

#[derive(Deserialize)]
struct ParsedCommand<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(default, borrow)]
    cmd: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    name: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    path: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    query: Option<Cow<'a, str>>,
}

#[derive(Deserialize)]
struct Change<'a> {
    #[serde(rename = "type", borrow)]
    kind: Cow<'a, str>,
    #[serde(default, borrow)]
    content: Option<Cow<'a, str>>,
    #[serde(default, borrow)]
    unified_diff: Option<Cow<'a, str>>,
}

#[derive(Deserialize)]
struct QuestionArgs {
    #[serde(default)]
    questions: Vec<CodexAsk>,
}

#[derive(Deserialize)]
struct CodexAsk {
    #[serde(default)]
    question: Option<String>,
    #[serde(default)]
    title: Option<String>,
    #[serde(default)]
    header: Option<String>,
    #[serde(default)]
    options: Vec<CodexOption>,
    #[serde(default, rename = "multiSelect")]
    multi_select: bool,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum CodexOption {
    Label(String),
    Full {
        label: String,
        #[serde(default)]
        description: Option<String>,
    },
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
    let Some(payload) = record
        .payload
        .and_then(|raw| serde_json::from_str::<Payload<'_>>(raw.get()).ok())
    else {
        return;
    };
    let at = record.timestamp.as_deref().and_then(parse_time);
    let fallback_id = format!("line:{offset}");
    match (record.kind.as_ref(), payload.kind.as_ref()) {
        ("event_msg", "item_completed") => {
            if let Some(item) = payload
                .item
                .and_then(|raw| serde_json::from_str::<Item<'_>>(raw.get()).ok())
            {
                completed_item(mapper, timeline, &item, at, offset, out);
            }
        }
        ("event_msg", "task_started") => timeline.work(at),
        ("event_msg", "task_complete") => timeline.turn_ended(Phase::Idle, at, out),
        ("event_msg", "turn_aborted") => {
            timeline.status(
                &fallback_id,
                at,
                offset,
                "Interrupted",
                StatusKind::Warning,
                out,
            );
            timeline.turn_ended(Phase::Interrupted, at, out);
        }
        ("event_msg", "error") => {
            let text = clip(payload.message.as_deref().unwrap_or("Error").trim(), 300);
            timeline.status(&fallback_id, at, offset, &text, StatusKind::Error, out);
            timeline.turn_ended(Phase::Failed(text), at, out);
        }
        ("event_msg", "user_message") => {
            let text = payload.message.as_deref().unwrap_or("");
            let images = payload.images.as_ref().map_or(0, Vec::len) as u32;
            if !text.trim().is_empty() || images > 0 {
                timeline.user_message(&fallback_id, at, offset, text, images, out);
            }
        }
        ("event_msg", "agent_message") => {
            let text = payload.message.as_deref().unwrap_or("");
            timeline.agent_text(&fallback_id, at, offset, text, out);
        }
        ("event_msg", "exec_command_begin") => {
            let call = payload.call_id.as_deref().unwrap_or(&fallback_id);
            let command = payload.command.map(command_text).unwrap_or_default();
            timeline.tool_started(call, at, offset, command_or_default(&command), out);
        }
        ("event_msg", "exec_command_end") => {
            let call = payload.call_id.as_deref().unwrap_or(&fallback_id);
            let command = payload.command.map(command_text).unwrap_or_default();
            let ok = payload.exit_code == Some(0);
            let output = payload
                .aggregated_output
                .as_deref()
                .or(payload.stderr.as_deref())
                .unwrap_or("");
            let detail = (!ok).then(|| output_detail(output)).flatten();
            // Codex writes no start for a command: it is seen only once it ended.
            timeline.tool_started(call, at, offset, command_or_default(&command), out);
            timeline.tool_finished(call, ok, detail, out);
        }
        ("response_item", "function_call") => {
            let name = payload.name.as_deref().unwrap_or("");
            if name == PLAN_TOOL {
                let plan = payload.arguments.as_deref().and_then(progress::codex_plan);
                timeline.planned(at, plan);
            }
            if QUESTION_TOOLS.contains(&name) {
                if let (Some(call), Some(arguments)) =
                    (payload.call_id.as_deref(), payload.arguments.as_deref())
                {
                    ask(mapper, timeline, call, arguments, at, offset, out);
                }
            }
        }
        ("response_item", "function_call_output") => {
            let Some(call) = payload.call_id.as_deref() else {
                return;
            };
            if let Some(PendingTool::Question) = mapper.take(call) {
                let count = timeline
                    .question_set(call)
                    .map_or(0, |set| set.questions.len());
                let answers = vec![
                    Answered {
                        option_ids: Vec::new(),
                        text: None,
                    };
                    count
                ];
                timeline.answered(call, &answers, out);
            }
        }
        _ => {}
    }
}

fn completed_item(
    mapper: &Mapper,
    timeline: &mut Timeline,
    item: &Item<'_>,
    at: Option<u64>,
    offset: u64,
    out: &mut Vec<TimelineChange>,
) {
    let fallback_id = format!("line:{offset}");
    let id = item.id.as_deref().unwrap_or(&fallback_id);
    match item.kind.as_ref() {
        "UserMessage" => {
            let parts = parts(item.content);
            let text = joined_text(&parts);
            let images = parts
                .iter()
                .filter(|part| part.kind.contains("image"))
                .count() as u32;
            if !text.trim().is_empty() || images > 0 {
                timeline.user_message(id, at, offset, &text, images, out);
            }
        }
        "AgentMessage" => {
            let text = joined_text(&parts(item.content));
            timeline.agent_text(id, at, offset, &text, out);
        }
        "CommandExecution" => {
            let ok =
                item.status.as_deref() == Some("completed") && item.exit_code.unwrap_or(0) == 0;
            let detail = (!ok)
                .then(|| item.aggregated_output.as_deref().and_then(output_detail))
                .flatten();
            let step = command_title(item, &mapper.cwd);
            timeline.tool_started(id, at, offset, step, out);
            timeline.tool_finished(id, ok, detail, out);
        }
        "McpToolCall" => {
            let server = item.server.as_deref().unwrap_or("mcp");
            let tool = item.tool.as_deref().unwrap_or("tool");
            let ok = item.status.as_deref() != Some("failed");
            let step = title(&format!("{server}: {}", tool.replace('_', " ")));
            timeline.tool_started(id, at, offset, step, out);
            timeline.tool_finished(id, ok, None, out);
        }
        "FileChange" => {
            let Some(changes) = item.changes.and_then(|raw| {
                serde_json::from_str::<BTreeMap<String, Change<'_>>>(raw.get()).ok()
            }) else {
                return;
            };
            for (index, (path, change)) in changes.into_iter().enumerate() {
                let path = relative(&path, &mapper.cwd);
                let file = match change.kind.as_ref() {
                    "add" => whole_file(path, change.content.as_deref().unwrap_or(""), true),
                    "delete" => whole_file(path, change.content.as_deref().unwrap_or(""), false),
                    _ => unified_diff(path, change.unified_diff.as_deref().unwrap_or("")),
                };
                timeline.file_change(&format!("{id}:{index}"), at, offset, file, out);
            }
        }
        _ => {}
    }
}

fn ask(
    mapper: &mut Mapper,
    timeline: &mut Timeline,
    call: &str,
    arguments: &str,
    at: Option<u64>,
    offset: u64,
    out: &mut Vec<TimelineChange>,
) {
    let Ok(args) = serde_json::from_str::<QuestionArgs>(arguments) else {
        return;
    };
    let asks = args
        .questions
        .into_iter()
        .map(|question| Ask {
            title: question.header.unwrap_or_default(),
            prompt: question.question.or(question.title).unwrap_or_default(),
            options: question
                .options
                .into_iter()
                .map(|option| match option {
                    CodexOption::Label(label) => (label, None),
                    CodexOption::Full { label, description } => (label, description),
                })
                .collect(),
            multiple: question.multi_select,
        })
        .collect();
    if let Some((set, details)) = question_set(call, asks) {
        mapper.remember(call, PendingTool::Question);
        timeline.ask(set, at, offset, details, out);
    }
}

fn parts(raw: Option<&RawValue>) -> Vec<Part<'_>> {
    raw.and_then(|raw| serde_json::from_str(raw.get()).ok())
        .unwrap_or_default()
}

fn joined_text(parts: &[Part<'_>]) -> String {
    parts
        .iter()
        .filter(|part| part.kind.eq_ignore_ascii_case("text"))
        .filter_map(|part| part.text.as_deref())
        .collect::<Vec<_>>()
        .join("\n")
}

fn command_or_default(command: &str) -> String {
    match command.trim() {
        "" => "Command".to_owned(),
        command => title(command),
    }
}

/// `["bash", "-lc", "npm test"]` reads as the script; anything else as its words.
fn command_text(raw: &RawValue) -> String {
    match serde_json::from_str::<Vec<String>>(raw.get()) {
        Ok(parts) => match parts.as_slice() {
            [shell, flag, script] if shell.ends_with("sh") && flag.starts_with('-') => {
                script.clone()
            }
            _ => parts.join(" "),
        },
        Err(_) => serde_json::from_str::<String>(raw.get()).unwrap_or_default(),
    }
}

fn command_title(item: &Item<'_>, cwd: &str) -> String {
    let parsed: Vec<ParsedCommand<'_>> = item
        .parsed_cmd
        .and_then(|raw| serde_json::from_str(raw.get()).ok())
        .unwrap_or_default();
    if let [only] = parsed.as_slice() {
        let path = only.path.as_deref().map(|path| relative(path, cwd));
        match only.kind.as_ref() {
            "read" => return labeled("Read", only.name.as_deref().or(path.as_deref())),
            "list_files" => return labeled("List", path.as_deref()),
            "search" => return labeled("Search", only.query.as_deref()),
            _ => {}
        }
    }
    let text = item
        .command
        .map(command_text)
        .filter(|text| !text.trim().is_empty())
        .or_else(|| {
            parsed
                .first()
                .and_then(|first| first.cmd.as_deref().map(str::to_owned))
        })
        .unwrap_or_else(|| "Command".to_owned());
    title(&text)
}
