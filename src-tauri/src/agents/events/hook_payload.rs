// Hook bodies passed on to the window as `agent-hook` events.

use serde::Serialize;
use serde_json::value::RawValue;
use std::collections::BTreeMap;

/// A `tool_response` longer than this (raw JSON bytes) is cut down before it reaches the window.
/// Responses carry whole file reads and command output, up to the 1 MB body limit, and no listener
/// reads more than a short summary and a few ids from them.
pub(super) const TOOL_RESPONSE_EMIT_LIMIT: usize = 16 * 1024;
/// Longest string, in characters, kept in a cut-down `tool_response`.
const TRUNCATED_STRING_CHARS: usize = 1024;
const TOOL_RESPONSE_FIELD: &str = "tool_response";
const EVENT_NAME_FIELD: &str = "hook_event_name";
const AGENT_HOOK_EVENT: &str = "agent-hook";
/// Set on a payload whose `tool_response` was cut down, so a listener can tell.
pub(super) const TOOL_RESPONSE_TRUNCATED_FIELD: &str = "toolResponseTruncated";

type RawFields = BTreeMap<String, Box<RawValue>>;

/// A hook body with its top-level fields kept as raw JSON: a large `tool_input` or
/// `tool_response` is neither parsed into a tree nor rebuilt when the payload is emitted.
#[derive(Serialize)]
#[serde(transparent)]
pub(super) struct HookPayload {
    fields: RawFields,
}

impl HookPayload {
    /// Reads a hook body, which must be a JSON object, and cuts down an oversized `tool_response`.
    pub(super) fn parse(body: &str) -> Result<Self, serde_json::Error> {
        let mut payload = Self {
            fields: serde_json::from_str(body)?,
        };
        payload.compact_tool_response();
        Ok(payload)
    }

    /// The `hook_event_name` field, or an empty string when it is missing or not a string.
    pub(super) fn event_name(&self) -> String {
        self.fields
            .get(EVENT_NAME_FIELD)
            .and_then(|raw| serde_json::from_str::<String>(raw.get()).ok())
            .unwrap_or_default()
    }

    /// A top-level string field.
    pub(super) fn string(&self, key: &str) -> Option<String> {
        self.fields
            .get(key)
            .and_then(|raw| serde_json::from_str::<String>(raw.get()).ok())
    }

    /// A top-level field as raw JSON text.
    pub(super) fn raw(&self, key: &str) -> Option<&str> {
        self.fields.get(key).map(|raw| raw.get())
    }

    pub(super) fn insert<T: Serialize + ?Sized>(&mut self, key: &str, value: &T) {
        if let Ok(raw) = serde_json::value::to_raw_value(value) {
            self.fields.insert(key.to_string(), raw);
        }
    }

    fn compact_tool_response(&mut self) {
        let Some(raw) = self.fields.get(TOOL_RESPONSE_FIELD) else {
            return;
        };
        if raw.get().len() <= TOOL_RESPONSE_EMIT_LIMIT {
            return;
        }
        let compact = compact_raw(raw.get());
        self.fields.insert(TOOL_RESPONSE_FIELD.to_string(), compact);
        self.insert(TOOL_RESPONSE_TRUNCATED_FIELD, &true);
    }
}

/// Keeps an object's top-level numbers, booleans, nulls and (cut) strings, and drops its nested
/// objects and arrays. A string is cut; anything else becomes `null`.
fn compact_raw(raw: &str) -> Box<RawValue> {
    let null = || RawValue::from_string("null".to_string()).expect("null is valid JSON");
    if let Ok(fields) = serde_json::from_str::<RawFields>(raw) {
        let kept: RawFields = fields
            .into_iter()
            .filter_map(|(key, value)| compact_scalar(&value).map(|value| (key, value)))
            .collect();
        return serde_json::value::to_raw_value(&kept).unwrap_or_else(|_| null());
    }
    compact_scalar_or_string(raw).unwrap_or_else(null)
}

fn compact_scalar(raw: &RawValue) -> Option<Box<RawValue>> {
    match raw.get().as_bytes().first() {
        Some(b'{') | Some(b'[') | None => None,
        _ => compact_scalar_or_string(raw.get()),
    }
}

