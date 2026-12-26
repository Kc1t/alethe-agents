use super::{guard, Hub};

impl Hub {
    pub fn forget(&self, job_ids: &[String]) {
        let mut state = guard(&self.state);
        for job_id in job_ids {
            state.jobs.remove(job_id);
            state.retired.remove(job_id);
        }
        state.pending.retain(|id| !job_ids.contains(id));
    }
}

#[cfg(test)]
mod tests {
    use super::super::Backend;
    use super::*;
    use serde_json::json;

    #[test]
    fn a_forgotten_job_leaves_nothing_behind() {
        let hub = Hub::default();
        let started = json!({ "method": "turn/started", "params": { "turn": { "id": "t" } } });
        hub.record("job-01", r"D:\work\app", Backend::Codex, &started);
        guard(&hub.state).retired.insert("job-02".into(), 7);

        hub.forget(&["job-01".to_string(), "job-02".to_string()]);

        let state = guard(&hub.state);
        assert!(state.jobs.is_empty());
        assert!(state.retired.is_empty());
        assert!(state.pending.is_empty());
    }
}
