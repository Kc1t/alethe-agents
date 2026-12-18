//! Cloud speech providers: the provider list, the shared HTTP client and the public model catalog.
//! Keys stay in the app's OS keychain; the engine asks the app for one per request.

pub mod catalog;
pub mod http;
pub mod openrouter;

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CloudProvider {
    Openai,
    Elevenlabs,
    Gemini,
    Openrouter,
}

impl CloudProvider {
    pub const ALL: [CloudProvider; 4] = [
        CloudProvider::Openai,
        CloudProvider::Elevenlabs,
        CloudProvider::Gemini,
        CloudProvider::Openrouter,
    ];

    pub fn id(self) -> &'static str {
        match self {
            Self::Openai => "openai",
            Self::Elevenlabs => "elevenlabs",
            Self::Gemini => "gemini",
            Self::Openrouter => "openrouter",
        }
    }
}

/// The chat models offered for speech-to-text, with the label the model list shows.
pub const CHAT_AUDIO_MODELS: [(&str, &str); 2] = [
    ("openai/gpt-audio-mini", "OpenAI: GPT Audio Mini"),
    (
        "google/gemini-3.1-flash-lite",
        "Google: Gemini 3.1 Flash Lite",
    ),
];

pub fn is_chat_audio_model(model: &str) -> bool {
    CHAT_AUDIO_MODELS.iter().any(|(id, _)| *id == model)
}