fn compact_scalar_or_string(raw: &str) -> Option<Box<RawValue>> {
    if raw.starts_with('"') {
        let text = serde_json::from_str::<String>(raw).ok()?;
        let cut = crate::sessions::claude::truncate_chars(&text, TRUNCATED_STRING_CHARS);
        return serde_json::value::to_raw_value(&cut).ok();
    }
    if raw.starts_with('{') || raw.starts_with('[') {
        return None;
    }
    RawValue::from_string(raw.to_string()).ok()
}

/// Emits a hook to the window, logging when the window cannot take it.
pub(super) fn emit(app: &tauri::AppHandle, payload: &HookPayload) {
    use tauri::Emitter;
    if app.emit(AGENT_HOOK_EVENT, payload).is_err() {
        let _ = crate::system::logging::record_app_event(
            "agent.hook".to_string(),
            "could not emit agent-hook".to_string(),
        );
    }
}

#[cfg(test)]
mod tests {
    use super::{HookPayload, TOOL_RESPONSE_EMIT_LIMIT, TOOL_RESPONSE_TRUNCATED_FIELD};
    use serde_json::{json, Value};

    fn emitted(payload: &HookPayload) -> Value {
        serde_json::to_value(payload).expect("payload serializes")
    }

    #[test]
    fn a_small_payload_passes_through_with_added_fields() {
        let body = r#"{"hook_event_name":"PostToolUse","tool_name":"Bash","tool_input":{"command":"ls"},"tool_response":{"stdout":"a\nb"}}"#;
        let mut payload = HookPayload::parse(body).expect("object body");
        payload.insert("plannerId", "pty-1");
        payload.insert("voiceOnly", &true);
        assert_eq!(payload.event_name(), "PostToolUse");
        let value = emitted(&payload);
        assert_eq!(value["tool_input"], json!({ "command": "ls" }));
        assert_eq!(value["tool_response"], json!({ "stdout": "a\nb" }));
        assert_eq!(value["plannerId"], json!("pty-1"));
        assert_eq!(value["voiceOnly"], json!(true));
        assert!(value.get(TOOL_RESPONSE_TRUNCATED_FIELD).is_none());
    }

    #[test]
    fn a_large_tool_response_keeps_its_ids_and_loses_its_bulk() {
        let output = "x".repeat(TOOL_RESPONSE_EMIT_LIMIT * 4);
        let body = json!({
            "hook_event_name": "PostToolUse",
            "tool_input": { "command": "build", "run_in_background": true },
            "tool_response": {
                "backgroundTaskId": "task-7",
                "interrupted": false,
                "stdout": output,
                "structuredPatch": [{ "lines": [output.clone()] }]
            }
        })
        .to_string();
        let value = emitted(&HookPayload::parse(&body).expect("object body"));
        let response = &value["tool_response"];
        assert_eq!(response["backgroundTaskId"], json!("task-7"));
        assert_eq!(response["interrupted"], json!(false));
        assert!(response.get("structuredPatch").is_none());
        assert!(
            response["stdout"]
                .as_str()
                .expect("cut string")
                .chars()
                .count()
                <= 1025
        );
        assert_eq!(value[TOOL_RESPONSE_TRUNCATED_FIELD], json!(true));
        assert_eq!(value["tool_input"]["run_in_background"], json!(true));
    }

    #[test]
    fn a_large_string_tool_response_is_cut() {
        let text = "é".repeat(TOOL_RESPONSE_EMIT_LIMIT);
        let body = json!({ "hook_event_name": "PostToolUse", "tool_response": text }).to_string();
        let value = emitted(&HookPayload::parse(&body).expect("object body"));
        let cut = value["tool_response"].as_str().expect("string kept");
        assert!(cut.starts_with("éé") && cut.ends_with('…'));
    }

    #[test]
    fn a_body_that_is_not_an_object_is_rejected() {
        assert!(HookPayload::parse("[1,2]").is_err());
        assert!(HookPayload::parse("not json").is_err());
    }

    #[test]
    fn a_missing_or_odd_event_name_reads_empty() {
        let payload = HookPayload::parse(r#"{"hook_event_name":3}"#).expect("object body");
        assert_eq!(payload.event_name(), "");
    }
}
