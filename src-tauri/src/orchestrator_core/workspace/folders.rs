//! Reading and creating folders on this computer's disk, within the limits of the contract: files
//! only inside an open project, folders only near where the person already works.

use std::fs;
use std::io::Read;
use std::path::{Component, Path, PathBuf};

use serde_json::{json, Map, Value};

const ENTRY_LIMIT: usize = 300;
const FILE_BYTES: u64 = 2 * 1024 * 1024;
const TEXT_BYTES: usize = 200 * 1024;
/// What is shown of a line that does not fit on its own.
const LONG_LINE_BYTES: usize = TEXT_BYTES / 4;
const DEFAULT_LINES: i64 = 400;
const MAXIMUM_LINES: i64 = 2_000;

const PRIVATE_FOLDERS: [&str; 3] = [".ssh", ".aws", ".gnupg"];
const PRIVATE_NAMES: [&str; 4] = [".npmrc", ".netrc", ".git-credentials", ".credentials.json"];
/// Alethe's own data, which holds the keys of the linked computers.
const PRIVATE_FOLDER_PREFIX: &str = "com.kc1t.alethe";
const PRIVATE_PREFIXES: [&str; 4] = [".env", "id_rsa", "id_ed25519", "id_ecdsa"];
const PRIVATE_SUFFIXES: [&str; 4] = [".pem", ".key", ".p12", ".pfx"];

/// Folder names differ only by case on Windows and macOS, never on Linux.
const CASE_SENSITIVE: bool = cfg!(target_os = "linux");

