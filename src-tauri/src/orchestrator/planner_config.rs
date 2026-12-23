//! What a terminal needs at launch to be a planner: the config files that point its CLI at the
//! orchestrator's MCP server, each carrying the id of the terminal it belongs to.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

use super::{prepare, OrchestratorState};
use crate::orchestrator_core::Planner;

const SERVER_NAME: &str = "alethe";

/// The orchestrator's MCP endpoint as one planner calls it.
struct PlannerEndpoint {
    /// The base url of the agent listener, without the `/mcp` route.
    url: String,
    token: String,
    planner_id: String,
}

impl PlannerEndpoint {
    fn current(planner_id: String) -> Result<Self, String> {
        Ok(Self {
            url: crate::agents::events::agent_hooks_endpoint()?,
            token: crate::agents::events::agent_hooks_token(),
            planner_id,
        })
    }

    fn mcp_config(&self) -> Value {
        json!({
            "mcpServers": {
                SERVER_NAME: {
                    "type": "http",
                    "url": format!("{}/mcp", self.url),
                    "headers": {
                        "X-Alethe-Token": self.token,
                        // One config per terminal, so a request says which session it came from.
                        "X-Alethe-Planner": self.planner_id
                    }
                }
            }
        })
    }

    /// The server as an Agent Client Protocol session takes it.
    fn acp_server(&self) -> AcpServer {
        let header = |name: &'static str, value: &str| AcpHeader {
            name,
            value: value.to_string(),
        };
        AcpServer {
            kind: "http",
            name: SERVER_NAME,
            url: format!("{}/mcp", self.url),
            headers: vec![
                header("X-Alethe-Token", &self.token),
                header("X-Alethe-Planner", &self.planner_id),
            ],
        }
    }

    // Namespaced by port, like the agent hooks file: two instances writing one shared path would
    // leave whichever started last owning it, pointing the other one's terminals at the wrong app.
    fn file_tag(&self) -> String {
        let port = self.url.rsplit(':').next().unwrap_or("0");
        let safe: String = self
            .planner_id
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
            .collect();
        format!("{port}-{safe}")
    }
}

#[derive(Serialize)]
struct AcpHeader {
    name: &'static str,
    value: String,
}

#[derive(Serialize)]
struct AcpServer {
    #[serde(rename = "type")]
    kind: &'static str,
    name: &'static str,
    url: String,
    headers: Vec<AcpHeader>,
}

/// What a chat over the Agent Client Protocol passes when it opens its session as a planner.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AcpPlannerSession {
    mcp_servers: Vec<AcpServer>,
    instructions: String,
}

fn write_json(path: &Path, value: &Value) -> Result<(), String> {
    let body = serde_json::to_string_pretty(value).map_err(|error| error.to_string())?;
    std::fs::write(path, body).map_err(|error| format!("write_failed:{error}"))
}

fn register(app: &AppHandle, planner: Planner) {
    let state = app.state::<OrchestratorState>();
    prepare(app, &state);
    state.core.register_planner(planner);
}

/// The `--mcp-config` file of a Claude terminal.
#[tauri::command(async)]
pub fn orchestrator_mcp_config_path(
    app: AppHandle,
    planner_id: String,
    planner_label: String,
    planner_agent: String,
    planner_cwd: Option<String>,
) -> Result<String, String> {
    register(
        &app,
        Planner {
            id: planner_id.clone(),
            label: planner_label,
            agent: planner_agent,
            cwd: planner_cwd,
        },
    );
    let endpoint = PlannerEndpoint::current(planner_id)?;
    let path = std::env::temp_dir().join(format!(
        "alethe-orchestrator-mcp-{}.json",
        endpoint.file_tag()
    ));
    write_json(&path, &endpoint.mcp_config())?;
    Ok(path.to_string_lossy().into_owned())
}

fn register_antigravity(
    app: &AppHandle,
    planner_id: &str,
    label: String,
    cwd: Option<String>,
) -> String {
    register(
        app,
        Planner {
            id: planner_id.to_string(),
            label,
            agent: "antigravity".into(),
            cwd,
        },
    );
    app.state::<OrchestratorState>()
        .core
        .planner_instructions(planner_id)
}

/// The folder an Antigravity terminal gets through `--add-dir`. The CLI has no flag for an MCP
/// config, but it loads the plugins of every folder in the session's workspace, so a folder with
/// just our plugin gives this one session the tools without touching the repository or the
/// person's own `~/.gemini` config.
#[tauri::command(async)]
pub fn orchestrator_antigravity_dir(
    app: AppHandle,
    planner_id: String,
    planner_label: String,
    planner_cwd: Option<String>,
) -> Result<String, String> {
    let instructions = register_antigravity(&app, &planner_id, planner_label, planner_cwd);
    let endpoint = PlannerEndpoint::current(planner_id)?;
    let dir = write_antigravity_dir(&std::env::temp_dir(), &endpoint, &instructions)?;
    Ok(dir.to_string_lossy().into_owned())
}

