//! Claude Code keeps the trust of a folder in `~/.claude.json`, as
//! `projects["<folder>"].hasTrustDialogAccepted`
//! (<https://code.claude.com/docs/en/permissions>). Every running Claude writes that file, so this
//! holds the same lock they do and changes that one value, leaving every other byte as it was.

use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use serde::de::{MapAccess, Visitor};
use serde::{Deserialize, Deserializer};
use serde_json::value::RawValue;

const PROJECTS: &str = "projects";
const ACCEPTED: &str = "hasTrustDialogAccepted";
const LOCK_ATTEMPTS: u32 = 15;
const LOCK_PAUSE: Duration = Duration::from_millis(20);

/// Claude writes the folders of its `projects` with forward slashes on Windows too.
pub(super) fn key(folder: &str) -> String {
    if cfg!(windows) {
        folder.replace('\\', "/")
    } else {
        folder.to_string()
    }
}

/// Marks the folder as trusted. A missing, unreadable or busy file is left alone and answers
/// false: Claude then asks, as it does without this.
pub(super) fn accept(config: &Path, folder: &str) -> bool {
    let Ok(text) = fs::read_to_string(config) else {
        return false;
    };
    if is_accepted(&text, folder) {
        return true;
    }
    let Some(_lock) = Lock::take(config) else {
        return false;
    };
    let Ok(text) = fs::read_to_string(config) else {
        return false;
    };
    if is_accepted(&text, folder) {
        return true;
    }
    accepting(&text, folder)
        .filter(|edited| is_accepted(edited, folder))
        .is_some_and(|edited| replace(config, &edited).is_ok())
}

/// The folder Claude makes while it writes its settings, removed when this is dropped. One made by
/// somebody else is never removed.
struct Lock(PathBuf);

impl Lock {
    fn take(config: &Path) -> Option<Self> {
        let mut path = config.as_os_str().to_os_string();
        path.push(".lock");
        let path = PathBuf::from(path);
        for _ in 0..LOCK_ATTEMPTS {
            match fs::create_dir(&path) {
                Ok(()) => return Some(Self(path)),
                // Windows refuses a name whose folder is still being deleted.
                Err(error)
                    if matches!(
                        error.kind(),
                        ErrorKind::AlreadyExists | ErrorKind::PermissionDenied
                    ) =>
                {
                    thread::sleep(LOCK_PAUSE)
                }
                Err(_) => return None,
            }
        }
        None
    }
}

impl Drop for Lock {
    fn drop(&mut self) {
        let _ = fs::remove_dir(&self.0);
    }
}

/// Written whole beside the file and then renamed over it, never readable by more people than the
/// file was. A link to the settings stays a link.
fn replace(config: &Path, text: &str) -> std::io::Result<()> {
    let target = config.canonicalize()?;
    let mut staged = target.as_os_str().to_os_string();
    staged.push(format!(".{}.tmp", nanoid::nanoid!()));
    let staged = PathBuf::from(staged);
    let replaced = write_like(&target, &staged, text).and_then(|()| fs::rename(&staged, &target));
    if replaced.is_err() {
        let _ = fs::remove_file(&staged);
    }
    replaced
}

fn write_like(model: &Path, path: &Path, text: &str) -> std::io::Result<()> {
    let permissions = fs::metadata(model)?.permissions();
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::{OpenOptionsExt, PermissionsExt};
        options.mode(permissions.mode());
    }
    let mut file = options.open(path)?;
    file.write_all(text.as_bytes())?;
    file.set_permissions(permissions)?;
    file.sync_all()
}

/// The members of a JSON object in their order, each value as the text it is written with.
struct Members<'a>(Vec<(String, &'a RawValue)>);

impl<'de: 'a, 'a> Deserialize<'de> for Members<'a> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        struct InOrder;
        impl<'de> Visitor<'de> for InOrder {
            type Value = Vec<(String, &'de RawValue)>;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("an object")
            }

            fn visit_map<A: MapAccess<'de>>(self, mut map: A) -> Result<Self::Value, A::Error> {
                let mut members = Vec::new();
                while let Some(member) = map.next_entry()? {
                    members.push(member);
                }
                Ok(members)
            }
        }
        deserializer.deserialize_map(InOrder).map(Members)
    }
}

impl<'a> Members<'a> {
    fn of(object: &'a str) -> Option<Self> {
        serde_json::from_str(object).ok()
    }

    /// The last one counts when a name is repeated, as in JavaScript.
    fn get(&self, name: &str) -> Option<&'a str> {
        let mut named = self.0.iter().rev().filter(|(member, _)| member == name);
        named.next().map(|(_, value)| value.get())
    }
}

fn is_accepted(text: &str, folder: &str) -> bool {
    let value = [PROJECTS, folder, ACCEPTED]
        .iter()
        .try_fold(text, |object, name| Members::of(object)?.get(name));
    value == Some("true")
}

fn accepting(text: &str, folder: &str) -> Option<String> {
    set_true(text, &[PROJECTS, folder, ACCEPTED])
}

/// `object` with the value at `path` set to true and the rest of its text untouched. None when it,
/// or something on the way, is not an object.
fn set_true(object: &str, path: &[&str]) -> Option<String> {
    let (name, rest) = path.split_first()?;
    let members = Members::of(object)?;
    if let Some(value) = members.get(name) {
        let changed = if rest.is_empty() {
            "true".to_string()
        } else {
            set_true(value, rest)?
        };
        let start = offset(object, value);
        let end = start + value.len();
        return Some(format!("{}{changed}{}", &object[..start], &object[end..]));
    }
    let mut added = "true".to_string();
    for name in path.iter().rev() {
        let name = serde_json::to_string(name).ok()?;
        added = format!("{{{name}:{added}}}");
    }
    let member = added.strip_prefix('{')?.strip_suffix('}')?;
    let (at, comma) = match members.0.last() {
        Some((_, last)) => (offset(object, last.get()) + last.get().len(), ","),
        None => (object.rfind('}')?, ""),
    };
    Some(format!("{}{comma}{member}{}", &object[..at], &object[at..]))
}

/// Where `part`, a slice of `text`, starts in it.
fn offset(text: &str, part: &str) -> usize {
    part.as_ptr() as usize - text.as_ptr() as usize
}
