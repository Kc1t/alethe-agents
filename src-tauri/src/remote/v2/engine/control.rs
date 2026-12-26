//! Commands from a phone that act on a session: messages, answers, stop, resume and new
//! sessions. They reach the agent through its terminal, as typing at the computer would, except
//! approvals, which are answered by id through the held permission request (`approvals.rs`).

use alethe_host::{BackendError, BackendResult};
use alethe_proto::ids::SessionId;
use alethe_proto::messages::ErrorCode;
use alethe_proto::messages::{AnswerQuestion, CreateSession, RunMode, SendMessage};
use alethe_proto::model::{Agent, Answered};

use super::keys::{self, Pick, ENTER, ESCAPE};
use super::Engine;
use crate::remote::util::sanitize_remote_message;
use crate::remote::v2::desktop::{ActivityKind, AgentKind, NewSession};
use crate::remote::v2::timeline::{clip, AskedQuestion, Phase};

/// Longest message typed into a terminal.
const MAX_MESSAGE_BYTES: usize = 16 * 1024;
/// Longest typed answer to a question, as in v1.
const MAX_ANSWER_CHARS: usize = 1_000;
const ACTIVITY_PREVIEW_CHARS: usize = 120;
/// What resuming an interrupted turn types.
const CONTINUE: &str = "Continue";

fn unsupported(message: &str) -> BackendError {
    BackendError::new(ErrorCode::Unsupported, message)
}

fn not_found() -> BackendError {
    BackendError::not_found("no such session")
}

fn write_failed(error: String) -> BackendError {
    eprintln!("[remote-v2] writing to a terminal failed: {error}");
    BackendError::unavailable("The terminal did not take the input")
}

/// Control characters become spaces, as in v1: a phone cannot type terminal keys this way.
fn clean(text: &str) -> String {
    sanitize_remote_message(text).trim().to_owned()
}

impl Engine {
    /// The live PTY of a session.
    fn running_pty(&self, session: &SessionId) -> BackendResult<String> {
        let state = self.lock();
        let current = state.sessions.get(session.as_str()).ok_or_else(not_found)?;
        current
            .tab
            .pty_id
            .clone()
            .filter(|pty| self.desktop.pty_alive(pty))
            .ok_or_else(|| BackendError::unavailable("The session is not running; resume it first"))
    }

    pub(crate) fn send_message(&self, device: &str, request: SendMessage) -> BackendResult<()> {
        if !request.images.is_empty() {
            return Err(unsupported(
                "Images cannot be sent to a terminal session yet",
            ));
        }
        let text = clean(&request.text);
        if text.is_empty() {
            return Err(BackendError::invalid("The message is empty"));
        }
        if text.len() > MAX_MESSAGE_BYTES {
            return Err(BackendError::new(
                ErrorCode::TooLarge,
                "The message is too long",
            ));
        }
        let pty = self.running_pty(&request.session)?;
        self.desktop
            .pty_write(&pty, format!("{text}{ENTER}").as_bytes())
            .map_err(write_failed)?;
        let preview = clip(&text, ACTIVITY_PREVIEW_CHARS);
        self.desktop
            .activity(device, ActivityKind::Message, &preview);
        Ok(())
    }

    /// Interrupts the turn. A request held for the phone is denied with an interrupt instead,
    /// since the terminal shows no prompt to press a key on.
    pub(crate) fn stop(&self, device: &str, session: &SessionId) -> BackendResult<()> {
        if let Some(hold) = self.hold_of(session) {
            if self.interrupt_hold(&hold) {
                let title = self.title_of(session);
                self.desktop.activity(device, ActivityKind::Stopped, &title);
                return Ok(());
            }
        }
        let pty = self.running_pty(session)?;
        self.desktop
            .pty_write(&pty, ESCAPE.as_bytes())
            .map_err(write_failed)?;
        let title = self.title_of(session);
        self.desktop.activity(device, ActivityKind::Stopped, &title);
        Ok(())
    }

    /// Reopens a session whose terminal is closed, or continues an interrupted turn.
    pub(crate) fn resume(&self, device: &str, session: &SessionId) -> BackendResult<()> {
        let (tab, alive, interrupted) = {
            let state = self.lock();
            let current = state.sessions.get(session.as_str()).ok_or_else(not_found)?;
            let alive = current
                .tab
                .pty_id
                .as_deref()
                .is_some_and(|pty| self.desktop.pty_alive(pty));
            let interrupted = current.timeline.phase == Phase::Interrupted;
            (current.tab.clone(), alive, interrupted)
        };
        if !alive {
            self.desktop.open_session(&tab).map_err(|error| {
                eprintln!("[remote-v2] opening a session failed: {error}");
                BackendError::unavailable("The computer could not open the session")
            })?;
            let title = self.title_of(session);
            self.desktop.activity(device, ActivityKind::Resumed, &title);
            return Ok(());
        }
        if !interrupted {
            return Err(BackendError::conflict("The session is already running"));
        }
        let pty = self.running_pty(session)?;
        self.desktop
            .pty_write(&pty, format!("{CONTINUE}{ENTER}").as_bytes())
            .map_err(write_failed)?;
        let title = self.title_of(session);
        self.desktop.activity(device, ActivityKind::Resumed, &title);
        Ok(())
    }

