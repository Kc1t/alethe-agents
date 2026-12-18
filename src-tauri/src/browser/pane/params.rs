//! Pure builders and readers for the CDP messages a pane sends and receives.

use serde::Serialize;
use serde_json::{json, Value};

use super::{FramePayload, KeyInput, MouseInput, BUTTONS, DEFAULT_QUALITY, KEY_KINDS, MOUSE_KINDS};

pub const TARGET_OPENED_EVENT: &str = "browser-cdp://target-opened";

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenedPage {
    pub target_id: String,
    pub url: String,
    pub title: String,
}

/// A page worth offering to show. Blank tabs carry nothing to look at, and a target that is not a
/// page cannot be rendered at all.
pub fn opened_page_from(params: &Value) -> Option<OpenedPage> {
    let info = params.get("targetInfo")?;
    if info.get("type").and_then(Value::as_str)? != "page" {
        return None;
    }
    let url = info.get("url").and_then(Value::as_str).unwrap_or_default();
    if url.is_empty() || url == "about:blank" {
        return None;
    }
    Some(OpenedPage {
        target_id: info.get("targetId").and_then(Value::as_str)?.to_string(),
        url: url.to_string(),
        title: info
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_string(),
    })
}

pub fn frame_event_name(pane_id: &str) -> String {
    format!("browser-cdp://frame/{pane_id}")
}

pub fn screencast_params(width: u32, height: u32) -> Value {
    json!({
        "format": "jpeg",
        "quality": DEFAULT_QUALITY,
        "maxWidth": width.max(1),
        "maxHeight": height.max(1),
        "everyNthFrame": 1
    })
}

/// The viewport is pinned to the pane so a canvas pixel maps to a page pixel without a correction
/// factor, which is what keeps click coordinates honest.
pub fn device_metrics_params(width: u32, height: u32) -> Value {
    json!({
        "width": width.max(1),
        "height": height.max(1),
        "deviceScaleFactor": 0,
        "mobile": false
    })
}

pub fn frame_payload_from(params: &Value) -> Option<FramePayload> {
    let data = params.get("data")?.as_str()?.to_string();
    let metadata = params.get("metadata");
    let number = |key: &str, fallback: f64| {
        metadata
            .and_then(|meta| meta.get(key))
            .and_then(Value::as_f64)
            .unwrap_or(fallback)
    };
    Some(FramePayload {
        data,
        device_width: number("deviceWidth", 0.0),
        device_height: number("deviceHeight", 0.0),
        offset_top: number("offsetTop", 0.0),
        page_scale_factor: number("pageScaleFactor", 1.0),
    })
}

/// Chromium stops sending frames until the previous one is acknowledged, so a missed ack reads as
/// a frozen pane rather than as an error.
pub fn ack_id_from(params: &Value) -> Option<i64> {
    params.get("sessionId").and_then(Value::as_i64)
}

pub fn mouse_params(input: &MouseInput) -> Result<Value, String> {
    if !MOUSE_KINDS.contains(&input.kind.as_str()) {
        return Err(format!("unsupported_mouse_event:{}", input.kind));
    }
    let button = input.button.as_deref().unwrap_or("none");
    if !BUTTONS.contains(&button) {
        return Err(format!("unsupported_mouse_button:{button}"));
    }

    let mut params = json!({
        "type": input.kind,
        "x": input.x,
        "y": input.y,
        "button": button,
        "clickCount": input.click_count.unwrap_or(0),
        "modifiers": input.modifiers.unwrap_or(0)
    });
    if input.kind == "mouseWheel" {
        params["deltaX"] = json!(input.delta_x.unwrap_or(0.0));
        params["deltaY"] = json!(input.delta_y.unwrap_or(0.0));
    }
    Ok(params)
}

pub fn key_params(input: &KeyInput) -> Result<Value, String> {
    if !KEY_KINDS.contains(&input.kind.as_str()) {
        return Err(format!("unsupported_key_event:{}", input.kind));
    }
    let mut params = json!({
        "type": input.kind,
        "modifiers": input.modifiers.unwrap_or(0)
    });
    if let Some(key) = &input.key {
        params["key"] = json!(key);
    }
    if let Some(code) = &input.code {
        params["code"] = json!(code);
    }
    if let Some(text) = &input.text {
        params["text"] = json!(text);
    }
    if let Some(vk) = input.windows_virtual_key_code {
        params["windowsVirtualKeyCode"] = json!(vk);
        params["nativeVirtualKeyCode"] = json!(vk);
    }
    Ok(params)
}

pub fn history_entry_at(history: &Value, delta: i64) -> Option<i64> {
    let current = history.get("currentIndex")?.as_i64()?;
    let entries = history.get("entries")?.as_array()?;
    let index = current.checked_add(delta)?;
    if index < 0 || index as usize >= entries.len() {
        return None;
    }
    entries[index as usize].get("id")?.as_i64()
}