/// Registers an Antigravity chat as a planner. Unlike a terminal, its protocol takes MCP servers
/// and instructions when the session opens, so the tools are there from the first turn.
#[tauri::command(async)]
pub fn orchestrator_antigravity_session(
    app: AppHandle,
    planner_id: String,
    planner_label: String,
    planner_cwd: Option<String>,
) -> Result<AcpPlannerSession, String> {
    let instructions = register_antigravity(&app, &planner_id, planner_label, planner_cwd);
    let endpoint = PlannerEndpoint::current(planner_id)?;
    Ok(AcpPlannerSession {
        mcp_servers: vec![endpoint.acp_server()],
        instructions,
    })
}

fn write_antigravity_dir(
    parent: &Path,
    endpoint: &PlannerEndpoint,
    instructions: &str,
) -> Result<PathBuf, String> {
    let dir = parent.join(format!("alethe-antigravity-{}", endpoint.file_tag()));
    let plugin = dir.join(".agents").join("plugins").join(SERVER_NAME);
    let rules = plugin.join("rules");
    std::fs::create_dir_all(&rules).map_err(|error| format!("mkdir_failed:{error}"))?;
    write_json(&plugin.join("plugin.json"), &json!({ "name": SERVER_NAME }))?;
    write_json(&plugin.join("mcp_config.json"), &endpoint.mcp_config())?;
    // Antigravity only links to the instructions an MCP server sends; a plugin rule is in the
    // context from the first turn, which is when the planner picks what to use.
    std::fs::write(rules.join("AGENTS.md"), instructions)
        .map_err(|error| format!("write_failed:{error}"))?;
    Ok(dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn endpoint(planner_id: &str) -> PlannerEndpoint {
        PlannerEndpoint {
            url: "http://127.0.0.1:4123".into(),
            token: "secret".into(),
            planner_id: planner_id.into(),
        }
    }

    fn temp_parent() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alethe-planner-{}", nanoid::nanoid!(8)));
        std::fs::create_dir_all(&dir).expect("temp dir");
        dir
    }

    fn read(path: PathBuf) -> Value {
        serde_json::from_str(&std::fs::read_to_string(path).expect("file")).expect("json")
    }

    #[test]
    fn an_antigravity_terminal_gets_a_plugin_that_names_it() {
        let parent = temp_parent();
        let dir =
            write_antigravity_dir(&parent, &endpoint("pty/1"), "Read me first").expect("written");

        assert_eq!(dir, parent.join("alethe-antigravity-4123-pty-1"));
        let plugin = dir.join(".agents/plugins/alethe");
        assert_eq!(read(plugin.join("plugin.json"))["name"], "alethe");
        let server = &read(plugin.join("mcp_config.json"))["mcpServers"]["alethe"];
        assert_eq!(server["url"], "http://127.0.0.1:4123/mcp");
        assert_eq!(server["headers"]["X-Alethe-Token"], "secret");
        assert_eq!(server["headers"]["X-Alethe-Planner"], "pty/1");
        assert_eq!(
            std::fs::read_to_string(plugin.join("rules/AGENTS.md")).expect("rules"),
            "Read me first"
        );
        let _ = std::fs::remove_dir_all(parent);
    }

    #[test]
    fn a_chat_session_gets_the_server_in_the_protocol_shape() {
        let server = serde_json::to_value(endpoint("chat-1").acp_server()).expect("json");
        assert_eq!(
            server,
            json!({
                "type": "http",
                "name": "alethe",
                "url": "http://127.0.0.1:4123/mcp",
                "headers": [
                    { "name": "X-Alethe-Token", "value": "secret" },
                    { "name": "X-Alethe-Planner", "value": "chat-1" }
                ]
            })
        );
    }

    #[test]
    fn a_relaunch_rewrites_its_own_folder_and_leaves_the_others() {
        let parent = temp_parent();
        let first = write_antigravity_dir(&parent, &endpoint("a"), "old").expect("written");
        let other = write_antigravity_dir(&parent, &endpoint("b"), "other").expect("written");
        let again = write_antigravity_dir(&parent, &endpoint("a"), "new").expect("written");

        let rules = |dir: &Path| {
            std::fs::read_to_string(dir.join(".agents/plugins/alethe/rules/AGENTS.md"))
                .expect("rules")
        };
        assert_eq!(first, again);
        assert_eq!(rules(&again), "new");
        assert_eq!(rules(&other), "other");
        let _ = std::fs::remove_dir_all(parent);
    }
}
