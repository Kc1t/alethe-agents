use std::fs::OpenOptions;
use std::io::{Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

// Claude's /resume hides "sdk-cli" sessions; the padded value keeps every byte offset in place
const SDK_ENTRYPOINT: &[u8] = br#""entrypoint":"sdk-cli""#;
const CLI_ENTRYPOINT: &[u8] = br#""entrypoint":"cli"    "#;

fn valid_session_id(session_id: &str) -> bool {
    !session_id.is_empty()
        && session_id
            .chars()
            .all(|c| c.is_ascii_hexdigit() || c == '-')
}

pub(super) fn list_in_resume(path: &Path, from: u64) -> std::io::Result<u64> {
    let mut file = OpenOptions::new().read(true).write(true).open(path)?;
    let start = from.saturating_sub(SDK_ENTRYPOINT.len() as u64);
    file.seek(SeekFrom::Start(start))?;
    let mut bytes = Vec::new();
    file.read_to_end(&mut bytes)?;
    let end = start + bytes.len() as u64;
    let offsets: Vec<usize> = bytes
        .windows(SDK_ENTRYPOINT.len())
        .enumerate()
        .filter(|(_, window)| *window == SDK_ENTRYPOINT)
        .map(|(offset, _)| offset)
        .collect();
    for offset in offsets {
        file.seek(SeekFrom::Start(start + offset as u64))?;
        file.write_all(CLI_ENTRYPOINT)?;
    }
    Ok(end)
}

pub(super) fn session_file(cwd: &str, session_id: &str) -> Option<PathBuf> {
    if !valid_session_id(session_id) {
        return None;
    }
    crate::sessions::claude::project_dirs_for_cwd(cwd)
        .ok()?
        .into_iter()
        .map(|dir| dir.join(format!("{session_id}.jsonl")))
        .find(|path| path.is_file())
}

#[derive(Default)]
pub(super) struct ResumeListing {
    session_id: Option<String>,
    path: Option<PathBuf>,
    scanned: u64,
}

impl ResumeListing {
    pub(super) fn observe(&mut self, cwd: &str, payload: &serde_json::Value) {
        if let Some(id) = payload
            .get("session_id")
            .and_then(serde_json::Value::as_str)
        {
            if self.session_id.as_deref() != Some(id) {
                self.session_id = Some(id.to_string());
                self.path = None;
                self.scanned = 0;
            }
        }
        if payload.get("type").and_then(serde_json::Value::as_str) == Some("result") {
            self.flush(cwd);
        }
    }

    pub(super) fn flush(&mut self, cwd: &str) {
        let Some(session_id) = self.session_id.as_deref() else {
            return;
        };
        if self.path.is_none() {
            self.path = session_file(cwd, session_id);
        }
        if let Some(path) = self.path.as_deref() {
            if let Ok(end) = list_in_resume(path, self.scanned) {
                self.scanned = end;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn headless_entrypoints_become_cli_without_moving_bytes() {
        let dir = std::env::temp_dir().join(format!("alethe-resume-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("session.jsonl");
        let first = "{\"type\":\"user\",\"entrypoint\":\"sdk-cli\",\"text\":\"a \\\"entrypoint\\\":\\\"sdk-cli\\\" b\"}\n";
        std::fs::write(&path, first).unwrap();
        let end = list_in_resume(&path, 0).unwrap();
        let after = std::fs::read_to_string(&path).unwrap();
        assert_eq!(after.len(), first.len());
        assert!(after.contains("\"entrypoint\":\"cli\"    ,"));
        assert!(after.contains("\\\"entrypoint\\\":\\\"sdk-cli\\\""));
        let line: serde_json::Value = serde_json::from_str(after.trim()).unwrap();
        assert_eq!(line["entrypoint"], "cli");

        let second = "{\"type\":\"assistant\",\"entrypoint\":\"sdk-cli\"}\n";
        let mut file = OpenOptions::new().append(true).open(&path).unwrap();
        file.write_all(second.as_bytes()).unwrap();
        list_in_resume(&path, end).unwrap();
        let all = std::fs::read_to_string(&path).unwrap();
        assert!(!all.contains("\"entrypoint\":\"sdk-cli\"}"));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn rejects_session_ids_that_could_leave_the_projects_folder() {
        assert!(session_file("C:/work", "../../evil").is_none());
    }
}
