//! Planners and the job store: registering planners, restoring and persisting jobs.

use super::*;

impl Core {
    /// Called once per agent terminal, so a run can name the session that asked for it.
    pub fn register_planner(&self, mut planner: Planner) {
        {
            let mut inner = guard(&self.inner);
            planner.cwd = planner
                .cwd
                .filter(|cwd| !cwd.trim().is_empty())
                .or_else(|| {
                    inner
                        .planners
                        .get(&planner.id)
                        .and_then(|known| known.cwd.clone())
                });
            inner.planner_seen.insert(planner.id.clone(), now_ms());
            inner.planners.insert(planner.id.clone(), planner);
            self.notify(&inner);
        }
        self.persist();
    }

    pub(super) fn touch_planner(&self, planner_id: &str) {
        let mut inner = guard(&self.inner);
        if inner.planners.contains_key(planner_id) {
            inner.planner_seen.insert(planner_id.to_string(), now_ms());
        }
    }

    pub(super) fn planner_cwd(&self, planner_id: &str) -> Option<String> {
        guard(&self.inner)
            .planners
            .get(planner_id)
            .and_then(|planner| planner.cwd.clone())
    }

    /// Points the core at the file that outlives the app. Loading is separate so the caller decides
    /// whether a fresh instance should adopt the previous session's history.
    pub fn set_store(&self, path: PathBuf) {
        *guard(&self.store) = Some(path);
    }

    pub fn restore(&self) {
        let Some(path) = guard(&self.store).clone() else {
            return;
        };
        let Ok(bytes) = std::fs::read(&path) else {
            return;
        };
        let Ok(value) = serde_json::from_slice::<Value>(&bytes) else {
            return;
        };
        let mut inner = guard(&self.inner);
        for record in value
            .get("jobs")
            .and_then(Value::as_array)
            .unwrap_or(&vec![])
        {
            let Some(job) = Job::from_record(record) else {
                continue;
            };
            let id = job.id.clone();
            inner.job_counter = inner.job_counter.max(trailing_number(&id));
            inner.run_counter = inner.run_counter.max(trailing_number(&job.run_id));
            inner.order.push(id.clone());
            inner.jobs.insert(id, job);
        }
        for record in value
            .get("planners")
            .and_then(Value::as_array)
            .unwrap_or(&vec![])
        {
            let text = |key: &str| {
                record
                    .get(key)
                    .and_then(Value::as_str)
                    .map(ToOwned::to_owned)
            };
            let Some(id) = text("id") else { continue };
            if let Some(seen) = record.get("seenAt").and_then(Value::as_u64) {
                inner.planner_seen.insert(id.clone(), seen);
            }
            inner.planners.insert(
                id.clone(),
                Planner {
                    label: text("label").unwrap_or_else(|| id.clone()),
                    agent: text("agent").unwrap_or_default(),
                    cwd: text("cwd"),
                    orchestrate: false,
                    id,
                },
            );
        }
        if let Some(limit) = value
            .get("settings")
            .and_then(|settings| settings.get("maxConcurrent"))
            .and_then(Value::as_u64)
        {
            inner.max_concurrent = (limit as usize).clamp(1, 16);
        }
        for record in value
            .get("shells")
            .and_then(Value::as_array)
            .unwrap_or(&vec![])
        {
            let Some(shell) = Shell::from_record(record) else {
                continue;
            };
            inner.shell_counter = inner.shell_counter.max(trailing_number(&shell.id));
            inner.shells.push(shell);
        }
        inner.evict_settled_jobs();
        self.notify(&inner);
    }

    /// Written on the transitions that matter rather than on every token update, which streams.
    pub(super) fn persist(&self) {
        let Some(path) = guard(&self.store).clone() else {
            return;
        };
        let payload = {
            let mut inner = guard(&self.inner);
            inner.prune_planners(now_ms());
            self.evict_settled_jobs(&mut inner);
            json!({
                "version": 2,
                "jobs": inner
                    .order
                    .iter()
                    .filter_map(|id| inner.jobs.get(id))
                    .map(Job::record)
                    .collect::<Vec<_>>(),
                "planners": inner
                    .planners
                    .values()
                    .map(|planner| json!({
                        "id": planner.id,
                        "label": planner.label,
                        "agent": planner.agent,
                        "cwd": planner.cwd,
                        "seenAt": inner.planner_seen.get(&planner.id),
                    }))
                    .collect::<Vec<_>>(),
                "shells": inner.shells.iter().map(Shell::record).collect::<Vec<_>>(),
                "settings": { "maxConcurrent": inner.max_concurrent },
            })
        };
        let Ok(bytes) = serde_json::to_vec_pretty(&payload) else {
            return;
        };
        if let Some(parent) = path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        let temp = path.with_extension("json.tmp");
        if std::fs::write(&temp, &bytes).is_ok() {
            let _ = std::fs::rename(&temp, &path);
        }
    }
}
