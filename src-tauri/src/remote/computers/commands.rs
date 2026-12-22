//! What the Computers plugin does with linked computers. Linking and removing one happens only here: no agent
//! tool reaches these commands.

use serde::Serialize;
use tauri::AppHandle;

use super::{
    linked, AppLinks, Client, LinkError, LinkErrorKind, LinkedComputer, LinkedComputers, OFF_HERE,
};

/// A linked computer without its secret or address, which stay in Rust.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedComputerInfo {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub linked_at: String,
}

impl From<&LinkedComputer> for LinkedComputerInfo {
    fn from(computer: &LinkedComputer) -> Self {
        Self {
            id: computer.id.clone(),
            name: computer.name.clone(),
            platform: computer.platform.clone(),
            linked_at: computer.linked_at.clone(),
        }
    }
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedComputerStatus {
    pub id: String,
    pub name: String,
    pub platform: String,
    pub online: bool,
    pub allows_control: Option<bool>,
    /// What it answered instead, when it was reached and refused.
    pub problem: Option<String>,
}

/// Asks every linked computer at once, so one that is off does not hold up the others.
pub(super) async fn statuses(
    linked: &LinkedComputers,
    client: &Client,
) -> Vec<LinkedComputerStatus> {
    let asked = linked
        .store
        .computers()
        .into_iter()
        .map(|computer| async move {
            let answer = client.allows_control(&computer).await;
            let problem = answer
                .as_ref()
                .err()
                .filter(|error| {
                    ![LinkErrorKind::Unreachable, LinkErrorKind::Unanswered].contains(&error.kind)
                })
                .map(|error| error.message.clone());
            let allows_control = answer.ok();
            LinkedComputerStatus {
                id: computer.id,
                name: computer.name,
                platform: computer.platform,
                online: allows_control.is_some(),
                allows_control,
                problem,
            }
        });
    futures_util::future::join_all(asked).await
}

fn listed(linked: &LinkedComputers) -> Vec<LinkedComputerInfo> {
    linked
        .store
        .computers()
        .iter()
        .map(LinkedComputerInfo::from)
        .collect()
}

fn unavailable(message: String) -> LinkError {
    LinkError::new(LinkErrorKind::Refused, message)
}

/// None while linked computers are off, so nothing turns remote control on for them.
#[tauri::command(async)]
pub fn linked_computers_list(app: AppHandle) -> Result<Vec<LinkedComputerInfo>, String> {
    let linked = AppLinks::new(app).computers()?;
    if !linked.is_active() {
        return Ok(Vec::new());
    }
    Ok(listed(&linked))
}

#[tauri::command]
pub async fn linked_computers_status(app: AppHandle) -> Result<Vec<LinkedComputerStatus>, String> {
    let links = AppLinks::new(app);
    let (linked, client) = (links.computers()?, links.client()?);
    if !linked.is_active() {
        return Err(OFF_HERE.to_string());
    }
    Ok(statuses(&linked, &client).await)
}

/// Links the computer whose pairing link the person pasted.
#[tauri::command]
pub async fn linked_computers_connect(
    app: AppHandle,
    link: String,
) -> Result<Vec<LinkedComputerInfo>, LinkError> {
    let links = AppLinks::new(app);
    if !links.computers().map_err(unavailable)?.is_active() {
        return Err(unavailable(OFF_HERE.to_string()));
    }
    links.client().map_err(unavailable)?.link(&link).await?;
    links.announce_change();
    Ok(listed(&*links.computers().map_err(unavailable)?))
}

#[tauri::command]
pub async fn linked_computers_remove(
    app: AppHandle,
    id: String,
) -> Result<Vec<LinkedComputerInfo>, LinkError> {
    let links = AppLinks::new(app);
    links.client().map_err(unavailable)?.remove(&id).await?;
    links.announce_change();
    Ok(listed(&*links.computers().map_err(unavailable)?))
}

/// "Let linked computers control this Alethe".
#[tauri::command]
pub fn linked_computers_set_allowed(allowed: bool) {
    linked().set_allowed(allowed);
}
