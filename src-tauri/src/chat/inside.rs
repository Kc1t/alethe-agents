//! Whether the files an agent wants to edit really are in the folder of its chat. A name alone does
//! not say: a link in the project can lead out of it.

use std::io::ErrorKind;
use std::path::{Component, Path, PathBuf};

/// Configuration that runs code or loosens what the agent may do, so an edit there always asks.
const GUARDED_DIRS: [&str; 2] = [".git", ".opencode"];
const GUARDED_FILES: [&str; 2] = ["opencode.json", "opencode.jsonc"];

/// The name as Windows reads it: any case, no trailing dots or spaces, no alternate stream.
fn plain_name(name: &str) -> String {
    let name = name.split(':').next().unwrap_or_default();
    name.trim_end_matches(['.', ' ']).to_lowercase()
}

fn is_guarded(relative: &Path) -> bool {
    relative.components().any(|part| {
        let name = plain_name(&part.as_os_str().to_string_lossy());
        GUARDED_DIRS.contains(&name.as_str()) || GUARDED_FILES.contains(&name.as_str())
    })
}

/// The path with its links followed. What does not exist yet has none, and is kept by name.
/// `None` for a link that leads nowhere and for anything that cannot be read.
fn real_path(path: &Path) -> Option<PathBuf> {
    let mut existing = path;
    let mut missing = Vec::new();
    while let Err(error) = existing.symlink_metadata() {
        if error.kind() != ErrorKind::NotFound {
            return None;
        }
        missing.push(existing.file_name()?);
        existing = existing.parent()?;
    }
    let mut real = existing.canonicalize().ok()?;
    real.extend(missing.iter().rev());
    Some(real)
}

fn is_inside(folder: &Path, config: Option<&Path>, path: &Path) -> bool {
    if !path.is_absolute() || path.components().any(|part| part == Component::ParentDir) {
        return false;
    }
    let Some(real) = real_path(path) else {
        return false;
    };
    let is_config = config.is_some_and(|config| real.starts_with(config));
    !is_config
        && real
            .strip_prefix(folder)
            .is_ok_and(|relative| !is_guarded(relative))
}

fn edits_inside(folder: &Path, config: Option<PathBuf>, paths: &[String]) -> bool {
    let Ok(folder) = folder.canonicalize() else {
        return false;
    };
    // A chat may run in the home folder, where the plugin that makes OpenCode ask is a file inside
    let config = config.and_then(|config| config.canonicalize().ok());
    !paths.is_empty()
        && paths
            .iter()
            .all(|path| is_inside(&folder, config.as_deref(), Path::new(path)))
}

/// Answers no to everything it cannot tell, and the chat then asks the person.
#[tauri::command]
pub async fn chat_edits_inside(cwd: String, paths: Vec<String>) -> Result<bool, String> {
    let config = crate::agents::opencode_bridge::config_dir();
    tokio::task::spawn_blocking(move || edits_inside(Path::new(&cwd), config, &paths))
        .await
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    struct Folders {
        root: PathBuf,
        project: PathBuf,
    }

    impl Folders {
        fn new(name: &str) -> Self {
            let root = std::env::temp_dir()
                .join(format!("alethe-chat-inside-{name}-{}", std::process::id()));
            let _ = fs::remove_dir_all(&root);
            let project = root.join("project");
            fs::create_dir_all(project.join("src")).unwrap();
            fs::create_dir_all(root.join("outside")).unwrap();
            fs::write(project.join("src/a.ts"), "").unwrap();
            fs::write(root.join("outside/b.ts"), "").unwrap();
            Self { root, project }
        }

        fn allows(&self, paths: &[PathBuf]) -> bool {
            let paths: Vec<String> = paths
                .iter()
                .map(|path| path.to_string_lossy().into_owned())
                .collect();
            edits_inside(&self.project, Some(self.project.join("config")), &paths)
        }

        fn allows_in_project(&self, path: &str) -> bool {
            self.allows(&[self.project.join(path)])
        }
    }

    impl Drop for Folders {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.root);
        }
    }

    /// A junction on Windows, which needs no special right to be created.
    fn link_dir(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        assert!(crate::process::child_env::command("cmd")
            .args(["/C", "mklink", "/J"])
            .arg(link)
            .arg(target)
            .status()
            .unwrap()
            .success());
    }

    #[test]
    fn files_of_the_project_are_inside_also_before_they_exist() {
        let folders = Folders::new("plain");
        assert!(folders.allows_in_project("src/a.ts"));
        assert!(folders.allows_in_project("new/folder/c.ts"));
        assert!(!folders.allows(&[]));
        assert!(!folders.allows(&[PathBuf::from("src/a.ts")]));
        let outside = folders.root.join("outside/b.ts");
        assert!(!folders.allows(&[folders.project.join("src/a.ts"), outside]));
        assert!(!folders.allows_in_project("../outside/b.ts"));
    }

    #[test]
    fn a_link_counts_as_the_place_it_leads_to() {
        let folders = Folders::new("links");
        link_dir(&folders.root.join("outside"), &folders.project.join("out"));
        link_dir(&folders.project.join("src"), &folders.project.join("in"));
        assert!(!folders.allows_in_project("out/b.ts"));
        assert!(!folders.allows_in_project("out/new/c.ts"));
        assert!(folders.allows_in_project("in/a.ts"));

        // The project itself may be opened through a link
        let alias = folders.root.join("alias");
        link_dir(&folders.project, &alias);
        let path = alias.join("src/a.ts").to_string_lossy().into_owned();
        assert!(edits_inside(&alias, None, &[path]));
    }

    #[test]
    fn a_link_that_leads_nowhere_is_not_inside() {
        let folders = Folders::new("dangling");
        let target = folders.root.join("gone");
        fs::create_dir(&target).unwrap();
        link_dir(&target, &folders.project.join("dangling"));
        fs::remove_dir(&target).unwrap();
        assert!(!folders.allows_in_project("dangling"));
        assert!(!folders.allows_in_project("dangling/c.ts"));
    }

    #[test]
    fn configuration_that_runs_code_is_never_inside() {
        let folders = Folders::new("config");
        for path in [
            ".git/hooks/pre-commit",
            ".opencode/plugins/a.js",
            ".OpenCode/plugin/a.js",
            ".opencode./plugin/a.js",
            "packages/a/opencode.json",
            "opencode.jsonc",
            "opencode.json::$DATA",
        ] {
            assert!(!folders.allows_in_project(path), "{path}");
        }
        assert!(folders.allows_in_project(".github/workflows/ci.yml"));

        fs::create_dir(folders.project.join(".opencode")).unwrap();
        link_dir(
            &folders.project.join(".opencode"),
            &folders.project.join("tools"),
        );
        assert!(!folders.allows_in_project("tools/plugins/a.js"));

        fs::create_dir(folders.project.join("config")).unwrap();
        assert!(!folders.allows_in_project("config/plugin/alethe-bridge.js"));
    }
}