    pub(crate) fn create_session(
        &self,
        device: &str,
        request: CreateSession,
    ) -> BackendResult<SessionId> {
        let agent = match request.agent {
            Agent::Claude => AgentKind::Claude,
            Agent::Codex => AgentKind::Codex,
            _ => return Err(unsupported("This agent cannot be started from the phone")),
        };
        if !request.images.is_empty() {
            return Err(unsupported(
                "Images cannot be sent to a terminal session yet",
            ));
        }
        let task = clean(&request.task);
        if task.len() > MAX_MESSAGE_BYTES {
            return Err(BackendError::new(
                ErrorCode::TooLarge,
                "The task is too long",
            ));
        }
        let project_id = {
            let state = self.lock();
            state
                .projects
                .iter()
                .find(|project| same_folder(&project.info.folder, &request.folder))
                .map(|project| project.id.clone())
        }
        .ok_or_else(|| BackendError::not_found("No project uses that folder"))?;
        let preview = clip(&task, ACTIVITY_PREVIEW_CHARS);
        let created = self.desktop.create_session(NewSession {
            project_id,
            agent,
            task,
            extra_args: mode_args(agent, &request.mode),
            separate_branch: request.separate_branch,
            device: device.to_owned(),
        });
        let tab = created.map_err(|error| {
            eprintln!("[remote-v2] starting a session failed: {error}");
            BackendError::unavailable("The computer could not start the session")
        })?;
        // The window saved the new tab before answering: list it now.
        self.refresh();
        self.desktop
            .activity(device, ActivityKind::Started, &preview);
        Ok(SessionId::new(tab))
    }

    /// Records one question's answer; once every question of its set has one, types them all.
    /// A set already answered, here or at the computer, is a conflict.
    pub(crate) fn answer(&self, device: &str, request: AnswerQuestion) -> BackendResult<()> {
        let typed = {
            let mut state = self.lock();
            let current = state
                .sessions
                .get_mut(request.session.as_str())
                .ok_or_else(not_found)?;
            let Some(set) = current
                .timeline
                .question_set_of(&request.question_id)
                .cloned()
            else {
                return Err(match current.timeline.item(&request.question_id) {
                    Some(_) => BackendError::conflict("This question is no longer open"),
                    None => BackendError::not_found("no such question"),
                });
            };
            if set.answered || current.typed.contains(&set.id) {
                return Err(BackendError::conflict("This question was already answered"));
            }
            let index = set
                .items
                .iter()
                .position(|item| *item == request.question_id)
                .ok_or_else(|| BackendError::not_found("no such question"))?;
            let pick = pick_of(
                &set.questions[index],
                &request.option_ids,
                request.text.as_deref(),
            )?;
            let mut out = Vec::new();
            current.timeline.answer_one(
                &request.question_id,
                Answered {
                    option_ids: pick.options.iter().map(usize::to_string).collect(),
                    text: pick.text.clone(),
                },
                &mut out,
            );
            let picks = current
                .picks
                .entry(set.id.clone())
                .or_insert_with(|| vec![None; set.items.len()]);
            picks[index] = Some(pick);
            let complete: Option<Vec<Pick>> = picks.iter().cloned().collect();
            let typed = match complete {
                Some(picks) => {
                    let pty = current
                        .tab
                        .pty_id
                        .clone()
                        .filter(|pty| self.desktop.pty_alive(pty));
                    let Some(pty) = pty else {
                        return Err(BackendError::unavailable("The session is not running"));
                    };
                    current.picks.remove(&set.id);
                    current.typed.insert(set.id.clone());
                    Some((pty, set.id.clone(), keys::answer(&set.questions, &picks)))
                }
                None => None,
            };
            self.push(&current.id(), out);
            self.publish(current, false);
            typed
        };
        let Some((pty, set, keys)) = typed else {
            return Ok(());
        };
        if let Err(error) = self.desktop.pty_write(&pty, keys.as_bytes()) {
            let mut state = self.lock();
            if let Some(current) = state.sessions.get_mut(request.session.as_str()) {
                current.typed.remove(&set);
                self.publish(current, false);
            }
            return Err(write_failed(error));
        }
        let title = self.title_of(&request.session);
        self.desktop
            .activity(device, ActivityKind::Answered, &title);
        Ok(())
    }

