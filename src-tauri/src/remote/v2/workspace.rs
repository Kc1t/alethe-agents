//! The agent tabs of the workspace, read from `projects.json`: each Claude Code or Codex sub-tab
//! is one v2 session, whichever pane or project holds it.

use std::path::Path;

use alethe_proto::model::ProjectInfo;
use serde::Deserialize;

use super::desktop::{AgentKind, AgentTab, Workspace, WorkspaceProject};

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct Document {
    projects: Vec<ProjectDoc>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct ProjectDoc {
    id: String,
    name: String,
    default_cwd: Option<String>,
    terminals: Vec<TerminalDoc>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct TerminalDoc {
    id: String,
    cwd: Option<String>,
    tabs: Vec<TabDoc>,
    last_used_at: Option<f64>,
    /// Set on a terminal that works in a worktree of its own, whose folder is not the project's.
    worktree_agent_id: Option<String>,
}

#[derive(Deserialize, Default)]
#[serde(default, rename_all = "camelCase")]
struct TabDoc {
    id: String,
    #[serde(rename = "type")]
    kind: String,
    name: Option<String>,
    cwd: Option<String>,
    pty_id: Option<String>,
    session_id: Option<String>,
    last_used_at: Option<f64>,
}

fn filled(value: &Option<String>) -> Option<&str> {
    value
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty())
}

/// The project's folder: its default one, else the folder of the terminal used last outside a
/// worktree, as the window picks one for new terminals.
fn project_folder(project: &ProjectDoc) -> Option<String> {
    if let Some(folder) = filled(&project.default_cwd) {
        return Some(folder.to_owned());
    }
    let mut terminals: Vec<&TerminalDoc> = project
        .terminals
        .iter()
        .filter(|terminal| terminal.worktree_agent_id.is_none())
        .collect();
    terminals.sort_by(|a, b| {
        b.last_used_at
            .unwrap_or(0.0)
            .total_cmp(&a.last_used_at.unwrap_or(0.0))
    });
    terminals.into_iter().find_map(|terminal| {
        filled(&terminal.cwd)
            .or_else(|| terminal.tabs.iter().find_map(|tab| filled(&tab.cwd)))
            .map(str::to_owned)
    })
}

/// Parses a `projects.json` document; `None` when it is not one.
pub(crate) fn parse(text: &str) -> Option<Workspace> {
    let document: Document = serde_json::from_str(text).ok()?;
    let mut workspace = Workspace::default();
    for project in document.projects {
        let project_cwd = project_folder(&project);
        if let Some(folder) = project_cwd.clone() {
            let name = Path::new(&folder)
                .file_name()
                .map(|name| name.to_string_lossy().into_owned())
                .filter(|_| project.name.trim().is_empty())
                .unwrap_or_else(|| project.name.clone());
            workspace.projects.push(WorkspaceProject {
                id: project.id.clone(),
                info: ProjectInfo { name, folder },
            });
        }
        for terminal in &project.terminals {
            for tab in &terminal.tabs {
                let Some(agent) = AgentKind::parse(&tab.kind) else {
                    continue;
                };
                if tab.id.is_empty() {
                    continue;
                }
                let cwd = filled(&tab.cwd)
                    .or(filled(&terminal.cwd))
                    .or(project_cwd.as_deref())
                    .unwrap_or("")
                    .to_owned();
                workspace.tabs.push(AgentTab {
                    id: tab.id.clone(),
                    project_id: project.id.clone(),
                    project: project.name.clone(),
                    terminal_id: terminal.id.clone(),
                    agent,
                    name: filled(&tab.name).unwrap_or(agent.label()).to_owned(),
                    cwd,
                    pty_id: filled(&tab.pty_id).map(str::to_owned),
                    conversation: filled(&tab.session_id).map(str::to_owned),
                    last_used_at: tab
                        .last_used_at
                        .filter(|at| at.is_finite() && *at > 0.0)
                        .map(|at| at as u64),
                });
            }
        }
    }
    Some(workspace)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn agent_tabs_become_sessions_with_the_folder_they_run_in() {
        let workspace = parse(
            r#"{"projects":[{"id":"p1","name":"Shop","defaultCwd":"/work/shop","terminals":[
                {"id":"t1","cwd":"/work/shop/.alethe/worktrees/x","tabs":[
                    {"id":"a","type":"claude","name":"Claude Code","cwd":"","ptyId":"pty-1",
                     "sessionId":"5f1c","lastUsedAt":1766570400000},
                    {"id":"b","type":"shell","name":"Shell","cwd":"","ptyId":"pty-2"}]},
                {"id":"t2","cwd":"","tabs":[{"id":"c","type":"codex","name":"","cwd":"",
                     "ptyId":null}]}]},
              {"id":"p2","name":"Notes","terminals":[]},
              {"id":"p3","name":"Docs","terminals":[
                {"id":"t3","cwd":"/work/docs/.alethe/worktrees/a","worktreeAgentId":"cl-1",
                 "lastUsedAt":9,"tabs":[]},
                {"id":"t4","cwd":"/work/docs","lastUsedAt":1,"tabs":[]}]}]}"#,
        )
        .unwrap();
        assert_eq!(workspace.projects.len(), 2);
        assert_eq!(workspace.projects[0].info.folder, "/work/shop");
        assert_eq!(workspace.projects[1].info.folder, "/work/docs");
        assert_eq!(workspace.tabs.len(), 2);
        let claude = &workspace.tabs[0];
        assert_eq!(claude.cwd, "/work/shop/.alethe/worktrees/x");
        assert_eq!(claude.pty_id.as_deref(), Some("pty-1"));
        assert_eq!(claude.conversation.as_deref(), Some("5f1c"));
        assert_eq!(claude.last_used_at, Some(1_766_570_400_000));
        let codex = &workspace.tabs[1];
        assert_eq!(
            (codex.agent, codex.name.as_str()),
            (AgentKind::Codex, "Codex")
        );
        assert_eq!(codex.cwd, "/work/shop");
        assert_eq!(codex.pty_id, None);
    }

    #[test]
    fn a_broken_file_is_no_workspace() {
        assert_eq!(parse("{not json"), None);
        assert_eq!(parse("{}"), Some(Workspace::default()));
    }
}
