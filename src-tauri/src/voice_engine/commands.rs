//! The voice commands the webview calls. Each keeps its name and arguments and hands the
//! arguments, as the webview sent them, to the engine command of the same name.

use serde_json::value::RawValue;
use serde_json::Value;
use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, State, WebviewWindow};

use super::VoiceEngine;

type Answer = Result<Box<RawValue>, String>;

fn arguments(request: &Request<'_>) -> Value {
    match request.body() {
        InvokeBody::Json(value) => value.clone(),
        InvokeBody::Raw(_) => Value::Null,
    }
}

macro_rules! forward {
    ($($name:ident),* $(,)?) => {
        $(
            #[tauri::command]
            pub async fn $name(
                app: AppHandle,
                engine: State<'_, VoiceEngine>,
                request: Request<'_>,
            ) -> Answer {
                let params = arguments(&request);
                engine.call(&app, stringify!($name), params).await
            }
        )*
    };
}

forward!(
    speech_list_models,
    speech_list_input_devices,
    speech_model_states,
    speech_download_model,
    speech_pause_download,
    speech_cancel_download,
    speech_delete_model,
    speech_start_capture,
    speech_prepare_vad,
    speech_vad_status,
    speech_capture_level,
    speech_stop_capture,
    speech_prepare,
    speech_stop_and_transcribe,
    speech_transcribe_partial,
    speech_transcribe,
    speech_hub_search,
    speech_hub_resolve,
    tts_speak,
    tts_stop,
    tts_voices,
    voice_servers_test,
);

/// Commands only the main window may call (the voice HUD must not drive narration).
macro_rules! forward_main_only {
    ($($name:ident),* $(,)?) => {
        $(
            #[tauri::command]
            pub async fn $name(
                webview: WebviewWindow,
                app: AppHandle,
                engine: State<'_, VoiceEngine>,
                request: Request<'_>,
            ) -> Answer {
                crate::voice_hud::require_window(webview.label(), "main")?;
                let params = arguments(&request);
                engine.call(&app, stringify!($name), params).await
            }
        )*
    };
}

forward_main_only!(tts_prefetch, tts_pause, tts_resume, tts_set_muted);