    /// The session's title, for what the window shows about a phone's command.
    pub(super) fn title_of(&self, session: &SessionId) -> String {
        self.lock()
            .sessions
            .get(session.as_str())
            .map(|current| current.title())
            .unwrap_or_default()
    }
}

/// Checks an answer against its question: option indexes, or typed text, as the terminal takes.
fn pick_of(
    question: &AskedQuestion,
    option_ids: &[String],
    text: Option<&str>,
) -> BackendResult<Pick> {
    let text = text
        .map(clean)
        .map(|text| text.chars().take(MAX_ANSWER_CHARS).collect::<String>())
        .filter(|text| !text.is_empty());
    let mut options = Vec::with_capacity(option_ids.len());
    for id in option_ids {
        let index = id
            .parse::<usize>()
            .ok()
            .filter(|index| *index < question.labels.len())
            .ok_or_else(|| BackendError::invalid("An answer option is invalid"))?;
        if !options.contains(&index) {
            options.push(index);
        }
    }
    options.sort_unstable();
    if options.is_empty() && text.is_none() {
        return Err(BackendError::invalid("Pick an option or type an answer"));
    }
    if !options.is_empty() && text.is_some() {
        return Err(BackendError::invalid(
            "Pick options or type an answer, not both",
        ));
    }
    if !question.multiple && options.len() > 1 {
        return Err(BackendError::invalid("This question takes one option"));
    }
    Ok(Pick { options, text })
}

/// Launcher flags for a run mode. Fixed values only: nothing from the phone reaches the command
/// line.
fn mode_args(agent: AgentKind, mode: &RunMode) -> Vec<String> {
    let args: &[&str] = match (agent, mode) {
        (AgentKind::Claude, RunMode::PlanOnly) => &["--permission-mode", "plan"],
        (AgentKind::Claude, RunMode::Auto) => &["--permission-mode", "acceptEdits"],
        (AgentKind::Codex, RunMode::PlanOnly) => &["--sandbox", "read-only"],
        (AgentKind::Codex, RunMode::Auto) => &["--full-auto"],
        _ => &[],
    };
    args.iter().map(|arg| (*arg).to_owned()).collect()
}

/// Folders compare without trailing separators, case-insensitively on Windows.
fn same_folder(left: &str, right: &str) -> bool {
    let normalize = |folder: &str| {
        let folder = folder.trim().replace('\\', "/");
        let folder = folder.trim_end_matches('/').to_owned();
        if cfg!(windows) {
            folder.to_lowercase()
        } else {
            folder
        }
    };
    !right.trim().is_empty() && normalize(left) == normalize(right)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn question(multiple: bool) -> AskedQuestion {
        AskedQuestion {
            title: String::new(),
            prompt: "Which?".into(),
            labels: vec!["A".into(), "B".into(), "C".into()],
            multiple,
        }
    }

    #[test]
    fn answers_are_checked_against_the_question() {
        let single = question(false);
        assert_eq!(pick_of(&single, &["1".into()], None).unwrap().options, [1]);
        assert!(pick_of(&single, &["0".into(), "1".into()], None).is_err());
        assert!(pick_of(&single, &["7".into()], None).is_err());
        assert!(pick_of(&single, &[], Some("  ")).is_err());
        assert!(pick_of(&single, &["0".into()], Some("typed")).is_err());
        let typed = pick_of(&single, &[], Some("line one\nline two")).unwrap();
        assert_eq!(typed.text.as_deref(), Some("line one line two"));
        let multiple = question(true);
        assert_eq!(
            pick_of(&multiple, &["2".into(), "0".into(), "2".into()], None)
                .unwrap()
                .options,
            [0, 2]
        );
    }

    #[test]
    fn run_modes_map_to_fixed_flags() {
        assert_eq!(
            mode_args(AgentKind::Claude, &RunMode::PlanOnly),
            ["--permission-mode", "plan"]
        );
        assert_eq!(mode_args(AgentKind::Codex, &RunMode::Auto), ["--full-auto"]);
        assert!(mode_args(AgentKind::Claude, &RunMode::Normal).is_empty());
    }

    #[test]
    fn folders_match_without_trailing_separators() {
        assert!(same_folder("/work/app/", "/work/app"));
        assert!(!same_folder("/work/app", "/work/other"));
        assert!(!same_folder("/work/app", " "));
    }
}
