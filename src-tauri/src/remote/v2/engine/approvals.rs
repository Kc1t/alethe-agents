//! Approvals by id. Claude Code asks Alethe through its `PermissionRequest` hook before showing
//! a permission prompt; while a phone is connected and nobody is at the computer, the request is
//! held and shown on the phone as an approval whose id is the hold. Deciding answers the hook;
//! a hold that was already answered (on the computer, by voice, or released) is a conflict.

use std::sync::Arc;

use alethe_host::{BackendError, BackendResult};
use alethe_proto::ids::SessionId;
use alethe_proto::messages::DecideApproval;
use alethe_proto::model::{Approval, Decision, DiffLine, DiffLineKind, FileChange};
use serde::{Deserialize, Serialize};
use serde_json::value::RawValue;

use super::Engine;
use crate::remote::v2::desktop::{ActivityKind, AgentKind};
use crate::remote::v2::timeline::clip;
use crate::remote::v2::transcript::tools::{file_change, labeled, mcp_title, relative, whole_file};

/// Questions are answered in the terminal (see `control.rs`), never held.
const QUESTION_TOOL: &str = "AskUserQuestion";
const PLAN_CHARS: usize = 4_000;
const HOOK_EVENT: &str = "PermissionRequest";

/// A permission request the hook listener holds for the phone.
#[derive(Debug, Clone, Default)]
pub(crate) struct HeldRequest {
    pub(crate) tool: String,
    /// The tool input, as raw JSON.
    pub(crate) input: Option<String>,
    /// Claude's "always allow" rule suggestions, as raw JSON.
    pub(crate) suggestions: Option<String>,
}

pub(super) struct Hold {
    pub(super) session: String,
    item: String,
    suggestions: Option<Box<RawValue>>,
}

/// The tool input fields an approval shows.
#[derive(Deserialize, Default)]
#[serde(default)]
struct ToolInput {
    command: Option<String>,
    description: Option<String>,
    file_path: Option<String>,
    notebook_path: Option<String>,
    old_string: Option<String>,
    new_string: Option<String>,
    content: Option<String>,
    plan: Option<String>,
    url: Option<String>,
    prompt: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HookReply<'a> {
    hook_specific_output: HookOutput<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HookOutput<'a> {
    hook_event_name: &'static str,
    decision: HookDecision<'a>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct HookDecision<'a> {
    behavior: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    updated_permissions: Option<&'a RawValue>,
    #[serde(skip_serializing_if = "Option::is_none")]
    interrupt: Option<bool>,
}

fn reply(decision: HookDecision<'_>) -> String {
    let reply = HookReply {
        hook_specific_output: HookOutput {
            hook_event_name: HOOK_EVENT,
            decision,
        },
    };
    serde_json::to_string(&reply).unwrap_or_default()
}

fn decision_body(decision: &Decision, hold: &Hold, device: &str) -> BackendResult<String> {
    let decision = match decision {
        Decision::AllowOnce => HookDecision {
            behavior: "allow",
            message: None,
            updated_permissions: None,
            interrupt: None,
        },
        // Claude's own suggestions are the rules "don't ask again" adds at the computer.
        Decision::AllowAlways => HookDecision {
            behavior: "allow",
            message: None,
            updated_permissions: hold.suggestions.as_deref(),
            interrupt: None,
        },
        Decision::Deny => HookDecision {
            behavior: "deny",
            message: Some(format!("{device} denied this from the phone.")),
            updated_permissions: None,
            interrupt: None,
        },
        _ => return Err(BackendError::invalid("unknown decision")),
    };
    Ok(reply(decision))
}

fn settled() -> BackendError {
    BackendError::conflict("This approval is no longer waiting")
}

impl Engine {
    /// Whether the hook listener should hold this request for a phone.
    pub(crate) fn wants_permission(&self, planner: &str, tool: &str) -> bool {
        if tool == QUESTION_TOOL || self.desktop.user_present() {
            return false;
        }
        let state = self.lock();
        !state.phones.is_empty()
            && state.sessions.values().any(|session| {
                session.alive
                    && session.tab.agent == AgentKind::Claude
                    && session.tab.pty_id.as_deref() == Some(planner)
            })
    }

