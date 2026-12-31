//! Starting a worker process, its watchdog, and what its first turn carries.

use super::*;

impl Core {
    pub(super) fn spawn_worker(&self, job_id: &str, run: u64) {
        // Read before `inner` is locked: `Core::rule_sets` takes its own lock, and holding both at
        // once is how this file deadlocks.
        let sets = self.rule_sets();
        let (agent, cwd, spec, resume_thread, approval_policy, sandbox, web_search, model, effort) = {
            let mut inner = guard(&self.inner);
            let Some(job) = inner.jobs.get_mut(job_id) else {
                return;
            };
            // A worker that ended while it waited in the queue stays ended.
            if job.settled() || job.run != run {
                return;
            }
            job.status = STATUS_RUNNING.to_string();
            // A worker that runs again is current again, whatever replaced it meanwhile.
            job.superseded_by = None;
            job.started_at = Some(now_ms());
            job.ended_at = None;
            job.turn += 1;
            job.turn_request_id = None;
            // A fresh process has no interrupted turn left to answer for.
            job.awaiting_steer = false;
            // Work that arrived while the worker was down leads; otherwise this is its first turn.
            // Rules ride only on that first turn: a follow-up already has them in its conversation.
            let first_turn = with_budget(
                match job.inbox.pop_front() {
                    Some(queued) => queued,
                    None => first_turn_for(&sets, job),
                },
                job.timeout_ms,
            );

            (
                job.agent.clone(),
                job.cwd.clone(),
                first_turn,
                job.thread_id.clone(),
                job.approval_policy.clone(),
                job.sandbox.clone(),
                job.web_search,
                job.model.clone(),
                job.effort.clone(),
            )
        };

        let Some(launcher) = guard(&self.launchers).get(&agent).cloned() else {
            self.settle(
                job_id,
                STATUS_FAILED,
                "failed",
                &format!("no worker launcher configured for agent {agent}"),
            );
            return;
        };
        let backend = Backend::of(&agent);

        let mut command = Command::new(&launcher.program);
        command
            .args(&launcher.args)
            .current_dir(PathBuf::from(&cwd))
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        // Every CLI but Codex keeps its own session on disk under this id — no separate resume RPC
        // like Codex's `thread/resume`, the CLI just needs the id up front.
        command.args(backend.worker_args(
            resume_thread.as_deref(),
            model.as_deref(),
            effort.as_deref(),
        ));
        command.args(self.own_server_arg(backend, &launcher));
        if backend.restarts_to_steer() {
            // OpenCode works in `PWD`, which still names Alethe's own folder, over the directory
            // the process was started in.
            command.env("PWD", &cwd);
            // They explain an exit there, such as a login that ran out.
            command.stderr(Stdio::piped());
        }
        if backend == Backend::OpenCode {
            lead_own_group(&mut command);
            command.env(MODEL_FILE_ENV, running_model::model_file(job_id, run));
        }
        // A worker that inherited the planner's id would get the planner tools too.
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

        let mut child = match command.spawn() {
            Ok(child) => child,
            Err(error) => {
                self.settle(
                    job_id,
                    STATUS_FAILED,
                    "failed",
                    &format!("worker spawn failed: {error}"),
                );
                return;
            }
        };

        let stdin = match child.stdin.take() {
            Some(stdin) => Arc::new(Mutex::new(stdin)),
            None => {
                kill_tree(&mut child);
                self.settle(job_id, STATUS_FAILED, "failed", "worker has no stdin");
                return;
            }
        };
        let stdout = child.stdout.take();
        let errors = child.stderr.take().map(LastWords::listen);
        let child = Arc::new(Mutex::new(child));

        {
            let mut inner = guard(&self.inner);
            let wanted = inner
                .jobs
                .get_mut(job_id)
                .filter(|job| job.run == run && job.status == STATUS_RUNNING);
            let Some(job) = wanted else {
                // Cancelled while its CLI was starting, when there was no process to stop yet.
                drop(inner);
                let mut child = guard(&child);
                kill_tree(&mut child);
                let _ = child.wait();
                return;
            };
            job.child = Some(Arc::clone(&child));
            // OpenCode's input ends with its prompt, so nothing can be written to it later.
            job.stdin = (backend != Backend::OpenCode).then(|| Arc::clone(&stdin));
            self.notify(&inner);
        }

        if backend == Backend::OpenCode {
            // Closing the input is what starts the turn. Detached, because a prompt longer than the
            // pipe holds waits for the CLI to read it.
            let prompt = spec.clone();
            let stdin = Arc::clone(&stdin);
            thread::spawn(move || {
                let _ = guard(&stdin).write_all(prompt.as_bytes());
            });
        } else if backend != Backend::Codex {
            // no handshake: the first line written is the first turn
            let _ = send_rpc(&stdin, &backend.user_turn(&spec));
        } else {
            let _ = send_rpc(
                &stdin,
                &json!({
                    "id": 1,
                    "method": "initialize",
                    "params": {
                        "clientInfo": { "name": "alethe-orchestrator", "title": "Alethe", "version": "1" },
                        // Granular approvals are gated behind this: without it the worker cannot route
                        // its question here and gives up on the write instead of asking.
                        "capabilities": { "experimentalApi": true }
                    }
                }),
            );
            let _ = send_rpc(&stdin, &json!({ "method": "initialized" }));
            // Codex keeps threads on disk, so a worker whose process died can pick up its own history
            // instead of reading everything again.
            let mut opening = match &resume_thread {
                Some(thread_id) => json!({
                    "id": 2,
                    "method": "thread/resume",
                    "params": thread_resume_params(
                        thread_id,
                        &cwd,
                        &approval_policy,
                        &sandbox,
                        web_search,
                        model.as_deref(),
                        effort.as_deref(),
                    )
                }),
                None => json!({
                    "id": 2,
                    "method": "thread/start",
                    "params": thread_start_params(
                        &cwd,
                        &approval_policy,
                        &sandbox,
                        web_search,
                        model.as_deref(),
                        effort.as_deref(),
                    )
                }),
            };
            let plugins = guard(&self.inner).worker_disabled_plugins.clone();
            disable_plugins(&mut opening["params"], &plugins);
            let _ = send_rpc(&stdin, &opening);
        }

        if backend == Backend::OpenCode {
            self.follow_model(job_id, run, running_model::model_file(job_id, run));
        }
        self.arm_watchdog(job_id);

        if let Some(stdout) = stdout {
            let core = self.clone();
            let owned_id = job_id.to_string();
            let stdin = (backend == Backend::Codex).then(|| Arc::clone(&stdin));
            let own_child = Arc::clone(&child);
            thread::spawn(move || {
                // What a stopped process still had to say must not reach the run after it.
                let current = || {
                    guard(&core.inner)
                        .jobs
                        .get(&owned_id)
                        .is_some_and(|job| job.run == run)
                };
                let mut failure = None;
                for line in BufReader::new(stdout).lines() {
                    let Ok(line) = line else { break };
                    if !current() {
                        return;
                    }
                    if line.trim().is_empty() {
                        continue;
                    }
                    let Ok(message) = serde_json::from_str::<Value>(&line) else {
                        continue;
                    };
                    core.activity.record(&owned_id, &cwd, backend, &message);
                    match (backend, &stdin) {
                        (Backend::Codex, Some(stdin)) => {
                            core.on_worker_message(&owned_id, stdin, &spec, &message);
                        }
                        (Backend::Codex, None) => {}
                        (Backend::Claude, _) => core.on_worker_message_claude(&owned_id, &message),
                        (Backend::OpenCode, _) => {
                            if let Some(error) =
                                core.on_worker_message_opencode(&owned_id, &message)
                            {
                                failure = Some(error);
                            }
                        }
                        (Backend::Antigravity, _) => {
                            core.on_worker_message_antigravity(&owned_id, &message);
                        }
                    }
                }
                if backend.restarts_to_steer() {
                    let errors = errors.map(LastWords::read).unwrap_or_default();
                    core.on_cli_exit(&owned_id, run, backend, &own_child, failure, &errors);
                    return;
                }
                if !current() {
                    return;
                }
                core.finish(
                    &owned_id,
                    STATUS_FAILED,
                    Some("failed".into()),
                    "worker connection closed".into(),
                    true,
                );
            });
        }
    }

