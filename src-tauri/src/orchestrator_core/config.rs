//! What the app layer configures on the core: launchers, rules, playbooks, fitness, observers,
//! settings and the Codex model list.

use super::*;

impl Core {
    pub fn set_launcher(&self, launcher: Launcher) {
        guard(&self.launchers).insert(launcher.kind.clone(), launcher);
    }

    pub fn set_rule_sets(&self, sets: Vec<RuleSet>) {
        let mut stored = guard(&self.rule_sets);
        *stored = sets;
        self.rules_injected.store(true, Ordering::SeqCst);
    }

    // The editor's YAML parsed by the frontend; null means the file did not parse.
    pub fn set_playbooks(&self, document: Value) {
        guard(&self.inner).playbooks = playbooks::Loaded::from_document(&document, now_ms());
    }

    pub(super) fn tag_playbook(&self, delegated: &Value, tag: Value) {
        {
            let mut inner = guard(&self.inner);
            for id in delegated["jobs"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(|job| job.get("id").and_then(Value::as_str))
            {
                if let Some(job) = inner.jobs.get_mut(id) {
                    job.playbook = Some(tag.clone());
                }
            }
            self.notify(&inner);
        }
        self.persist();
    }

    /// Ours until the app says otherwise. An empty injected list is the person's choice to have
    /// none, and is honoured: only "never injected" falls back.
    pub fn rule_sets(&self) -> Vec<RuleSet> {
        let stored = guard(&self.rule_sets);
        if stored.is_empty() && !self.rules_injected.load(Ordering::SeqCst) {
            return default_rule_sets();
        }
        stored.clone()
    }

    /// A fallback note, written when the worker was created, says more than a headroom note and
    /// is kept.
    pub(super) fn set_job_routing(&self, job_id: &str, routing: Value) {
        let mut inner = guard(&self.inner);
        if let Some(job) = inner
            .jobs
            .get_mut(job_id)
            .filter(|job| job.routing.is_none())
        {
            job.routing = Some(routing);
        }
        self.notify(&inner);
    }

    /// A null snapshot forgets the agent: its usage is no longer being read, and an old reading
    /// must not keep steering fallbacks or the headroom the planner is told about.
    pub fn set_agent_fitness(&self, agent: &str, snapshot: Value) {
        let mut fitness = guard(&self.fitness);
        if snapshot.is_null() {
            fitness.remove(agent);
        } else {
            fitness.insert(agent.to_string(), snapshot);
        }
    }

    /// Every vendor's windows already collapsed to the worst one by the caller, so `used` is
    /// comparable across agents that do not report the same set of windows. A CLI that is off is
    /// left out: the room it has left is no reason to ask for it.
    pub(super) fn fitness_block(&self) -> Option<Value> {
        let off = self.turned_off();
        let fitness = guard(&self.fitness);
        // Sorted, because the source is a HashMap and both the key order the planner reads and the
        // agent picked on a tie have to be the same on every call.
        let mut entries: Vec<(&String, &Value)> = fitness
            .iter()
            .filter(|(agent, _)| !off.has_agent(agent))
            .collect();
        if entries.is_empty() {
            return None;
        }
        entries.sort_by(|a, b| a.0.cmp(b.0));
        let mut block = Map::new();
        let mut best: Option<(String, f64)> = None;
        for (agent, snapshot) in entries {
            let score = strain_of(snapshot);
            if best.as_ref().is_none_or(|(_, top)| score < *top) {
                best = Some((agent.clone(), score));
            }
            block.insert(agent.clone(), snapshot.clone());
        }
        if let Some((agent, _)) = best {
            block.insert("headroom".into(), Value::String(agent));
        }
        Some(Value::Object(block))
    }

    pub fn set_observer(&self, observer: Observer) {
        *guard(&self.observer) = Some(observer);
        if std::mem::replace(&mut guard(&self.snapshots.state).started, true) {
            return;
        }
        let core = self.clone();
        thread::spawn(move || core.deliver_snapshots());
    }

    /// Builds the snapshot here rather than in `notify`, so a burst of changes under the core lock
    /// costs one snapshot instead of one each. Only the latest state matters to the feed.
    fn deliver_snapshots(&self) {
        let mut last_sent: Option<Instant> = None;
        let mut feed = feed::SnapshotFeed::default();
        loop {
            self.snapshots.wait_for_change();
            if let Some(sent) = last_sent {
                let since = sent.elapsed();
                if since < SNAPSHOT_EVERY {
                    thread::sleep(SNAPSHOT_EVERY - since);
                }
            }
            // Cleared before reading the state, so a change made while this snapshot is built
            // marks it again and is sent next round.
            self.snapshots.take_change();
            let snapshot = guard(&self.inner).snapshot();
            let observer = guard(&self.observer).clone();
            if let Some(observer) = observer {
                observer(feed.update(snapshot));
            }
            last_sent = Some(Instant::now());
        }
    }

    pub fn set_concurrency_limit(&self, limit: usize) {
        {
            let mut inner = guard(&self.inner);
            inner.max_concurrent = limit.clamp(1, 16);
            self.notify(&inner);
        }
        self.persist();
        self.drain_queue();
    }

    /// Takes the Orchestration settings from Preferences. Workers already delegated keep what they
    /// were given; the next call and a Restart see the new values.
    pub fn apply_settings(&self, settings: OrchestrationSettings) {
        {
            let mut inner = guard(&self.inner);
            inner.max_concurrent = settings.max_concurrent.clamp(1, 16);
            inner.default_timeout_ms = match settings.default_timeout_seconds {
                0 => None,
                seconds => Some(seconds.saturating_mul(1000)),
            };
            inner.roles = settings.roles;
            inner.worker_disabled_plugins = settings.worker_disabled_plugins;
            inner.routing = settings.routing;
            inner.planner_instructions = settings.planner_instructions;
            inner.start = settings.start;
            inner.turned_off = settings.turned_off;
            self.notify(&inner);
        }
        self.persist();
        // A higher limit lets queued work start now instead of after the next worker finishes.
        self.drain_queue();
    }

    /// The models the installed Codex offers. Each ask starts a short-lived `app-server`, and
    /// short-lived Codex processes are tied to lsass crashes on Windows (#202), so an answer is
    /// reused for a while instead of asking again every time the settings open. A failed ask is not
    /// kept.
    pub fn list_codex_models(&self) -> Result<Value, String> {
        if let Some((at, models)) = guard(&self.codex_models).as_ref() {
            if at.elapsed() < CODEX_MODELS_TTL {
                return Ok(models.clone());
            }
        }
        let models = self.ask_codex_models()?;
        *guard(&self.codex_models) = Some((Instant::now(), models.clone()));
        Ok(models)
    }

    fn ask_codex_models(&self) -> Result<Value, String> {
        let launcher = guard(&self.launchers)
            .get("codex")
            .cloned()
            .ok_or_else(|| "codex is not installed".to_string())?;
        let mut command = Command::new(&launcher.program);
        command
            .args(&launcher.args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        command.env_remove(PLANNER_ENV);
        for (key, value) in &launcher.env {
            command.env(key, value);
        }
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NO_WINDOW: u32 = 0x0800_0000;
            command.creation_flags(CREATE_NO_WINDOW);
        }
        let mut child = command
            .spawn()
            .map_err(|error| format!("codex did not start: {error}"))?;
        let stdout = child.stdout.take();
        // Codex shuts down at the end of its input, before a pending model/list is answered, so
        // stdin stays open until the answer is in.
        let mut stdin = child.stdin.take();
        let written = stdin.as_mut().map(|stdin| {
            [
                json!({ "id": 1, "method": "initialize", "params": {
                    "clientInfo": { "name": "alethe-orchestrator", "title": "Alethe", "version": "1" }
                } }),
                json!({ "method": "initialized" }),
                // ponytail: one page of 100; follow nextCursor if Codex ever lists more.
                json!({ "id": 2, "method": "model/list", "params": { "limit": 100 } }),
            ]
            .iter()
            .try_for_each(|request| writeln!(stdin, "{request}"))
        });
        let (sender, receiver) = channel();
        if let Some(stdout) = stdout {
            thread::spawn(move || {
                for line in BufReader::new(stdout).lines().map_while(Result::ok) {
                    let Ok(message) = serde_json::from_str::<Value>(&line) else {
                        continue;
                    };
                    if message.get("id") == Some(&json!(2)) {
                        let _ = sender.send(message);
                        break;
                    }
                }
            });
        }
        let reply = receiver.recv_timeout(Duration::from_secs(15));
        // Closing the input lets Codex exit on its own. Killing it mid-call is tied to lsass
        // crashes on Windows (#202), so that is only the fallback. Both waits are bounded, so the
        // settings page never hangs on a Codex that will not go.
        drop(stdin);
        if !exited_within(&mut child, Duration::from_secs(5)) {
            kill_tree(&mut child);
            let _ = exited_within(&mut child, Duration::from_secs(5));
        }
        if !matches!(written, Some(Ok(()))) {
            return Err("codex did not take the request".into());
        }
        let reply = reply.map_err(|error| match error {
            RecvTimeoutError::Timeout => "codex did not list its models in time".to_string(),
            RecvTimeoutError::Disconnected => {
                "codex exited before it listed its models".to_string()
            }
        })?;
        if let Some(error) = reply.get("error") {
            return Err(format!("codex could not list its models: {error}"));
        }
        Ok(codex_models(reply.get("result").unwrap_or(&Value::Null)))
    }

    pub fn snapshot(&self) -> Value {
        guard(&self.inner).snapshot()
    }

    /// Running and queued counts, for tests and for the UI.
    pub fn counts(&self) -> (usize, usize) {
        let inner = guard(&self.inner);
        (inner.running(), inner.queued())
    }

    /// Every caller holds the lock, so neither the snapshot nor the observer runs here: the observer
    /// belongs to the app layer, and whatever it does - emitting to a webview, in practice - would
    /// block every other job for as long as it took. This only marks the state changed; the thread
    /// started by `set_observer` builds and delivers the snapshot once the caller has let go. The
    /// guard is taken only to keep every caller marking the change while it still holds the lock.
    pub(super) fn notify(&self, _locked: &Inner) {
        self.snapshots.mark_changed();
    }
}
