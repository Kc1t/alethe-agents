use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};
/// Resolves `~/<segments>` from `USERPROFILE` (Windows) or `HOME` (Unix).
pub(crate) fn provider_home_dir(segments: &[&str]) -> Option<PathBuf> {
    let home = host_home_dir()?;
    Some(segments.iter().fold(home, |acc, seg| acc.join(seg)))
}

fn host_home_dir() -> Option<PathBuf> {
    env::var_os("USERPROFILE")
        .or_else(|| env::var_os("HOME"))
        .map(PathBuf::from)
}

pub(crate) struct ProviderScope {
    pub root: PathBuf,
    pub match_cwd: String,
    /// The same folder with its links followed, when that differs: agents save where they really run.
    real_cwd: Option<String>,
    guest: bool,
}

impl ProviderScope {
    pub fn normalize(&self, cwd: &str) -> String {
        normalize_cwd_for(cwd, self.guest)
    }

    /// The folder as it was opened, and as it really is when it was opened through a link.
    pub fn cwds(&self) -> impl Iterator<Item = &str> {
        std::iter::once(self.match_cwd.as_str()).chain(self.real_cwd.as_deref())
    }

    /// What a session's normalized folder has to equal to belong here.
    pub fn match_keys(&self) -> Vec<String> {
        self.cwds().map(|cwd| self.normalize(cwd)).collect()
    }

    pub fn is_guest(&self) -> bool {
        self.guest
    }

    pub fn separator(&self) -> char {
        if !self.guest && cfg!(windows) {
            '\\'
        } else {
            '/'
        }
    }
}

pub(crate) fn provider_scope(cwd: &str, segments: &[&str]) -> Option<ProviderScope> {
    let wsl = crate::system::wsl::wsl_target(cwd);
    let distro_home = wsl
        .as_ref()
        .and_then(|path| crate::system::wsl::distro_home_unc(&path.distro))
        .map(PathBuf::from);
    provider_scope_from(
        cwd,
        host_home_dir().as_deref(),
        distro_home.as_deref(),
        wsl.as_ref().map(|path| path.linux_path.as_str()),
        segments,
    )
}

pub(crate) fn provider_scope_from(
    cwd: &str,
    windows_home: Option<&Path>,
    distro_home: Option<&Path>,
    guest_cwd: Option<&str>,
    segments: &[&str],
) -> Option<ProviderScope> {
    let cwd = cwd.trim();
    if cwd.is_empty() {
        return None;
    }
    let (home, match_cwd, guest) = match guest_cwd {
        Some(path) => (distro_home?, path.to_string(), true),
        None => (windows_home?, cwd.to_string(), false),
    };
    let real_cwd = if guest { None } else { real_path(&match_cwd) };
    Some(ProviderScope {
        root: segments
            .iter()
            .fold(home.to_path_buf(), |acc, seg| acc.join(seg)),
        real_cwd: real_cwd.filter(|real| *real != match_cwd),
        match_cwd,
        guest,
    })
}

