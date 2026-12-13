//! What `spawn_pty` and `restart_pty` answer.

use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpawnPtyResponse {
    pub id: String,
    /// False when an agent's CLI could not be found. The PTY still starts, but its launch fails at
    /// once (`sh -lc "exec 'claude' ..."` exits 127), and the frontend must not take that exit for
    /// a conversation that can no longer be resumed and drop it.
    pub launcher_resolved: bool,
}

impl SpawnPtyResponse {
    pub fn new(id: String, launcher_resolved: bool) -> Self {
        Self {
            id,
            launcher_resolved,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::SpawnPtyResponse;

    #[test]
    fn the_flag_is_sent_in_camel_case() {
        let json = serde_json::to_value(SpawnPtyResponse::new("a".into(), false)).unwrap();
        assert_eq!(
            json,
            serde_json::json!({ "id": "a", "launcherResolved": false })
        );
    }
}