const WSL_SHARES: [&str; 2] = [r"\\wsl.localhost\", r"\\wsl$\"];

pub fn expand_home(path: &str, home: Option<&Path>) -> String {
    let rest = match path.strip_prefix('~') {
        Some(rest) if rest.is_empty() || rest.starts_with(std::path::is_separator) => rest,
        _ => return path.to_string(),
    };
    match home {
        Some(home) => format!("{}{rest}", home.to_string_lossy()),
        None => path.to_string(),
    }
}

/// Without `.` and `..`, and with this system's separators. Purely textual: it follows no link.
pub(super) fn normalized(path: &str) -> String {
    shown(&without_dots(Path::new(path)))
}

pub(super) fn same_path(one: &str, other: &str) -> bool {
    comparable(&normalized(one)) == comparable(&normalized(other))
}

fn comparable(path: &str) -> String {
    if CASE_SENSITIVE {
        path.to_string()
    } else {
        without_case(path)
    }
}

/// Below the name of its distro, a WSL share holds Linux folders, where case tells two apart.
pub(super) fn without_case(path: &str) -> String {
    let lower = path.to_ascii_lowercase();
    let share = WSL_SHARES.iter().find(|share| lower.starts_with(**share));
    let Some(share) = share else {
        return path.to_lowercase();
    };
    let linux = lower[share.len()..]
        .find('\\')
        .map_or(lower.len(), |length| share.len() + length);
    format!("{}{}", &lower[..linux], &path[linux..])
}

fn without_dots(path: &Path) -> PathBuf {
    let mut clean = PathBuf::new();
    for component in path.components() {
        match component {
            Component::CurDir => {}
            Component::ParentDir => {
                clean.pop();
            }
            other => clean.push(other),
        }
    }
    clean
}

/// `canonicalize` answers with the `\\?\` form on Windows, which nothing else here uses.
fn shown(path: &Path) -> String {
    let text = path.to_string_lossy();
    if let Some(share) = text.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{share}");
    }
    text.strip_prefix(r"\\?\").unwrap_or(&text).to_string()
}

/// Where the path really leads, links followed. One that does not exist is only cleaned up.
fn resolved(path: &Path) -> PathBuf {
    match fs::canonicalize(path) {
        Ok(real) => PathBuf::from(shown(&real)),
        Err(_) => without_dots(path),
    }
}

/// The computer a network path names, or the device behind a `\\.\` or `\\?\` one.
#[cfg(windows)]
fn network_server(path: &Path) -> Option<String> {
    use std::path::Prefix;

    let Some(Component::Prefix(prefix)) = path.components().next() else {
        return None;
    };
    match prefix.kind() {
        Prefix::UNC(server, _)
        | Prefix::VerbatimUNC(server, _)
        | Prefix::DeviceNS(server)
        | Prefix::Verbatim(server) => Some(server.to_string_lossy().to_lowercase()),
        Prefix::Disk(_) | Prefix::VerbatimDisk(_) => None,
    }
}

#[cfg(not(windows))]
fn network_server(_path: &Path) -> Option<String> {
    None
}

fn contains(folder: &Path, path: &Path) -> bool {
    let folder = PathBuf::from(comparable(&folder.to_string_lossy()));
    PathBuf::from(comparable(&path.to_string_lossy())).starts_with(folder)
}

/// Names that usually hold credentials, and the folders that do.
fn is_private(path: &Path) -> bool {
    let names: Vec<String> = path
        .components()
        .filter_map(|component| match component {
            Component::Normal(name) => Some(name.to_string_lossy().to_lowercase()),
            _ => None,
        })
        .collect();
    let Some(name) = names.last() else {
        return false;
    };
    names
        .iter()
        .any(|name| {
            PRIVATE_FOLDERS.contains(&name.as_str()) || name.starts_with(PRIVATE_FOLDER_PREFIX)
        })
        || names.ends_with(&[".codex".to_string(), "auth.json".to_string()])
        || PRIVATE_NAMES.contains(&name.as_str())
        || PRIVATE_PREFIXES
            .iter()
            .any(|prefix| name.starts_with(prefix))
        || PRIVATE_SUFFIXES
            .iter()
            .any(|suffix| name.ends_with(suffix))
        // `secret.pem::$DATA` opens the same file on NTFS under a name no rule above knows.
        || (cfg!(windows) && name.contains(':'))
}

#[cfg(windows)]
fn is_hidden(name: &str, entry: &fs::DirEntry) -> bool {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_HIDDEN: u32 = 0x2;
    name.starts_with('.')
        || entry
            .metadata()
            .is_ok_and(|metadata| metadata.file_attributes() & FILE_ATTRIBUTE_HIDDEN != 0)
}

#[cfg(not(windows))]
fn is_hidden(name: &str, _entry: &fs::DirEntry) -> bool {
    name.starts_with('.')
}

struct Entry {
    name: String,
    is_folder: bool,
    bytes: Option<u64>,
}

impl Entry {
    fn to_json(&self) -> Value {
        let mut object = Map::new();
        object.insert("name".into(), json!(self.name));
        let kind = if self.is_folder { "folder" } else { "file" };
        object.insert("kind".into(), json!(kind));
        if let Some(bytes) = self.bytes.filter(|_| !self.is_folder) {
            object.insert("bytes".into(), json!(bytes));
        }
        Value::Object(object)
    }
}

pub(super) struct Folders {
    home: PathBuf,
    projects: Vec<PathBuf>,
}

impl Folders {
    pub(super) fn new<'a>(home: &Path, projects: impl Iterator<Item = &'a str>) -> Self {
        Self {
            home: resolved(home),
            projects: projects
                .map(|folder| resolved(Path::new(&expand_home(folder, Some(home)))))
                .collect(),
        }
    }

    pub(super) fn absolute(&self, path: &str) -> Result<PathBuf, String> {
        let path = expand_home(path, Some(&self.home));
        if !Path::new(&path).is_absolute() {
            return Err(format!("pass an absolute path, not {path}"));
        }
        if !self.may_reach(Path::new(&path)) {
            return Err(
                "a network folder is only opened on a computer that already holds a project"
                    .to_string(),
            );
        }
        Ok(without_dots(Path::new(&path)))
    }

    /// Windows signs in to whatever computer a network path names, just by looking at it.
    fn may_reach(&self, path: &Path) -> bool {
        let Some(server) = network_server(path) else {
            return true;
        };
        let is_wsl = WSL_SHARES
            .iter()
            .any(|share| share.trim_matches('\\') == server);
        is_wsl
            || self
                .projects
                .iter()
                .chain([&self.home])
                .any(|folder| network_server(folder).as_deref() == Some(server.as_str()))
    }

    /// Whether a planner may add it as a project. One that is the home folder, or holds it, would let
    /// any file of the person's be read.
    pub(super) fn may_be_project(&self, folder: &Path) -> bool {
        let folder = resolved(folder);
        self.projects.contains(&folder)
            || !(contains(&folder, &self.home) || folder.parent().is_none())
    }

    /// The folder's own path, when there is one there.
    pub(super) fn existing(&self, path: &str) -> Result<PathBuf, String> {
        let path = self.absolute(path)?;
        if path.is_dir() {
            Ok(path)
        } else {
            Err(format!("there is no folder at {}", shown(&path)))
        }
    }

    pub(super) fn list(&self, folder: Option<&str>) -> Result<Value, String> {
        let path = match folder {
            Some(folder) => resolved(&self.existing(folder)?),
            None => self.home.clone(),
        };
        let found = fs::read_dir(&path).map_err(|_| "that folder cannot be read".to_string())?;
        let mut entries: Vec<Entry> = found
            .flatten()
            .filter_map(|entry| {
                let name = entry.file_name().to_string_lossy().into_owned();
                if is_hidden(&name, &entry) {
                    return None;
                }
                // Follows a link, so a link to a folder is listed as one.
                let metadata = fs::metadata(entry.path()).ok();
                Some(Entry {
                    is_folder: metadata.as_ref().is_some_and(fs::Metadata::is_dir),
                    bytes: metadata.map(|metadata| metadata.len()),
                    name,
                })
            })
            .collect();
        entries.sort_by_cached_key(|entry| (!entry.is_folder, entry.name.to_lowercase()));
        let listed: Vec<Value> = entries
            .iter()
            .take(ENTRY_LIMIT)
            .map(Entry::to_json)
            .collect();
        let mut reply = Map::new();
        reply.insert("folder".into(), json!(shown(&path)));
        reply.insert("entries".into(), json!(listed));
        if entries.len() > ENTRY_LIMIT {
            reply.insert("truncated".into(), json!(true));
        }
        Ok(Value::Object(reply))
    }

    /// The folder's path as it was asked for, and whether it had to be made.
    pub(super) fn create(&self, folder: &str) -> Result<(String, bool), String> {
        let path = self.absolute(folder)?;
        if path.is_dir() {
            return Ok((shown(&path), false));
        }
        if fs::symlink_metadata(&path).is_ok() {
            return Err(format!("there is a file at {}", shown(&path)));
        }
        let (parent, added) = split_at_existing(&path);
        if !self.may_create_in(&parent) {
            return Err(
                "folders can only be created in the home folder, in a project or beside one"
                    .to_string(),
            );
        }
        if added.iter().any(|name| name.starts_with('.')) {
            return Err("a folder name cannot start with a dot".to_string());
        }
        let target = added.iter().fold(parent, |path, name| path.join(name));
        fs::create_dir_all(&target)
            .map_err(|error| format!("that folder could not be created: {error}"))?;
        Ok((shown(&path), true))
    }

    fn may_create_in(&self, parent: &Path) -> bool {
        if contains(&self.home, parent) {
            return true;
        }
        self.projects.iter().any(|project| {
            let Some(beside) = project.parent() else {
                return false;
            };
            if beside.parent().is_some() {
                return contains(beside, parent);
            }
            // A project right below a drive (`D:\shop`) has the whole drive as its parent: only a
            // folder next to it, not anywhere on that drive. On Unix that parent is `/`.
            contains(project, parent)
                || (cfg!(windows) && contains(beside, parent) && contains(parent, beside))
        })
    }

    pub(super) fn read(
        &self,
        file: &str,
        line: Option<i64>,
        lines: Option<i64>,
    ) -> Result<Value, String> {
        let path = resolved(&self.absolute(file)?);
        if !self.projects.iter().any(|folder| contains(folder, &path)) {
            return Err("only files inside a project open in Alethe can be read".to_string());
        }
        if is_private(&path) {
            return Err("that file may hold credentials, so it is not read".to_string());
        }
        if !path.is_file() {
            return Err(format!("there is no file at {}", shown(&path)));
        }
        let text = read_text(&path)?;
        let all: Vec<&str> = text.split('\n').collect();
        let total = all.len() as i64;
        let first = line.unwrap_or(1).clamp(1, total);
        let count = lines.unwrap_or(DEFAULT_LINES).clamp(1, MAXIMUM_LINES);
        let start = (first - 1) as usize;
        let asked = &all[start..all.len().min(start + count as usize)];
        let mut bytes = 0;
        let fitting = asked
            .iter()
            .take_while(|line| {
                bytes += line.len() + 1;
                bytes <= TEXT_BYTES
            })
            .count();
        let (shown_text, shown_lines) = if fitting == 0 {
            (cut_at(asked[0], LONG_LINE_BYTES).to_string(), 1)
        } else {
            (asked[..fitting].join("\n"), fitting as i64)
        };
        let next = first + shown_lines;
        let mut reply = Map::new();
        reply.insert("file".into(), json!(shown(&path)));
        reply.insert("text".into(), json!(shown_text));
        reply.insert("line".into(), json!(first));
        reply.insert("totalLines".into(), json!(total));
        if next <= total {
            reply.insert("nextLine".into(), json!(next));
        }
        Ok(Value::Object(reply))
    }
}

fn read_text(path: &Path) -> Result<String, String> {
    let mut data = Vec::new();
    fs::File::open(path)
        .and_then(|file| file.take(FILE_BYTES + 1).read_to_end(&mut data))
        .map_err(|error| format!("that file cannot be read: {error}"))?;
    if data.len() as u64 > FILE_BYTES {
        return Err("that file is over 2 MB".to_string());
    }
    String::from_utf8(data).map_err(|_| "that file is not text".to_string())
}

fn cut_at(text: &str, bytes: usize) -> &str {
    let mut end = bytes.min(text.len());
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    &text[..end]
}

/// The closest folder that exists, links followed, and the names below it that do not.
fn split_at_existing(path: &Path) -> (PathBuf, Vec<String>) {
    let mut existing = path.to_path_buf();
    let mut added = Vec::new();
    while !existing.is_dir() {
        let Some(name) = existing.file_name() else {
            break;
        };
        added.insert(0, name.to_string_lossy().into_owned());
        if !existing.pop() {
            break;
        }
    }
    (resolved(&existing), added)
}