    /// The listener holds `hold` for the session whose PTY is `planner`.
    pub(crate) fn permission_held(&self, planner: &str, hold: &str, request: HeldRequest) {
        let shown = {
            let mut state = self.lock();
            let state = &mut *state;
            let session = state
                .sessions
                .values_mut()
                .find(|session| session.tab.pty_id.as_deref() == Some(planner));
            match session {
                Some(session) => {
                    let item = format!("approval:{hold}");
                    let approval = approval_of(hold, &request, &session.tab.cwd);
                    let now = crate::agents::provider_common::now_ms();
                    let mut out = Vec::new();
                    session.timeline.approval(
                        &item,
                        Some(now),
                        session.read_to,
                        approval,
                        &mut out,
                    );
                    let suggestions = request
                        .suggestions
                        .and_then(|raw| RawValue::from_string(raw).ok());
                    state.holds.insert(
                        hold.to_owned(),
                        Hold {
                            session: session.tab.id.clone(),
                            item,
                            suggestions,
                        },
                    );
                    self.push(&session.id(), out);
                    self.publish(session, true);
                    true
                }
                None => false,
            }
        };
        if !shown {
            self.desktop.permission_release(&[hold.to_owned()]);
        }
    }

    /// The hold was answered: by a phone, by voice (`decision`), or handed back to the
    /// terminal's own prompt (`None`).
    pub(crate) fn permission_settled(&self, hold: &str, decision: Option<Decision>) {
        let mut state = self.lock();
        let state = &mut *state;
        let Some(held) = state.holds.remove(hold) else {
            return;
        };
        let Some(session) = state.sessions.get_mut(&held.session) else {
            return;
        };
        let mut out = Vec::new();
        session
            .timeline
            .approval_settled(&held.item, decision, &mut out);
        self.push(&session.id(), out);
        self.publish(session, true);
    }

    pub(crate) fn decide(&self, device: &str, request: DecideApproval) -> BackendResult<()> {
        let body = {
            let state = self.lock();
            let hold = state
                .holds
                .get(&request.approval_id)
                .filter(|hold| hold.session == request.session.as_str())
                .ok_or_else(settled)?;
            decision_body(&request.decision, hold, device)?
        };
        self.desktop
            .permission_answer(&request.approval_id, Some(body))
            .map_err(|_| settled())?;
        self.permission_settled(&request.approval_id, Some(request.decision.clone()));
        let kind = match request.decision {
            Decision::Deny => ActivityKind::Denied,
            _ => ActivityKind::Allowed,
        };
        let title = self.title_of(&request.session);
        self.desktop.activity(device, kind, &title);
        Ok(())
    }

    pub(super) fn hold_of(&self, session: &SessionId) -> Option<String> {
        let state = self.lock();
        state
            .holds
            .iter()
            .find(|(_, hold)| hold.session == session.as_str())
            .map(|(id, _)| id.clone())
    }

    /// Denies a held request and ends the turn. Returns whether the hold was still there.
    pub(super) fn interrupt_hold(&self, hold: &str) -> bool {
        let body = reply(HookDecision {
            behavior: "deny",
            message: Some("Stopped from the phone.".to_owned()),
            updated_permissions: None,
            interrupt: Some(true),
        });
        if self.desktop.permission_answer(hold, Some(body)).is_err() {
            return false;
        }
        self.permission_settled(hold, Some(Decision::Deny));
        true
    }

    /// Hands every held request back to the terminal: the person came back to the computer.
    pub(crate) fn release_holds(&self) {
        let holds: Vec<String> = self.lock().holds.keys().cloned().collect();
        self.release(holds);
    }

