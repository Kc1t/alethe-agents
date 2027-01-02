mod settings;
#[cfg(test)]
mod tests;

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::agents::provider_common::run_blocking;
use settings::{orca_settings, t3_settings, AppSettings};

const ORCA_DIRS: [&str; 2] = ["orca", "Orca"];
const ORCA_INDEX: &str = "orca-profile-index.json";
const ORCA_DATABASE: &str = "profile-state.db";
const ORCA_JSON: &str = "orca-data.json";
const ORCA_LOCAL_HOST: &str = "local";
const T3_DATABASES: [&str; 2] = ["statev2.sqlite", "state.sqlite"];

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum OtherApp {
    Orca,
    T3,
    Maestri,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct FoundProject {
    pub name: String,
    pub path: String,
}

#[derive(Debug, Serialize)]
pub struct AppSetup {
    pub app: OtherApp,
    pub projects: Vec<FoundProject>,
    pub settings: AppSettings,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OrcaIndex {
    active_profile_id: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OrcaRepo {
    path: String,
    #[serde(default)]
    display_name: String,
    connection_id: Option<String>,
    execution_host_id: Option<String>,
}

impl OrcaRepo {
    fn is_local(&self) -> bool {
        let host = self.execution_host_id.as_deref();
        self.connection_id.is_none() && host.unwrap_or(ORCA_LOCAL_HOST) == ORCA_LOCAL_HOST
    }
}

#[derive(Deserialize)]
struct MaestriFile {
    payload: MaestriWorkspace,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct MaestriWorkspace {
    #[serde(default)]
    name: String,
    working_directory: Option<String>,
}

#[tauri::command]
pub async fn scan_other_apps() -> Result<Vec<AppSetup>, String> {
    run_blocking("scan_other_apps", || {
        let home = dirs_next::home_dir().ok_or("home folder unavailable")?;
        let config = dirs_next::config_dir().ok_or("config folder unavailable")?;
        Ok(scan_in(&home, &config))
    })
    .await
}

fn scan_in(home: &Path, config: &Path) -> Vec<AppSetup> {
    let orca = ORCA_DIRS
        .iter()
        .map(|dir| config.join(dir))
        .find(|root| root.join(ORCA_INDEX).is_file() || root.join(ORCA_JSON).is_file());
    let t3 = home.join(".t3").join("userdata");
    let maestri = maestri_projects(&home.join(".maestri").join("workspaces"));
    let (orca_projects, orca_settings) = orca
        .map(|root| (orca_projects(&root), orca_settings(&root, home)))
        .unwrap_or_default();
    [
        (OtherApp::Orca, orca_projects, orca_settings),
        (OtherApp::T3, t3_projects(&t3), t3_settings(&t3)),
        (OtherApp::Maestri, maestri, AppSettings::default()),
    ]
    .into_iter()
    .map(|(app, found, settings)| AppSetup {
        app,
        projects: usable(found),
        settings,
    })
    .filter(|entry| !entry.projects.is_empty() || entry.settings != AppSettings::default())
    .collect()
}

fn usable(found: Vec<FoundProject>) -> Vec<FoundProject> {
    let mut kept: Vec<FoundProject> = Vec::new();
    for project in found {
        let folder: PathBuf = Path::new(project.path.trim()).components().collect();
        if !folder.is_absolute() || !folder.is_dir() {
            continue;
        }
        let path = folder.to_string_lossy().into_owned();
        if kept.iter().any(|other| other.path == path) {
            continue;
        }
        let name = match project.name.trim() {
            "" => folder
                .file_name()
                .map_or_else(|| path.clone(), |name| name.to_string_lossy().into_owned()),
            name => name.to_string(),
        };
        kept.push(FoundProject { name, path });
    }
    kept
}

fn read_json<T: DeserializeOwned>(path: &Path) -> Option<T> {
    serde_json::from_str(&fs::read_to_string(path).ok()?).ok()
}

fn open_read_only(path: &Path) -> Option<rusqlite::Connection> {
    if !path.is_file() {
        return None;
    }
    rusqlite::Connection::open_with_flags(
        path,
        rusqlite::OpenFlags::SQLITE_OPEN_READ_ONLY | rusqlite::OpenFlags::SQLITE_OPEN_NO_MUTEX,
    )
    .ok()
}

fn orca_document<T: DeserializeOwned>(root: &Path, domain: &str) -> Option<T> {
    let profile = read_json::<OrcaIndex>(&root.join(ORCA_INDEX))
        .map(|index| root.join("profiles").join(index.active_profile_id));
    profile
        .and_then(|dir| {
            orca_database_document(&dir.join(ORCA_DATABASE), domain)
                .or_else(|| orca_json_document(&dir.join(ORCA_JSON), domain))
        })
        .or_else(|| orca_json_document(&root.join(ORCA_JSON), domain))
}

fn orca_database_document<T: DeserializeOwned>(path: &Path, domain: &str) -> Option<T> {
    let payload: String = open_read_only(path)?
        .query_row(
            "SELECT payload FROM profile_state_documents WHERE domain = ?1",
            [domain],
            |row| row.get(0),
        )
        .ok()?;
    serde_json::from_str(&payload).ok()
}

fn orca_json_document<T: DeserializeOwned>(path: &Path, domain: &str) -> Option<T> {
    let mut data: HashMap<String, Value> = read_json(path)?;
    serde_json::from_value(data.remove(domain)?).ok()
}

fn orca_projects(root: &Path) -> Vec<FoundProject> {
    let repos: Vec<OrcaRepo> = orca_document(root, "repos").unwrap_or_default();
    repos
        .into_iter()
        .filter(OrcaRepo::is_local)
        .map(|repo| FoundProject {
            name: repo.display_name,
            path: repo.path,
        })
        .collect()
}

fn t3_projects(userdata: &Path) -> Vec<FoundProject> {
    T3_DATABASES
        .iter()
        .find_map(|file| t3_database_projects(&userdata.join(file)))
        .unwrap_or_default()
}

fn t3_database_projects(path: &Path) -> Option<Vec<FoundProject>> {
    let connection = open_read_only(path)?;
    let mut statement = connection
        .prepare("SELECT * FROM projection_projects WHERE deleted_at IS NULL")
        .ok()?;
    // Older T3 Code databases have no `archived_at` column.
    let has_archive = statement.column_names().contains(&"archived_at");
    let rows = statement
        .query_map([], |row| {
            let archived: Option<String> = if has_archive {
                row.get("archived_at")?
            } else {
                None
            };
            let project = FoundProject {
                name: row.get("title")?,
                path: row.get("workspace_root")?,
            };
            Ok(archived.is_none().then_some(project))
        })
        .ok()?;
    Some(rows.flatten().flatten().collect())
}

fn maestri_projects(workspaces: &Path) -> Vec<FoundProject> {
    let Ok(entries) = fs::read_dir(workspaces) else {
        return Vec::new();
    };
    let mut found: Vec<FoundProject> = entries
        .flatten()
        .filter_map(|entry| read_json::<MaestriFile>(&entry.path().join("workspace.json")))
        .filter_map(|file| {
            Some(FoundProject {
                name: file.payload.name,
                path: file.payload.working_directory?,
            })
        })
        .collect();
    found.sort_by_key(|project| project.name.to_lowercase());
    found
}