    /// A worker that never finishes its turn would otherwise hold a slot forever, so the budget
    /// is enforced here rather than left to the lead remembering to cancel.
    pub(super) fn arm_watchdog(&self, job_id: &str) {
        let core = self.clone();
        let job_id = job_id.to_string();
        // Each turn that gets a budget is armed again, so this watchdog answers only for its own.
        let Some((turn, timeout_ms)) = guard(&self.inner)
            .jobs
            .get(&job_id)
            .and_then(|job| job.timeout_ms.map(|timeout_ms| (job.turn, timeout_ms)))
        else {
            return;
        };
        thread::spawn(move || {
            thread::sleep(Duration::from_millis(timeout_ms));
            let (payload, written) = {
                let inner = guard(&core.inner);
                let Some(job) = inner.jobs.get(&job_id) else {
                    return;
                };
                if job.settled() || job.turn != turn {
                    return;
                }
                let payload = match (job.thread_id.clone(), job.active_turn_id.clone()) {
                    (Some(thread_id), Some(turn_id)) => {
                        Some(json!({ "threadId": thread_id, "turnId": turn_id }))
                    }
                    _ => None,
                };
                // The live stream holds what the worker said this turn and the report its last
                // finished message, which for Codex is part of the stream. Neither is dropped.
                let reply = job.reply.trim();
                let report = job.report.trim();
                let written = if reply.is_empty() {
                    report.to_string()
                } else if report.is_empty() || reply.contains(report) {
                    tail(reply, REPLY_LIMIT)
                } else {
                    tail(&format!("{report}\n\n{reply}"), REPLY_LIMIT)
                };
                (payload, written)
            };
            if let Some(payload) = payload {
                let staged = {
                    let mut inner = guard(&core.inner);
                    stage_rpc(&mut inner, &job_id, "turn/interrupt", payload)
                };
                if let Ok((stdin, request)) = staged {
                    // Detached: a worker that stopped reading its input can hold the write, and
                    // the stop below still has to happen on time. The teardown closes the pipe.
                    thread::spawn(move || {
                        let _ = send_rpc(&stdin, &request);
                    });
                }
            }
            let stopped = format!(
                "worker passed its {}s budget and was stopped",
                timeout_ms / 1000
            );
            core.finish(
                &job_id,
                STATUS_FAILED,
                Some("timeout".into()),
                if written.is_empty() {
                    stopped
                } else {
                    format!("{stopped}. What it had written by then:\n\n{written}")
                },
                true,
            );
        });
    }

