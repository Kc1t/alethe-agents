//! Cloud speech providers. Keys stay in the OS keychain; the speech requests themselves run in
//! the voice engine, which asks the app for a key each time it needs one. The provider list, the
//! catalog and the shared HTTP client come from `alethe-voice-common`.

pub use alethe_voice_common::providers::{catalog, http, openrouter, CloudProvider};

pub mod commands;
pub mod keys;
