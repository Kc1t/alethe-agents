//! Linked computers inside the running app: which file holds them, what a call from one runs, and
//! how the workspace tools reach the others.

use std::sync::Arc;

use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter};

use super::desk::DeskHost;
use super::{linked, Client, LinkedCalls, LinkedComputers, OFF_HERE};
use crate::orchestrator_core::workspace::{ComputerLinks, ComputerStatus};
use crate::remote::hub;

// Plain names, so a plugin can hold the capability to listen to them.
const CHANGED_EVENT: &str = "computers-changed";
const LINKED_EVENT: &str = "computers-linked";
const DESK_CHANGED_EVENT: &str = "computers-desk-changed";

pub(crate) struct AppLinks {
    app: AppHandle,
}

impl AppLinks {
    pub(crate) fn new(app: AppHandle) -> Self {
        Self { app }
    }

    /// The links of the active profile. Cheap once its file is open.
    pub(super) fn computers(&self) -> Result<Arc<LinkedComputers>, String> {
        let linked = linked();
        let path = crate::system::paths::computers_file_path(&self.app)?;
        linked.open(&path)?;
        Ok(linked)
    }

    pub(super) fn client(&self) -> Result<Client, String> {
        Ok(Client::new(self.computers()?, hub().http_url()))
    }

    pub(super) fn announce_change(&self) {
        let _ = self.app.emit_to("main", CHANGED_EVENT, ());
    }
}

impl LinkedCalls for AppLinks {
    fn call(
        &self,
        link: &str,
        tool: &str,
        arguments: &Map<String, Value>,
    ) -> Result<Value, String> {
        crate::orchestrator::call_from_linked_computer(&self.app, link, tool, arguments)
    }

    fn changed(&self) {
        self.announce_change();
    }
}

impl DeskHost for AppLinks {
    fn own_url(&self) -> Option<String> {
        hub().http_url()
    }

    fn desk_changed(&self) {
        let _ = self.app.emit_to("main", DESK_CHANGED_EVENT, ());
    }

    fn linked(&self) {
        self.announce_change();
        let _ = self.app.emit_to("main", LINKED_EVENT, ());
    }
}

impl ComputerLinks for AppLinks {
    fn this_computer(&self) -> (String, String) {
        let linked = linked();
        let identity = linked.identity();
        (identity.name.clone(), identity.platform.to_string())
    }

    fn statuses(&self) -> Vec<ComputerStatus> {
        let (Ok(linked), Ok(client)) = (self.computers(), self.client()) else {
            return Vec::new();
        };
        if !linked.is_active() {
            return Vec::new();
        }
        tauri::async_runtime::block_on(super::commands::statuses(&linked, &client))
            .into_iter()
            .map(|status| ComputerStatus {
                id: status.id,
                name: status.name,
                platform: status.platform,
                online: status.online,
                allows_control: status.allows_control,
                problem: status.problem,
            })
            .collect()
    }

    fn call(
        &self,
        computer: &str,
        tool: &str,
        arguments: &Map<String, Value>,
    ) -> Result<(String, Value), String> {
        let linked = self.computers()?;
        if !linked.is_active() {
            return Err(OFF_HERE.to_string());
        }
        if !linked.has_any() {
            return Err("no computer is linked to this one".to_string());
        }
        let target = linked.store.find(computer).ok_or_else(|| {
            format!("no linked computer is called {computer}: call alethe_computers")
        })?;
        let client = self.client()?;
        tauri::async_runtime::block_on(client.call(&target, tool, arguments))
            .map(|reply| (target.name, reply))
            .map_err(|error| error.message)
    }
}
