//! How a worker's turn ends when its CLI exits, and what the CLI said on its way out.

use super::*;

/// The end of what a CLI printed on stderr, read as it comes so the pipe never fills up.
pub(super) struct LastWords {
    text: Arc<Mutex<String>>,
    reader: thread::JoinHandle<()>,
}

const LAST_WORDS_CHARS: usize = 1_000;

impl LastWords {
    pub(super) fn listen(pipe: impl Read + Send + 'static) -> Self {
        let text = Arc::new(Mutex::new(String::new()));
        let sink = Arc::clone(&text);
        let reader = thread::spawn(move || {
            for line in BufReader::new(pipe).lines().map_while(Result::ok) {
                let mut text = guard(&sink);
                push_reply(&mut text, &line);
                push_reply(&mut text, "\n");
            }
        });
        Self { text, reader }
    }

    /// Something the CLI left running can hold the pipe open, so this never waits for its end.
    pub(super) fn read(self) -> String {
        let deadline = Instant::now() + Duration::from_millis(500);
        while !self.reader.is_finished() && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        let text = guard(&self.text);
        tail(&text, LAST_WORDS_CHARS)
    }
}

impl Core {
    /// The process of an OpenCode or Antigravity worker is gone. For OpenCode that is how every
    /// turn ends; Antigravity stays open between turns, so there it is always a failure.
    pub(super) fn on_cli_exit(
        &self,
        job_id: &str,
        backend: Backend,
        child: &Arc<Mutex<Child>>,
        failure: Option<String>,
        errors: &str,
    ) {
        let status = exit_status(child);
        let steering = {
            let mut inner = guard(&self.inner);
            let Some(job) = inner.jobs.get_mut(job_id) else {
                return;
            };
            job.child = None;
            job.stdin = None;
            // Settled already, or waiting in line for a new process of its own.
            if job.status != STATUS_RUNNING {
                return;
            }
            std::mem::take(&mut job.awaiting_steer)
        };
        if steering {
            // Stopped on purpose: the correction is waiting in its inbox, and starts it again.
            self.finish_turn(
                job_id,
                STATUS_INTERRUPTED,
                None,
                String::new(),
                false,
                false,
            );
            return;
        }
        self.refresh_diff(job_id);
        let written = guard(&self.inner)
            .jobs
            .get(job_id)
            .map(|job| {
                if job.report.is_empty() {
                    tail(job.reply.trim(), REPLY_LIMIT)
                } else {
                    job.report.clone()
                }
            })
            .unwrap_or_default();
        let clean = status.is_some_and(|status| status.success());
        if backend == Backend::OpenCode && clean && failure.is_none() {
            self.finish(
                job_id,
                STATUS_DONE,
                Some("succeeded".into()),
                written,
                false,
            );
            return;
        }
        let ended = match status.and_then(|status| status.code()) {
            Some(code) => format!("the worker's CLI exited with code {code}"),
            None => "the worker's CLI was stopped".to_string(),
        };
        let mut text = failure.unwrap_or(ended);
        for more in [errors.trim(), written.as_str()] {
            if !more.is_empty() {
                text.push_str("\n\n");
                text.push_str(more);
            }
        }
        self.finish(job_id, STATUS_FAILED, Some("failed".into()), text, false);
    }
}

/// How the process ended. One that closed its output and then does not go is stopped.
fn exit_status(child: &Arc<Mutex<Child>>) -> Option<ExitStatus> {
    let mut child = guard(child);
    if !exited_within(&mut child, Duration::from_secs(5)) {
        kill_tree(&mut child);
    }
    child.wait().ok()
}
