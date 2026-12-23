//! What each request that changes something answered. When an answer is lost, the caller sends the
//! same request again and gets that answer, instead of a second agent or the same message twice.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use serde_json::Value;

const KEPT_MS: u64 = 300_000;
pub(super) const REQUEST_BYTES: usize = 128;

type Answered = Arc<OnceLock<Result<Value, String>>>;

#[derive(Default)]
pub(super) struct Repeats {
    known: Mutex<HashMap<String, (u64, Answered)>>,
}

impl Repeats {
    /// Runs it the first time. Sent again, it waits for that run if it is not over yet.
    pub(super) fn once(
        &self,
        link: &str,
        request: &str,
        now: u64,
        run: impl FnOnce() -> Result<Value, String>,
    ) -> Result<Value, String> {
        let answered = {
            let mut known = self
                .known
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            known.retain(|_, (at, _)| now.saturating_sub(*at) < KEPT_MS);
            let kept = known
                .entry(format!("{link} {request}"))
                .or_insert_with(|| (now, Arc::default()));
            Arc::clone(&kept.1)
        };
        answered.get_or_init(run).clone()
    }
}
