//! The bodies of the three link routes. Everything in them came from the network.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde::{Deserialize, Serialize};

use super::handshake::{Picked, Value32};

pub(super) const VERSION: u32 = 1;
pub(super) const ASK: &str = "/api/computers/link/ask";
pub(super) const SHOW: &str = "/api/computers/link/show";
pub(super) const RESULT: &str = "/api/computers/link/result";
/// Well above a name of 48 characters in any script.
const TEXT_BYTES: usize = 256;

/// Who a computer says it is.
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct Caller {
    pub machine_id: String,
    pub name: String,
    pub platform: String,
}

impl Caller {
    pub(super) fn is_plausible(&self) -> bool {
        !self.machine_id.is_empty()
            && [&self.machine_id, &self.name, &self.platform]
                .iter()
                .all(|text| text.len() <= TEXT_BYTES)
    }
}

#[derive(Deserialize, Serialize)]
pub(super) struct Ask {
    pub version: u32,
    pub computer: Caller,
    /// Hides what the asking side picked until the other side picked too.
    pub commitment: String,
}

#[derive(Deserialize, Serialize)]
pub(super) struct AskReply {
    pub request: String,
    pub computer: Caller,
    pub key: String,
    pub nonce: String,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Show {
    pub request: String,
    pub key: String,
    pub nonce: String,
}

#[derive(Deserialize, Serialize)]
pub(super) struct ResultBody {
    pub request: String,
    #[serde(rename = "box")]
    pub sealed: String,
}

/// What the person at the computer that asked did so far.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Says {
    /// Still comparing the two numbers.
    Wait,
    Same,
    Cancel,
}

/// What came of the request at the computer that was asked.
#[derive(Clone, Copy, Debug, Deserialize, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) enum Outcome {
    Waiting,
    Accepted,
    Refused,
    Linked,
}

pub(super) fn encode(value: &Value32) -> String {
    STANDARD.encode(value)
}

pub(super) fn decode(text: &str) -> Option<Value32> {
    STANDARD.decode(text).ok()?.try_into().ok()
}

pub(super) fn picked(key: &str, nonce: &str) -> Option<Picked> {
    Some(Picked {
        key: decode(key)?,
        nonce: decode(nonce)?,
    })
}