    /// Answers holds with no decision. Never call with the state lock held: releasing calls
    /// back into [`Engine::permission_settled`].
    pub(super) fn release(&self, holds: Vec<String>) {
        if !holds.is_empty() {
            let desktop = Arc::clone(&self.desktop);
            desktop.permission_release(&holds);
        }
    }
}

/// What the phone shows for a held request.
fn approval_of(hold: &str, request: &HeldRequest, cwd: &str) -> Approval {
    let input: ToolInput = request
        .input
        .as_deref()
        .and_then(|raw| serde_json::from_str(raw).ok())
        .unwrap_or_default();
    let path = input
        .file_path
        .as_deref()
        .or(input.notebook_path.as_deref())
        .map(|path| relative(path, cwd));
    let tool = request.tool.as_str();
    let (title, command, explanation, change) = match tool {
        "Bash" => (
            "Run a command".to_owned(),
            input.command.unwrap_or_default(),
            input.description.unwrap_or_default(),
            None,
        ),
        "Edit" | "MultiEdit" | "NotebookEdit" => (
            labeled("Edit", path.as_deref()),
            path.clone().unwrap_or_default(),
            String::new(),
            path.clone().and_then(|path| edit_preview(path, &input)),
        ),
        "Write" => (
            labeled("Write", path.as_deref()),
            path.clone().unwrap_or_default(),
            String::new(),
            path.clone()
                .zip(input.content.as_deref())
                .map(|(path, content)| whole_file(path, content, true)),
        ),
        "WebFetch" => (
            "Fetch a page".to_owned(),
            input.url.unwrap_or_default(),
            input.prompt.unwrap_or_default(),
            None,
        ),
        "ExitPlanMode" => (
            "Approve the plan".to_owned(),
            String::new(),
            clip(input.plan.as_deref().unwrap_or("").trim(), PLAN_CHARS),
            None,
        ),
        other => match mcp_title(other) {
            Some(name) => (format!("Use {name}"), name, String::new(), None),
            None => (
                labeled("Use", Some(other)),
                other.to_owned(),
                String::new(),
                None,
            ),
        },
    };
    Approval {
        approval_id: hold.to_owned(),
        title,
        command,
        explanation,
        chips: vec![tool.to_owned()],
        change,
        decision: None,
    }
}

/// An edit's old and new text as removed and added lines.
fn edit_preview(path: String, input: &ToolInput) -> Option<FileChange> {
    let old = input.old_string.as_deref()?;
    let new = input.new_string.as_deref()?;
    let lines = old
        .lines()
        .map(|line| DiffLine::new(DiffLineKind::Removed, line))
        .chain(
            new.lines()
                .map(|line| DiffLine::new(DiffLineKind::Added, line)),
        );
    Some(file_change(path, lines))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hold(suggestions: Option<&str>) -> Hold {
        Hold {
            session: "s".into(),
            item: "approval:h".into(),
            suggestions: suggestions.and_then(|raw| RawValue::from_string(raw.into()).ok()),
        }
    }

    #[test]
    fn decisions_become_the_hook_reply_claude_reads() {
        let once = decision_body(&Decision::AllowOnce, &hold(None), "Pixel").unwrap();
        assert_eq!(
            once,
            r#"{"hookSpecificOutput":{"hookEventName":"PermissionRequest","decision":{"behavior":"allow"}}}"#
        );
        let rule = r#"[{"type":"addRules","rules":[{"toolName":"Bash"}],"behavior":"allow","destination":"localSettings"}]"#;
        let always = decision_body(&Decision::AllowAlways, &hold(Some(rule)), "Pixel").unwrap();
        assert!(always.contains(&format!(r#""updatedPermissions":{rule}"#)));
        let deny = decision_body(&Decision::Deny, &hold(None), "Pixel").unwrap();
        assert!(deny.contains(r#""behavior":"deny""#));
        assert!(deny.contains("Pixel denied this from the phone."));
    }

    #[test]
    fn approvals_show_what_the_tool_will_do() {
        let request = HeldRequest {
            tool: "Edit".into(),
            input: Some(
                r#"{"file_path":"/work/app/src/a.rs","old_string":"a\nb","new_string":"c"}"#.into(),
            ),
            suggestions: None,
        };
        let approval = approval_of("h1", &request, "/work/app");
        assert_eq!(approval.title, "Edit src/a.rs");
        let change = approval.change.unwrap();
        assert_eq!((change.added, change.removed), (1, 2));
        let bash = HeldRequest {
            tool: "Bash".into(),
            input: Some(r#"{"command":"rm -rf build","description":"Clean the build"}"#.into()),
            suggestions: None,
        };
        let approval = approval_of("h2", &bash, "/work/app");
        assert_eq!(approval.command, "rm -rf build");
        assert_eq!(approval.explanation, "Clean the build");
        assert_eq!(
            approval_of(
                "h3",
                &HeldRequest {
                    tool: "mcp__gh__merge_pr".into(),
                    ..Default::default()
                },
                "/"
            )
            .title,
            "Use gh: merge pr"
        );
    }
}
