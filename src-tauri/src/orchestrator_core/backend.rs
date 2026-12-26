//! Which CLI runs a worker, and what each of them needs that the others do not.

use super::*;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub(super) enum Backend {
    Codex,
    Claude,
    OpenCode,
    Antigravity,
}

const OPENCODE_ARGS: [&str; 4] = ["run", "--format", "json", "--auto"];
const ANTIGRAVITY_ARGS: [&str; 5] = [
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--dangerously-skip-permissions",
];

/// The id a job keeps for its agent. People and planners also call Antigravity by its command.
pub(super) fn canonical_agent(name: &str) -> &str {
    match name {
        "agy" => "antigravity",
        other => other,
    }
}

impl Backend {
    /// An unknown name counts as Codex: it has no launcher, so its worker fails before this matters.
    pub(super) fn of(agent: &str) -> Self {
        match agent {
            "claude" => Self::Claude,
            "opencode" => Self::OpenCode,
            "antigravity" => Self::Antigravity,
            _ => Self::Codex,
        }
    }

    /// Whether a correction reaches a running worker only by stopping its process and resuming the
    /// same session with the correction as the next message. Neither CLI reads one mid-turn.
    pub(super) fn restarts_to_steer(self) -> bool {
        matches!(self, Self::OpenCode | Self::Antigravity)
    }

    /// One turn, as a CLI that stays open reads it from stdin. Codex takes requests instead.
    pub(super) fn user_turn(self, text: &str) -> Value {
        let mut turn = json!({
            "message": { "role": "user", "content": [{ "type": "text", "text": text }] }
        });
        let tag = if self == Self::Antigravity {
            "event"
        } else {
            "type"
        };
        turn[tag] = json!("user");
        turn
    }

    /// What the worker's command line adds to its launcher: the session to resume, if any, and the
    /// model and effort the planner chose. Codex takes all of them in its first request.
    pub(super) fn worker_args(
        self,
        resume_thread: Option<&str>,
        model: Option<&str>,
        effort: Option<&str>,
    ) -> Vec<String> {
        let resume = match self {
            Self::Codex => return Vec::new(),
            Self::Claude => "--resume",
            Self::OpenCode => "--session",
            Self::Antigravity => "--conversation",
        };
        [
            (resume, resume_thread),
            ("--model", model),
            ("--effort", effort),
        ]
        .into_iter()
        .filter_map(|(flag, value)| Some([flag.to_string(), value?.to_string()]))
        .flatten()
        .collect()
    }

    /// The help that lists a flag giving the worker a server of its own, and that flag. By default
    /// both CLIs can hand the work to a server other sessions share, which on OpenCode carries on
    /// after the worker is killed. OpenCode 1 has neither the server nor the flag.
    fn own_server_flag(self) -> Option<(&'static [&'static str], &'static str)> {
        match self {
            Self::OpenCode => Some((&["run", "--help"], "--standalone")),
            Self::Antigravity => Some((&["--help"], "--no-server")),
            Self::Codex | Self::Claude => None,
        }
    }

    fn launcher_args(self) -> &'static [&'static str] {
        match self {
            Self::OpenCode => &OPENCODE_ARGS,
            Self::Antigravity => &ANTIGRAVITY_ARGS,
            Self::Codex | Self::Claude => &[],
        }
    }
}

impl Launcher {
    /// One process per turn: it reads the prompt from stdin until it closes, works and exits.
    pub fn opencode_run(program: PathBuf) -> Self {
        Self::headless("opencode", program, &OPENCODE_ARGS)
    }

    /// Stays open and runs one turn per line. Like Claude's, this stream cannot ask for permission:
    /// without the bypass every command is refused.
    pub fn antigravity_headless(program: PathBuf) -> Self {
        Self::headless("antigravity", program, &ANTIGRAVITY_ARGS)
    }

    fn headless(kind: &str, program: PathBuf, args: &[&str]) -> Self {
        Self {
            kind: kind.into(),
            program,
            args: args.iter().map(ToString::to_string).collect(),
            env: Vec::new(),
        }
    }
}

impl Core {
    /// The flag that gives this worker its own server, when the installed CLI has one. Asked until
    /// the CLI answers, and only of the real one: a test's stand-in has no help to read.
    pub(super) fn own_server_arg(
        &self,
        backend: Backend,
        launcher: &Launcher,
    ) -> Option<&'static str> {
        let (help, flag) = backend.own_server_flag()?;
        if launcher.args != backend.launcher_args() {
            return None;
        }
        let known = guard(&self.own_server).get(&backend).copied();
        let supported = known.or_else(|| {
            let answer = help_mentions(&launcher.program, help, flag)?;
            guard(&self.own_server).insert(backend, answer);
            Some(answer)
        });
        supported.unwrap_or_default().then_some(flag)
    }
}
