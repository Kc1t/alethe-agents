//! Text-to-speech servers the person runs themselves (OpenAI-compatible or Fish Speech), reached
//! over HTTP on this computer or the local network. The app keeps the list and the keys; the
//! engine gets one server and its key per request.

pub mod adapter;
pub mod error;
pub mod id;
pub mod netpolicy;
pub mod store;