    pub(super) fn settle(&self, job_id: &str, status: &str, outcome: &str, text: &str) {
        self.finish(
            job_id,
            status,
            Some(outcome.to_string()),
            text.to_string(),
            true,
        );
    }

    /// A worker stops on these until someone answers. Anything we do not recognise is refused
    /// rather than left pending, because an unanswered request hangs that worker for good.
    pub(super) fn on_worker_request(
        &self,
        job_id: &str,
        stdin: &Arc<Mutex<ChildStdin>>,
        rpc_id: &Value,
        method: &str,
        params: &Value,
    ) {
        let kind = match method {
            "item/commandExecution/requestApproval" => "command",
            "item/fileChange/requestApproval" => "fileChange",
            "item/permissions/requestApproval" => "permissions",
            _ => {
                let _ = send_rpc(
                    stdin,
                    &json!({
                        "id": rpc_id,
                        "error": { "code": -32601, "message": format!("unsupported request {method}") }
                    }),
                );
                return;
            }
        };

        let ask = json!({
            "rpcId": rpc_id,
            "kind": kind,
            "command": params.get("command").and_then(Value::as_str),
            "cwd": params.get("cwd").and_then(Value::as_str),
            "reason": params.get("reason").and_then(Value::as_str),
            "permissions": params.get("permissions"),
            "askedAtMs": now_ms(),
        });
        let text = blocked_text(job_id, kind, params);

        {
            let mut inner = guard(&self.inner);
            let Some(job) = inner.jobs.get_mut(job_id) else {
                return;
            };
            if job.settled() {
                return;
            }
            job.pending = Some(ask);
            job.status = STATUS_BLOCKED.to_string();
            inner.push_delivery(DELIVERY_BLOCKED, job_id, Some("blocked".into()), text);
            self.notify(&inner);
        }
        self.signal.notify_all();
    }
}

/// The text a worker's first turn carries: its rules, then the task. Split out so the composition
/// is testable without starting a process.
pub(super) fn first_turn_text(block: &str, spec: &str) -> String {
    if block.is_empty() {
        return spec.to_string();
    }
    format!("{block}<task>\n{spec}\n</task>")
}

/// Exactly what `spawn_worker` hands a worker on its first turn — production and its tests call
/// this one function, so the seam from `rules_name` to the process is exercised, not read.
///
/// The named set can be gone by now: `alethe_delegate` refuses an unknown name, but a job can sit
/// in the queue, or in the store across a restart, while the person renames or deletes that set.
/// A miss falls back to the general block rather than to nothing — General always applies, and
/// losing it silently is worse than losing the specialised set. `rules_name` is left as delegated:
/// it records what was asked for, which is what the board reports.
pub(super) fn first_turn_for(sets: &[RuleSet], job: &Job) -> String {
    let block = rules_block(sets, job.rules_name.as_deref())
        .or_else(|_| rules_block(sets, None))
        .unwrap_or_default();
    first_turn_text(&block, &job.spec)
}
