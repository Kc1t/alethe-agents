//! What the live jobs feed sends: the board, plus only the jobs that changed since the last push.

use std::collections::HashMap;

use serde_json::Value;

#[derive(Default)]
pub(super) struct SnapshotFeed {
    sent: HashMap<String, Value>,
}

impl SnapshotFeed {
    pub(super) fn update(&mut self, mut snapshot: Value) -> Value {
        let jobs = match snapshot.get_mut("jobs").map(Value::take) {
            Some(Value::Array(jobs)) => jobs,
            _ => Vec::new(),
        };
        let mut order = Vec::with_capacity(jobs.len());
        let mut changed = Vec::new();
        let mut current = HashMap::with_capacity(jobs.len());
        for job in jobs {
            let Some(id) = job.get("id").and_then(Value::as_str).map(str::to_owned) else {
                continue;
            };
            order.push(Value::String(id.clone()));
            if self.sent.get(&id) != Some(&job) {
                changed.push(job.clone());
            }
            current.insert(id, job);
        }
        self.sent = current;
        snapshot["jobs"] = Value::Array(changed);
        snapshot["order"] = Value::Array(order);
        snapshot
    }
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn board(jobs: Value) -> Value {
        json!({ "jobs": jobs, "running": 1 })
    }

    #[test]
    fn sends_every_job_first_and_then_only_the_changed_ones() {
        let mut feed = SnapshotFeed::default();
        let first =
            board(json!([{ "id": "a", "status": "running" }, { "id": "b", "status": "done" }]));
        assert_eq!(feed.update(first.clone())["jobs"], first["jobs"]);

        let next = feed.update(board(
            json!([{ "id": "a", "status": "done" }, { "id": "b", "status": "done" }]),
        ));
        assert_eq!(next["jobs"], json!([{ "id": "a", "status": "done" }]));
        assert_eq!(next["order"], json!(["a", "b"]));
        assert_eq!(next["running"], 1);
    }

    #[test]
    fn a_removed_job_leaves_the_order_and_is_sent_whole_if_it_returns() {
        let mut feed = SnapshotFeed::default();
        let both = board(json!([{ "id": "a" }, { "id": "b" }]));
        feed.update(both.clone());

        let removed = feed.update(board(json!([{ "id": "b" }])));
        assert_eq!(removed["order"], json!(["b"]));
        assert_eq!(removed["jobs"], json!([]));

        assert_eq!(feed.update(both)["jobs"], json!([{ "id": "a" }]));
    }
}
