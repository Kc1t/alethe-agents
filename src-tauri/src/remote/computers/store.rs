//! `computers.json`: this computer's id and the computers linked to it.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use super::{LinkError, LinkErrorKind};

pub(super) const MAX_COMPUTERS: usize = 8;
const MACHINE_ID_LENGTH: usize = 32;
const NAME_CHARACTERS: usize = 48;
const PLATFORM_CHARACTERS: usize = 16;
const FALLBACK_NAME: &str = "Computer";

/// No `Debug`: a log line must never be able to print the secret.
#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct LinkedComputer {
    pub id: String,
    pub name: String,
    pub platform: String,
    /// Where its remote control answers, once it told us.
    #[serde(default)]
    pub url: Option<String>,
    pub secret: String,
    /// ISO 8601 in UTC, without fractions of a second.
    pub linked_at: String,
    pub machine_id: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Document {
    machine_id: String,
    #[serde(default)]
    computers: Vec<LinkedComputer>,
}

impl Document {
    fn new() -> Self {
        Self {
            machine_id: nanoid::nanoid!(MACHINE_ID_LENGTH),
            computers: Vec::new(),
        }
    }
}

struct Opened {
    path: PathBuf,
    document: Document,
}

/// Keeps the file of the active profile in memory. Every change is written before it counts.
#[derive(Default)]
pub(crate) struct ComputerStore {
    opened: Mutex<Option<Opened>>,
}

impl ComputerStore {
    fn lock(&self) -> MutexGuard<'_, Option<Opened>> {
        self.opened
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Reads `path`, unless it is the one already open. A file that cannot be understood is set
    /// aside; one that cannot be read is left alone, and the store stays closed. Says whether it had
    /// to be opened.
    pub(super) fn open(&self, path: &Path) -> Result<bool, String> {
        let mut opened = self.lock();
        if opened.as_ref().is_some_and(|opened| opened.path == path) {
            return Ok(false);
        }
        *opened = None;
        let document = match fs::read(path) {
            Ok(data) => serde_json::from_slice(&data).unwrap_or_else(|_| {
                let _ = fs::rename(path, path.with_extension("json.unreadable"));
                Document::new()
            }),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Document::new(),
            Err(error) => return Err(format!("the linked computers could not be read: {error}")),
        };
        *opened = Some(Opened {
            path: path.to_path_buf(),
            document,
        });
        Ok(true)
    }

    pub(crate) fn computers(&self) -> Vec<LinkedComputer> {
        self.lock()
            .as_ref()
            .map(|opened| opened.document.computers.clone())
            .unwrap_or_default()
    }

    /// Empty until a file is open, which matches no computer.
    pub(super) fn machine_id(&self) -> String {
        self.lock()
            .as_ref()
            .map(|opened| opened.document.machine_id.clone())
            .unwrap_or_default()
    }

    pub(super) fn by_id(&self, id: &str) -> Option<LinkedComputer> {
        self.computers()
            .into_iter()
            .find(|computer| computer.id == id)
    }

    /// By id, then by name whatever its case.
    pub(super) fn find(&self, reference: &str) -> Option<LinkedComputer> {
        self.by_id(reference).or_else(|| {
            let wanted = reference.trim().to_lowercase();
            self.computers()
                .into_iter()
                .find(|computer| computer.name.to_lowercase() == wanted)
        })
    }

    pub(super) fn has_room_for(&self, machine_id: Option<&str>) -> bool {
        let computers = self.computers();
        computers.len() < MAX_COMPUTERS
            || computers
                .iter()
                .any(|computer| Some(computer.machine_id.as_str()) == machine_id)
    }

    /// Replaces an earlier link to the same computer.
    pub(super) fn add(&self, computer: LinkedComputer) -> Result<(), LinkError> {
        if !self.has_room_for(Some(&computer.machine_id)) {
            return Err(LinkError::new(
                LinkErrorKind::LimitReached,
                format!("at most {MAX_COMPUTERS} computers can be linked"),
            ));
        }
        self.change(|document| {
            document
                .computers
                .retain(|known| known.machine_id != computer.machine_id);
            document.computers.push(computer);
        })
    }

    pub(super) fn remove(&self, id: &str) -> Result<(), LinkError> {
        self.change(|document| document.computers.retain(|computer| computer.id != id))
    }

    pub(super) fn move_to(&self, id: &str, url: &str) -> Result<(), LinkError> {
        if self
            .by_id(id)
            .is_none_or(|computer| computer.url.as_deref() == Some(url))
        {
            return Ok(());
        }
        self.change(|document| {
            for computer in &mut document.computers {
                if computer.id == id {
                    computer.url = Some(url.to_string());
                }
            }
        })
    }

    fn change(&self, change: impl FnOnce(&mut Document)) -> Result<(), LinkError> {
        let failed = |_| {
            LinkError::new(
                LinkErrorKind::Refused,
                "the linked computers could not be saved",
            )
        };
        let mut opened = self.lock();
        let Some(opened) = opened.as_mut() else {
            return Err(failed(std::io::ErrorKind::NotFound.into()));
        };
        let mut next = opened.document.clone();
        change(&mut next);
        write_private(&opened.path, &next).map_err(failed)?;
        opened.document = next;
        Ok(())
    }
}

/// Written whole beside the file and then renamed over it, readable by this user only.
fn write_private(path: &Path, document: &Document) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    let staged = path.with_extension("json.new");
    match fs::remove_file(&staged) {
        Err(error) if error.kind() != std::io::ErrorKind::NotFound => return Err(error),
        _ => {}
    }
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options.open(&staged)?;
    file.write_all(&serde_json::to_vec_pretty(document)?)?;
    file.sync_all()?;
    drop(file);
    fs::rename(&staged, path)
}

/// A name another computer gave, or this one's own: printable, short and never empty.
pub(super) fn clean_name(name: &str) -> String {
    let clean: String = name.chars().filter(|c| !c.is_control()).collect();
    let short: String = clean.trim().chars().take(NAME_CHARACTERS).collect();
    if short.is_empty() {
        FALLBACK_NAME.to_string()
    } else {
        short
    }
}

/// How this computer is shown on the others. Without a name of its own, some networks give it its
/// address as one, and `localhost` is what every system without a name is called.
pub(super) fn own_name(host: Option<String>, system: Option<String>) -> String {
    let has_name = |name: &String| {
        name.parse::<std::net::IpAddr>().is_err() && !name.to_lowercase().starts_with("localhost")
    };
    clean_name(&host.filter(has_name).or(system).unwrap_or_default())
}

/// The system another computer says it runs.
pub(super) fn clean_platform(platform: &str) -> String {
    platform
        .chars()
        .filter(char::is_ascii_alphanumeric)
        .take(PLATFORM_CHARACTERS)
        .collect()
}

pub(super) fn now_iso() -> String {
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_secs() as i64)
        .unwrap_or_default();
    chrono::DateTime::from_timestamp(seconds, 0)
        .unwrap_or_default()
        .format("%Y-%m-%dT%H:%M:%SZ")
        .to_string()
}