/// Where a folder really is. On Windows without the `\\?\` form, which no agent writes.
fn real_path(cwd: &str) -> Option<String> {
    let real = Path::new(cwd).canonicalize().ok()?;
    let real = real.to_str()?;
    Some(match real.strip_prefix(r"\\?\UNC\") {
        Some(share) => format!(r"\\{share}"),
        None => real.strip_prefix(r"\\?\").unwrap_or(real).to_string(),
    })
}

pub(crate) fn file_modified_ms(metadata: &fs::Metadata) -> u128 {
    metadata
        .modified()
        .ok()
        .and_then(|m| m.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_millis())
        .unwrap_or(0)
}

pub(crate) fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

pub(crate) fn normalize_cwd(cwd: &str) -> String {
    normalize_cwd_for(cwd, false)
}

pub(crate) fn normalize_cwd_for(cwd: &str, guest: bool) -> String {
    let trimmed = cwd.trim().trim_end_matches(['\\', '/']);
    if !guest && cfg!(windows) {
        trimmed.replace('/', "\\").to_ascii_lowercase()
    } else {
        trimmed.to_string()
    }
}

/// Serializes all read-modify-write cycles on `opencode.json`. Multiple writers
/// (Graphify, GSD plugin, AI Memory) race to insert their MCP entry into the
/// same file; without a lock the last writer clobbers the others.
pub(crate) fn opencode_json_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

pub(crate) async fn run_blocking<T, F>(name: &str, task: F) -> Result<T, String>
where
    F: FnOnce() -> Result<T, String> + Send + 'static,
    T: Send + 'static,
{
    tokio::task::spawn_blocking(task)
        .await
        .map_err(|error| format!("{name}: blocking task failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn now_ms_is_nonzero() {
        assert!(now_ms() > 0);
    }

    #[test]
    fn a_windows_cwd_scopes_to_the_windows_home_and_keeps_its_own_cwd_key() {
        let scope = provider_scope_from(
            r"C:\projects\app",
            Some(Path::new(r"C:\Users\dev")),
            None,
            None,
            &[".claude", "projects"],
        )
        .expect("a windows cwd with a windows home resolves");

        let expected_root = if cfg!(windows) {
            r"C:\Users\dev\.claude\projects"
        } else {
            r"C:\Users\dev/.claude/projects"
        };
        assert_eq!(scope.root, PathBuf::from(expected_root));
        assert_eq!(scope.match_cwd, r"C:\projects\app");
    }

    #[test]
    fn a_wsl_cwd_scopes_to_the_distro_home_and_keys_on_the_guest_path() {
        let scope = provider_scope_from(
            r"\\wsl.localhost\Ubuntu\home\dev\projects\app",
            Some(Path::new(r"C:\Users\dev")),
            Some(Path::new(r"\\wsl.localhost\Ubuntu\home\dev")),
            Some("/home/dev/projects/app"),
            &[".claude", "projects"],
        )
        .expect("a wsl cwd with a resolved distro home resolves");

        let expected_root = if cfg!(windows) {
            r"\\wsl.localhost\Ubuntu\home\dev\.claude\projects"
        } else {
            r"\\wsl.localhost\Ubuntu\home\dev/.claude/projects"
        };
        assert_eq!(scope.root, PathBuf::from(expected_root));
        assert_eq!(scope.match_cwd, "/home/dev/projects/app");
    }

    #[test]
    fn a_wsl_cwd_without_a_distro_home_never_falls_back_to_the_windows_home() {
        assert!(provider_scope_from(
            r"\\wsl.localhost\Ubuntu\home\dev\projects\app",
            Some(Path::new(r"C:\Users\dev")),
            None,
            Some("/home/dev/projects/app"),
            &[".claude", "projects"],
        )
        .is_none());
    }

    #[test]
    fn an_empty_cwd_or_a_missing_windows_home_has_no_scope() {
        assert!(provider_scope_from(
            "   ",
            Some(Path::new(r"C:\Users\dev")),
            None,
            None,
            &[".claude"]
        )
        .is_none());
        assert!(provider_scope_from(r"C:\projects\app", None, None, None, &[".claude"]).is_none());
    }

    #[test]
    fn the_scope_normalizes_its_key_the_way_its_own_host_demands() {
        let wsl = provider_scope_from(
            r"\\wsl.localhost\Ubuntu\home\Dev\App",
            Some(Path::new(r"C:\Users\dev")),
            Some(Path::new(r"\\wsl.localhost\Ubuntu\home\Dev")),
            Some("/home/Dev/App"),
            &[".codex", "sessions"],
        )
        .expect("a wsl cwd with a resolved distro home resolves");
        assert_eq!(wsl.normalize("/home/Dev/App/"), "/home/Dev/App");

        let windows = provider_scope_from(
            r"C:\projects\Acme",
            Some(Path::new(r"C:\Users\dev")),
            None,
            None,
            &[".codex", "sessions"],
        )
        .expect("a windows cwd with a windows home resolves");
        assert_eq!(
            windows.normalize(r"C:\projects\Acme\"),
            normalize_cwd(r"C:\projects\Acme")
        );
    }

    #[test]
    fn a_guest_cwd_key_keeps_its_case_and_forward_slashes() {
        assert_eq!(normalize_cwd_for("/home/Dev/App", true), "/home/Dev/App");
        assert_eq!(normalize_cwd_for("/home/Dev/App/", true), "/home/Dev/App");
        assert_eq!(
            normalize_cwd_for("C:/foo/Bar/", false),
            normalize_cwd("C:/foo/Bar")
        );
    }

    #[test]
    fn normalize_cwd_trims_trailing_separators() {
        assert_eq!(normalize_cwd("C:/foo/bar/"), normalize_cwd("C:/foo/bar"));
    }

    #[cfg(unix)]
    #[test]
    fn a_folder_opened_through_a_link_also_matches_where_it_really_is() {
        let home = std::env::temp_dir().join(format!("alethe-link-{}", nanoid::nanoid!(8)));
        fs::create_dir(&home).expect("a temporary folder");
        let home = home.canonicalize().expect("where it really is");
        let (real, link) = (home.join("shop"), home.join("link"));
        fs::create_dir(&real).expect("a folder");
        std::os::unix::fs::symlink(&real, &link).expect("a link");
        let keys = |cwd: &Path| {
            let cwd = cwd.to_str().expect("text");
            let scope = provider_scope_from(cwd, Some(&home), None, None, &[".claude"]);
            scope.expect("a scope").match_keys()
        };

        assert_eq!(
            keys(&link),
            [link.to_str(), real.to_str()].map(|path| path.expect("text").to_string())
        );
        assert_eq!(keys(&real), [real.to_str().expect("text")]);
        let _ = fs::remove_dir_all(&home);
    }
}
