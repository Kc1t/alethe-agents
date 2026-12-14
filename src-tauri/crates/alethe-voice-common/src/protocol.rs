//! The wire protocol between the app and the voice engine.
//!
//! The app starts the engine as a child process and the two exchange one JSON object per line
//! over the engine's stdin and stdout; the engine writes its own logs to stderr. Every line is a
//! [`Frame`]. The engine opens with [`Frame::Hello`]. After that:
//!
//! - the app sends [`Frame::Call`] and the engine answers each with [`Frame::Reply`] for the
//!   same `id`;
//! - the engine sends [`Frame::Event`] whenever it has something to tell the webview, and the app
//!   re-emits it under the same name;
//! - the engine sends [`Frame::HostCall`] when it needs something only the app has (a key from
//!   the keychain, a saved server), and the app answers with [`Frame::HostReply`].
//!
//! Errors travel as plain strings, the same text the app's commands always returned.
//!
//! Frames are externally tagged (`{"reply":{...}}`) so a reply's value can stay raw JSON: the app
//! hands it to the webview without parsing it.

use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;
use serde_json::Value;

use crate::providers::CloudProvider;
use crate::servers::store::VoiceServer;

/// Bumped whenever a frame or a method changes in a way an older peer would misread.
pub const PROTOCOL_VERSION: u32 = 1;

/// The reply an engine that is about to exit on its own gives to a call that arrived too late.
/// The app starts a fresh engine and sends the call again.
pub const ENGINE_CLOSING: &str = "engine_closing";

/// One line of the protocol.
#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Frame {
    /// The engine's first line.
    Hello { protocol: u32, version: String },
    /// A command from the app: `method` is the app's command name, `params` its arguments.
    Call {
        id: u64,
        method: String,
        #[serde(default)]
        params: Value,
    },
    /// The engine's answer to [`Frame::Call`].
    Reply(Reply),
    /// Something for the webview, emitted by the app under `event`.
    Event { event: String, payload: Value },
    /// A request from the engine to the app.
    HostCall { id: u64, request: HostRequest },
    /// The app's answer to [`Frame::HostCall`].
    HostReply(Reply),
}

/// An answer to a call: `err` when it failed, otherwise `ok` (absent or `null` for a call
/// that returns nothing).
#[derive(Debug, Serialize, Deserialize)]
pub struct Reply {
    pub id: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ok: Option<Box<RawValue>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub err: Option<String>,
}

impl Reply {
    pub fn ok<T: Serialize>(id: u64, value: &T) -> Self {
        match serde_json::value::to_raw_value(value) {
            Ok(raw) => Self {
                id,
                ok: Some(raw),
                err: None,
            },
            Err(error) => Self::err(id, format!("could not encode the reply: {error}")),
        }
    }

    pub fn err(id: u64, error: impl Into<String>) -> Self {
        Self {
            id,
            ok: None,
            err: Some(error.into()),
        }
    }

    pub fn from_result<T: Serialize>(id: u64, result: Result<T, String>) -> Self {
        match result {
            Ok(value) => Self::ok(id, &value),
            Err(error) => Self::err(id, error),
        }
    }

    pub fn into_result(self) -> Result<Box<RawValue>, String> {
        if let Some(error) = self.err {
            return Err(error);
        }
        match self.ok {
            Some(raw) => Ok(raw),
            None => Ok(RawValue::from_string("null".into()).expect("null is JSON")),
        }
    }
}

/// What the engine can ask the app for.
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum HostRequest {
    /// The key saved for a cloud provider; `null` when none is saved.
    ProviderKey { provider: CloudProvider },
    /// A saved self-hosted server of the active profile and its key, if it has one.
    VoiceServer { id: String },
    /// A line for the app's diagnostics log.
    Log { line: String },
}

/// The answer to [`HostRequest::VoiceServer`].
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ServerWithKey {
    pub server: VoiceServer,
    pub key: Option<String>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn roundtrip(frame: &Frame) -> Frame {
        let line = serde_json::to_string(frame).unwrap();
        assert!(!line.contains('\n'), "a frame is one line: {line}");
        serde_json::from_str(&line).unwrap()
    }

    #[test]
    fn call_and_reply_keep_their_shape() {
        let line = serde_json::to_string(&Frame::Call {
            id: 7,
            method: "tts_stop".into(),
            params: serde_json::json!({}),
        })
        .unwrap();
        assert_eq!(line, r#"{"call":{"id":7,"method":"tts_stop","params":{}}}"#);

        let reply = Frame::Reply(Reply::ok(7, &vec![1, 2]));
        assert_eq!(
            serde_json::to_string(&reply).unwrap(),
            r#"{"reply":{"id":7,"ok":[1,2]}}"#
        );
        match roundtrip(&reply) {
            Frame::Reply(reply) => {
                assert_eq!(reply.id, 7);
                assert_eq!(reply.into_result().unwrap().get(), "[1,2]")
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn a_unit_reply_reads_as_null() {
        let frame = roundtrip(&Frame::Reply(Reply::ok(4, &())));
        match frame {
            Frame::Reply(reply) => assert_eq!(reply.into_result().unwrap().get(), "null"),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn errors_travel_as_text() {
        let reply = Frame::Reply(Reply::err(1, "model not installed"));
        assert_eq!(
            serde_json::to_string(&reply).unwrap(),
            r#"{"reply":{"id":1,"err":"model not installed"}}"#
        );
        match roundtrip(&reply) {
            Frame::Reply(reply) => {
                assert_eq!(reply.into_result().unwrap_err(), "model not installed")
            }
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn a_call_without_params_reads_as_null() {
        let frame: Frame =
            serde_json::from_str(r#"{"call":{"id":2,"method":"tts_stop"}}"#).unwrap();
        match frame {
            Frame::Call { params, .. } => assert!(params.is_null()),
            other => panic!("unexpected {other:?}"),
        }
    }

    #[test]
    fn host_calls_name_what_they_need() {
        let frame = Frame::HostCall {
            id: 3,
            request: HostRequest::ProviderKey {
                provider: CloudProvider::Openai,
            },
        };
        let line = serde_json::to_string(&frame).unwrap();
        assert_eq!(
            line,
            r#"{"host_call":{"id":3,"request":{"kind":"provider_key","provider":"openai"}}}"#
        );
        assert!(matches!(
            roundtrip(&frame),
            Frame::HostCall {
                request: HostRequest::ProviderKey { .. },
                ..
            }
        ));
    }

    #[test]
    fn hello_names_the_protocol() {
        let line = serde_json::to_string(&Frame::Hello {
            protocol: PROTOCOL_VERSION,
            version: "0.1.0".into(),
        })
        .unwrap();
        assert_eq!(line, r#"{"hello":{"protocol":1,"version":"0.1.0"}}"#);
    }
}
