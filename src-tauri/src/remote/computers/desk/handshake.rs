//! What two computers compute from a link request: the number both show and the secret of the link.
//! The contract is section 4 of `docs/COMPUTER_LINK.md`.
//!
//! Each side picks an X25519 key and a random number for this request alone. The one that asks sends
//! only a commitment to its pair first, so neither side, and nobody in between, can choose values
//! after seeing the other's to make two different requests show the same number.

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ring::agreement::{agree_ephemeral, EphemeralPrivateKey, UnparsedPublicKey, X25519};
use ring::digest::{Context, SHA256};
use ring::hkdf::{Salt, HKDF_SHA256};
use ring::rand::{SecureRandom, SystemRandom};

pub(super) const VALUE_BYTES: usize = 32;
const COMMIT: &str = "alethe-link/1 commit";
const TRANSCRIPT: &str = "alethe-link/1 transcript";
const CODE: &str = "alethe-link/1 code";
const SECRET: &str = "alethe-link/1 secret";
const CODES: u64 = 1_000_000;

pub(super) type Value32 = [u8; VALUE_BYTES];

/// The public half of what one side picked, as it travels.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) struct Picked {
    pub key: Value32,
    pub nonce: Value32,
}

impl Picked {
    pub(super) fn commitment(&self) -> Value32 {
        digest(&[COMMIT.as_bytes(), &self.key, &self.nonce])
    }
}

/// One side of a request: who it says it is, exactly as it was sent, and what it picked.
pub(super) struct Side<'a> {
    pub machine_id: &'a str,
    pub name: &'a str,
    pub platform: &'a str,
    pub picked: Picked,
}

/// This computer's side of the exchange. The private key can only be used once.
pub(super) struct OwnKey {
    private: EphemeralPrivateKey,
    pub picked: Picked,
}

impl OwnKey {
    pub(super) fn new() -> Result<Self, String> {
        let failed = |_| "no random numbers available".to_string();
        let random = SystemRandom::new();
        let private = EphemeralPrivateKey::generate(&X25519, &random).map_err(failed)?;
        let public = private.compute_public_key().map_err(failed)?;
        let key = Value32::try_from(public.as_ref()).map_err(|_| "unexpected key".to_string())?;
        let mut nonce = [0; VALUE_BYTES];
        random.fill(&mut nonce).map_err(failed)?;
        Ok(Self {
            private,
            picked: Picked { key, nonce },
        })
    }

    /// `None` when the other key is not a usable one.
    pub(super) fn agree(
        self,
        theirs: Value32,
        asks: &Side<'_>,
        answers: &Side<'_>,
    ) -> Option<Agreed> {
        let theirs = UnparsedPublicKey::new(&X25519, theirs);
        agree_ephemeral(self.private, &theirs, |shared| {
            Agreed::from_shared(shared, asks, answers)
        })
        .ok()?
    }
}

/// No `Debug`: a log line must never be able to print the secret.
#[derive(Clone)]
pub(super) struct Agreed {
    /// Six digits, the same on both screens unless somebody sits in between.
    pub code: String,
    /// The secret of the link, in the format every link has.
    pub secret: String,
}

impl Agreed {
    pub(super) fn from_shared(shared: &[u8], asks: &Side<'_>, answers: &Side<'_>) -> Option<Self> {
        let transcript = transcript(asks, answers);
        let code = digest(&[CODE.as_bytes(), &transcript]);
        let (first, _) = code.split_first_chunk::<8>()?;
        let mut secret = [0; VALUE_BYTES];
        Salt::new(HKDF_SHA256, &transcript)
            .extract(shared)
            .expand(&[SECRET.as_bytes()], HKDF_SHA256)
            .and_then(|derived| derived.fill(&mut secret))
            .ok()?;
        Some(Self {
            code: format!("{:06}", u64::from_be_bytes(*first) % CODES),
            secret: URL_SAFE_NO_PAD.encode(secret),
        })
    }
}

/// Everything either side said, each part after its length so no two requests read the same.
pub(super) fn transcript(asks: &Side<'_>, answers: &Side<'_>) -> Value32 {
    let mut parts: Vec<&[u8]> = vec![TRANSCRIPT.as_bytes()];
    for side in [asks, answers] {
        parts.extend([
            side.machine_id.as_bytes(),
            side.name.as_bytes(),
            side.platform.as_bytes(),
            &side.picked.key,
            &side.picked.nonce,
        ]);
    }
    let mut context = Context::new(&SHA256);
    for part in parts {
        context.update(&(part.len() as u32).to_be_bytes());
        context.update(part);
    }
    finished(context)
}

fn digest(parts: &[&[u8]]) -> Value32 {
    let mut context = Context::new(&SHA256);
    for part in parts {
        context.update(part);
    }
    finished(context)
}

fn finished(context: Context) -> Value32 {
    let mut value = [0; VALUE_BYTES];
    value.copy_from_slice(context.finish().as_ref());
    value
}
