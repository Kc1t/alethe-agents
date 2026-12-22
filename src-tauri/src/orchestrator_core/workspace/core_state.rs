//! What the core keeps for workspace control: the app's host, and whether the person allows it.

use serde_json::Value;

use super::super::{guard, Core};
use super::*;

impl Core {
    pub fn set_workspace_control(&self, control: WorkspaceControl) {
        *guard(&self.workspace) = Some(control);
    }

    /// Whatever the setting says: a linked computer has a permission of its own.
    pub fn workspace_control(&self) -> Option<WorkspaceControl> {
        guard(&self.workspace).clone()
    }

    pub(in crate::orchestrator_core) fn controls_workspace(&self) -> bool {
        guard(&self.inner).workspace_control && guard(&self.workspace).is_some()
    }

    /// `None` for a tool that is not one of these, which includes all of them while the person has
    /// not turned them on.
    pub(in crate::orchestrator_core) fn call_workspace_tool(
        &self,
        name: &str,
        arguments: &Arguments,
        planner: Option<&str>,
    ) -> Option<Result<Value, String>> {
        if !is_workspace_tool(name) || !self.controls_workspace() {
            return None;
        }
        let control = self.workspace_control()?;
        let Some(planner) = planner else {
            return Some(Err(format!(
                "only an agent running in an Alethe terminal can use {name}"
            )));
        };
        let agent = guard(&self.inner)
            .planners
            .get(planner)
            .map(|planner| planner.agent.clone());
        let caller = Caller {
            id: planner.to_string(),
            agent,
        };
        Some(control.call(name, arguments, &caller))
    }

    /// Workers this agent delegated that have not finished.
    pub fn live_workers(&self, planner: &str) -> usize {
        guard(&self.inner).busy_for(Some(planner))
    }
}
