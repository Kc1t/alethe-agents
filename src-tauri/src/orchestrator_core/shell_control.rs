//! Shells the planners open through the app's shell host.

use super::*;

impl Core {
    pub fn set_shell_host(&self, host: Arc<dyn ShellHost>) {
        *guard(&self.shell_host) = Some(host);
    }

    pub fn has_shell_host(&self) -> bool {
        guard(&self.shell_host).is_some()
    }

    fn shell_host(&self) -> Result<Arc<dyn ShellHost>, String> {
        guard(&self.shell_host)
            .clone()
            .ok_or_else(|| "shells are not available in this build".to_string())
    }

    /// Registers the shell before starting it: a command that fails at once reports its exit
    /// while `open` is still returning, and that report needs a shell to land on.
    pub fn open_shell(
        &self,
        planner: Option<&str>,
        command: &str,
        name: Option<&str>,
        cwd: &str,
    ) -> Result<Value, String> {
        let host = self.shell_host()?;
        let command = command.trim();
        if command.is_empty() {
            return Err("command is empty".to_string());
        }
        // A planner that reconnected (app reopened, a fresh planner terminal) has no memory of a
        // shell it started earlier and calls this again with the same command. Adopting the
        // running one instead of starting a second process avoids a duplicate dev server/watcher
        // on the board. A shell that already stopped or exited does not match: the person may
        // want a fresh run.
        {
            let mut inner = guard(&self.inner);
            if let Some(shell) = inner
                .shells
                .iter_mut()
                .find(|entry| shells::is_equivalent_running(entry, command, cwd))
            {
                shell.owner = planner.map(ShellOwner::planner);
                let payload = json!({
                    "shellId": shell.id,
                    "name": shell.name,
                    "cwd": shell.cwd,
                    "status": shell.status,
                    "reused": true
                });
                self.notify(&inner);
                drop(inner);
                self.persist();
                return Ok(payload);
            }
        }
        let shell = {
            let mut inner = guard(&self.inner);
            inner.shell_counter += 1;
            let shell = Shell {
                id: format!("shell-{:02}", inner.shell_counter),
                name: name
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(ToOwned::to_owned)
                    .unwrap_or_else(|| shells::default_name(command)),
                command: command.to_string(),
                cwd: cwd.to_string(),
                owner: planner.map(ShellOwner::planner),
                status: SHELL_RUNNING.to_string(),
                exit_code: None,
                started_at_ms: now_ms(),
                run: 1,
                last_output: String::new(),
            };
            inner.shells.push(shell.clone());
            self.notify(&inner);
            shell
        };
        if let Err(error) = host.open(&shell.pty_id(), shell.run, &shell.command, &shell.cwd) {
            let mut inner = guard(&self.inner);
            inner.shells.retain(|entry| entry.id != shell.id);
            self.notify(&inner);
            return Err(error);
        }
        self.persist();
        Ok(json!({
            "shellId": shell.id,
            "name": shell.name,
            "cwd": shell.cwd,
            "status": shell.status
        }))
    }

    pub fn shell_output(&self, shell_id: &str, lines: usize) -> Result<Value, String> {
        let host = self.shell_host()?;
        let shell = guard(&self.inner)
            .shells
            .iter()
            .find(|entry| entry.id == shell_id)
            .cloned()
            .ok_or_else(|| format!("unknown shell {shell_id}"))?;
        let lines = lines.clamp(1, MAX_OUTPUT_LINES);
        let output = if shell.status == SHELL_RUNNING {
            shells::tail_lines(
                &host
                    .output(&shell.pty_id(), OUTPUT_BYTES)
                    .unwrap_or_default(),
                lines,
            )
        } else {
            shells::tail_lines(&shell.last_output, lines)
        };
        Ok(json!({
            "shellId": shell.id,
            "status": shell.status,
            "exitCode": shell.exit_code,
            "output": output
        }))
    }

    /// `run` ties the report to one start of the shell: after a restart, the old process's exit
    /// arrives late and must not mark the new one exited.
    pub fn shell_exited(&self, shell_id: &str, run: u64, code: Option<i32>) {
        let is_current = |entry: &Shell| {
            entry.id == shell_id && entry.run == run && entry.status == SHELL_RUNNING
        };
        let Some(pty_id) = guard(&self.inner)
            .shells
            .iter()
            .find(|entry| is_current(entry))
            .map(Shell::pty_id)
        else {
            return;
        };
        let printed = self
            .shell_host()
            .ok()
            .and_then(|host| host.output(&pty_id, OUTPUT_BYTES).ok())
            .unwrap_or_default();
        {
            let mut inner = guard(&self.inner);
            let Some(shell) = inner.shells.iter_mut().find(|entry| is_current(entry)) else {
                return;
            };
            shell.status = SHELL_EXITED.to_string();
            shell.exit_code = code;
            shell.last_output = shells::tail_lines(&printed, MAX_OUTPUT_LINES);
            self.notify(&inner);
        }
        self.persist();
    }

