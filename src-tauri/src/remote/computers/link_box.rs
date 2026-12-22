//! The encryption of what two linked computers say to each other. The remote control server is plain
//! HTTP and a call can start an agent, so every message travels in a box only the other side opens.

use base64::{engine::general_purpose::STANDARD, Engine};
use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, CHACHA20_POLY1305, NONCE_LEN};
use ring::hkdf::{Salt, HKDF_SHA256};
use ring::rand::{SecureRandom, SystemRandom};
use serde_json::{Map, Value};

const VERSION: &str = "alethe-link/1";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Purpose {
    Pair,
    Call,
    /// Between a link request and the link it ends in.
    Link,
}

impl Purpose {
    fn as_str(self) -> &'static str {
        match self {
            Self::Pair => "pair",
            Self::Call => "call",
            Self::Link => "link",
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum Direction {
    Request,
    Reply,
}

impl Direction {
    fn as_str(self) -> &'static str {
        match self {
            Self::Request => "request",
            Self::Reply => "reply",
        }
    }
}

/// Seals and opens boxes with the key both sides derive from `secret`.
pub(super) struct LinkBox {
    key: LessSafeKey,
    purpose: Purpose,
}

impl LinkBox {
    pub(super) fn new(secret: &str, purpose: Purpose) -> Result<Self, String> {
        let info = format!("{VERSION} {}", purpose.as_str());
        let info = [info.as_bytes()];
        let derived = Salt::new(HKDF_SHA256, &[]).extract(secret.as_bytes());
        let key = derived
            .expand(&info, &CHACHA20_POLY1305)
            .map(UnboundKey::from)
            .map_err(|_| "the key of this link could not be derived".to_string())?;
        Ok(Self {
            key: LessSafeKey::new(key),
            purpose,
        })
    }

    /// Ties a box to what it is for, so a request can never pass as its own reply.
    fn label(&self, direction: Direction) -> Aad<Vec<u8>> {
        let text = format!("{VERSION} {} {}", self.purpose.as_str(), direction.as_str());
        Aad::from(text.into_bytes())
    }

    pub(super) fn seal(
        &self,
        message: &Map<String, Value>,
        direction: Direction,
    ) -> Result<String, String> {
        let mut nonce = [0; NONCE_LEN];
        SystemRandom::new()
            .fill(&mut nonce)
            .map_err(|_| "no random numbers available".to_string())?;
        let plaintext = serde_json::to_vec(message).map_err(|error| error.to_string())?;
        self.seal_with(plaintext, direction, nonce)
    }

    pub(super) fn seal_with(
        &self,
        plaintext: Vec<u8>,
        direction: Direction,
        nonce: [u8; NONCE_LEN],
    ) -> Result<String, String> {
        let mut data = plaintext;
        self.key
            .seal_in_place_append_tag(
                Nonce::assume_unique_for_key(nonce),
                self.label(direction),
                &mut data,
            )
            .map_err(|_| "the message could not be encrypted".to_string())?;
        let mut boxed = nonce.to_vec();
        boxed.extend(data);
        Ok(STANDARD.encode(boxed))
    }

    /// `None` when it was not sealed with this secret for this purpose and direction.
    pub(super) fn open(&self, sealed: &str, direction: Direction) -> Option<Map<String, Value>> {
        let data = STANDARD.decode(sealed).ok()?;
        let (nonce, ciphertext) = data.split_first_chunk::<NONCE_LEN>()?;
        let mut ciphertext = ciphertext.to_vec();
        let plaintext = self
            .key
            .open_in_place(
                Nonce::assume_unique_for_key(*nonce),
                self.label(direction),
                &mut ciphertext,
            )
            .ok()?;
        serde_json::from_slice(plaintext).ok()
    }
}