    /// Marks the shell stopped before stopping it, so the exit its own Ctrl+C causes is not
    /// reported as the command failing.
    pub fn stop_shell(&self, shell_id: &str) -> Result<Value, String> {
        let host = self.shell_host()?;
        let pty_id = {
            let inner = guard(&self.inner);
            let shell = inner
                .shells
                .iter()
                .find(|entry| entry.id == shell_id)
                .ok_or_else(|| format!("unknown shell {shell_id}"))?;
            if shell.status != SHELL_RUNNING {
                return Err(format!("{shell_id} is not running"));
            }
            shell.pty_id()
        };
        let printed = host.output(&pty_id, OUTPUT_BYTES).unwrap_or_default();
        {
            let mut inner = guard(&self.inner);
            if let Some(shell) = inner.shells.iter_mut().find(|entry| entry.id == shell_id) {
                shell.status = SHELL_STOPPED.to_string();
                shell.last_output = shells::tail_lines(&printed, MAX_OUTPUT_LINES);
            }
            self.notify(&inner);
        }
        self.persist();
        // The stopped status set above stands even if `host.stop` fails here: it records the
        // person's intent, and the error still reaches the board as a toast. Play (`restart_shell`)
        // and remove both call `host.stop` again, so a failed Ctrl+C/kill is retried from there. The
        // shell's own exit report for this Ctrl+C, if it does land late, is already ignored — see
        // `shell_exited`'s `is_current` check, which requires `SHELL_RUNNING` — because the status
        // was set to stopped before this call.
        host.stop(&pty_id)?;
        self.shell_snapshot(shell_id)
    }

    /// Also the play of a shell that exited or was stopped. The old PTY is released first: a
    /// process that ended on its own still holds its session, and a new one cannot start under the
    /// same id until it is gone.
    pub fn restart_shell(&self, shell_id: &str) -> Result<Value, String> {
        let host = self.shell_host()?;
        let shell = {
            let mut inner = guard(&self.inner);
            let shell = inner
                .shells
                .iter_mut()
                .find(|entry| entry.id == shell_id)
                .ok_or_else(|| format!("unknown shell {shell_id}"))?;
            // Stopped first, so the old process's exit is not read as the new run failing.
            shell.status = SHELL_STOPPED.to_string();
            shell.clone()
        };
        host.stop(&shell.pty_id())?;
        let run = {
            let mut inner = guard(&self.inner);
            let entry = inner
                .shells
                .iter_mut()
                .find(|entry| entry.id == shell_id)
                .ok_or_else(|| format!("unknown shell {shell_id}"))?;
            entry.run += 1;
            entry.status = SHELL_RUNNING.to_string();
            entry.exit_code = None;
            entry.started_at_ms = now_ms();
            entry.last_output.clear();
            let run = entry.run;
            self.notify(&inner);
            run
        };
        if let Err(error) = host.open(&shell.pty_id(), run, &shell.command, &shell.cwd) {
            let mut inner = guard(&self.inner);
            if let Some(entry) = inner.shells.iter_mut().find(|entry| entry.id == shell_id) {
                entry.status = SHELL_STOPPED.to_string();
            }
            self.notify(&inner);
            return Err(error);
        }
        self.persist();
        self.shell_snapshot(shell_id)
    }

    pub fn remove_shell(&self, shell_id: &str) -> Result<Value, String> {
        let host = self.shell_host()?;
        let pty_id = {
            let inner = guard(&self.inner);
            let shell = inner
                .shells
                .iter()
                .find(|entry| entry.id == shell_id)
                .ok_or_else(|| format!("unknown shell {shell_id}"))?;
            if shell.status == SHELL_RUNNING {
                return Err(format!("stop {shell_id} before removing it"));
            }
            shell.pty_id()
        };
        // Releases a session and scrollback an exited process may still hold.
        let _ = host.stop(&pty_id);
        {
            let mut inner = guard(&self.inner);
            inner.shells.retain(|entry| entry.id != shell_id);
            self.notify(&inner);
        }
        self.persist();
        Ok(json!({ "removed": shell_id }))
    }

    fn shell_snapshot(&self, shell_id: &str) -> Result<Value, String> {
        guard(&self.inner)
            .shells
            .iter()
            .find(|entry| entry.id == shell_id)
            .map(Shell::snapshot)
            .ok_or_else(|| format!("unknown shell {shell_id}"))
    }
}
