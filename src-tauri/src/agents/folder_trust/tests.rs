use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};

use super::listed::TrustedFolders;
use super::*;
use crate::agents::events::codex_trust::CodexSystem;

/// A disk of its own for each test, home included: nothing here touches the real one.
struct Disk {
    base: PathBuf,
}

impl Disk {
    fn new() -> Self {
        static COUNTER: AtomicUsize = AtomicUsize::new(0);
        let name = format!(
            "alethe-folder-trust-{}-{}",
            std::process::id(),
            COUNTER.fetch_add(1, Ordering::Relaxed)
        );
        let base = std::env::temp_dir().join(name);
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(base.join("home").join(".codex")).expect("a home");
        let base = base.canonicalize().expect("the real folder");
        Self { base }
    }

    fn path(&self, path: &str) -> PathBuf {
        path.split('/')
            .fold(self.base.clone(), |folder, name| folder.join(name))
    }

    fn text(&self, path: &str) -> String {
        strip_extended_prefix(&self.path(path).to_string_lossy())
    }

    fn make(&self, path: &str) -> PathBuf {
        let folder = self.path(path);
        fs::create_dir_all(&folder).expect("a folder");
        folder
    }

    fn write(&self, path: &str, contents: &str) {
        fs::write(self.path(path), contents).expect("a file");
    }

    fn read(&self, path: &str) -> String {
        fs::read_to_string(self.path(path)).expect("the file")
    }

    fn home(&self) -> AgentHome {
        AgentHome {
            folder: self.path("home"),
            codex: self.path("home/.codex"),
        }
    }

    fn trusting(&self, listed: &str) -> TrustedFolders {
        TrustedFolders::new(&[self.text(listed)], &self.path("home"))
    }

    fn accept(&self, folder: &str) -> bool {
        claude::accept(&self.path("home/.claude.json"), folder)
    }
}

impl Drop for Disk {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

#[cfg(unix)]
fn link_folder(target: &Path, link: &Path) {
    std::os::unix::fs::symlink(target, link).expect("a link");
}

#[cfg(windows)]
fn link_folder(target: &Path, link: &Path) {
    let target = strip_extended_prefix(&target.to_string_lossy());
    let link = strip_extended_prefix(&link.to_string_lossy());
    let made = crate::process::child_env::command("cmd")
        .args(["/C", "mklink", "/J", &link, &target])
        .output()
        .expect("mklink");
    assert!(made.status.success(), "{made:?}");
}

#[test]
fn a_repository_is_trusted_as_a_whole_and_a_plain_folder_alone() {
    let disk = Disk::new();
    disk.make("work/app/.git");
    let inside = disk.make("work/app/src");
    let plain = disk.make("work/notes");
    let trusted = disk.trusting("work");
    assert_eq!(
        trusted.folder_to_trust(&inside),
        Some(disk.path("work/app"))
    );
    assert_eq!(trusted.folder_to_trust(&plain), Some(plain));
}

#[test]
fn nothing_outside_the_list_is_trusted() {
    let disk = Disk::new();
    let lookalike = disk.make("work-old/app");
    let outside = disk.make("other");
    disk.make("work");
    link_folder(&outside, &disk.path("work/link"));
    let trusted = disk.trusting("work");
    let climbing = Path::new(&disk.text("work")).join("..").join("other");
    for folder in [
        &lookalike,
        &disk.path("work/link"),
        &climbing,
        &disk.path("work/gone"),
    ] {
        assert_eq!(trusted.folder_to_trust(folder), None, "{folder:?}");
    }
    let nothing = TrustedFolders::new(&[], &disk.path("home"));
    assert_eq!(nothing.folder_to_trust(&outside), None);
}

#[test]
fn a_repository_larger_than_the_listed_folder_still_asks() {
    let disk = Disk::new();
    disk.make("big/.git");
    let part = disk.make("big/part");
    assert_eq!(disk.trusting("big/part").folder_to_trust(&part), None);
}

#[test]
fn a_worktree_trusts_its_main_checkout_only_when_both_are_listed() {
    let disk = Disk::new();
    let admin = "work/app/.git/worktrees/fix";
    disk.make(admin);
    disk.write(&format!("{admin}/commondir"), "../..\n");
    let worktree = disk.make("work/app-fix");
    // Git writes forward slashes on Windows too, and a relative path when it is told to.
    for pointer in [
        disk.text(admin).replace('\\', "/"),
        "../app/.git/worktrees/fix".to_string(),
    ] {
        disk.write("work/app-fix/.git", &format!("gitdir: {pointer}\n"));
        assert_eq!(
            disk.trusting("work").folder_to_trust(&worktree),
            Some(disk.path("work/app")),
            "{pointer}"
        );
        assert_eq!(
            disk.trusting("work/app-fix").folder_to_trust(&worktree),
            None,
            "{pointer}"
        );
    }
}

#[test]
fn a_submodule_or_an_odd_git_file_stands_for_its_own_folder() {
    let disk = Disk::new();
    disk.make("work/app/.git/modules/part");
    let part = disk.make("work/app/part");
    for pointer in ["gitdir: ../.git/modules/part\n", "something else", ""] {
        disk.write("work/app/part/.git", pointer);
        assert_eq!(
            disk.trusting("work").folder_to_trust(&part),
            Some(part.clone()),
            "{pointer}"
        );
    }
}

#[test]
fn the_home_folder_and_what_holds_it_are_too_broad() {
    let disk = Disk::new();
    let projects = disk.make("home/projects");
    let home = disk.path("home");
    let root = disk.base.ancestors().last().expect("the root");
    for broad in [root, &disk.base, &home] {
        assert_eq!(
            choose(&broad.to_string_lossy(), &home),
            FolderChoice::Refused(Refusal::TooBroad),
            "{broad:?}"
        );
    }
    assert_eq!(
        choose(&disk.text("home/projects"), &home),
        FolderChoice::Allowed(disk.text("home/projects"))
    );
    for listed in [root, &disk.base, &home] {
        let listed = [listed.to_string_lossy().into_owned()];
        let trusted = TrustedFolders::new(&listed, &home);
        assert_eq!(trusted.folder_to_trust(&projects), None, "{listed:?}");
    }
}

#[test]
fn a_link_is_listed_as_the_folder_it_leads_to() {
    let disk = Disk::new();
    disk.make("work");
    let home = disk.path("home");
    link_folder(&disk.path("work"), &disk.path("shortcut"));
    link_folder(&home, &disk.path("work/home"));
    assert_eq!(
        choose(&disk.text("shortcut"), &home),
        FolderChoice::Allowed(disk.text("work"))
    );
    assert_eq!(
        choose(&disk.text("work/home"), &home),
        FolderChoice::Refused(Refusal::TooBroad)
    );
}

#[test]
fn a_folder_inside_wsl_cannot_be_listed() {
    let disk = Disk::new();
    for folder in [
        r"\\wsl.localhost\Ubuntu\home\dev",
        r"\\wsl$\Ubuntu\home\dev",
    ] {
        assert_eq!(
            choose(folder, &disk.path("home")),
            FolderChoice::Refused(Refusal::Wsl)
        );
    }
}

#[test]
fn accepting_keeps_everything_else_in_the_file() {
    let disk = Disk::new();
    let before = "{\n  \"big\": 12345678901234567890,\n  \"projects\": {\n    \
                  \"/a\": {\"allowedTools\": [\"x\"], \"lastCost\": 1.10e-7}\n  },\n  \"z\": 1\n}\n";
    disk.write("home/.claude.json", before);
    assert!(disk.accept("/a"));
    assert!(disk.accept("/b"));
    assert_eq!(
        disk.read("home/.claude.json"),
        "{\n  \"big\": 12345678901234567890,\n  \"projects\": {\n    \
         \"/a\": {\"allowedTools\": [\"x\"], \"lastCost\": 1.10e-7,\"hasTrustDialogAccepted\":true},\
         \"/b\":{\"hasTrustDialogAccepted\":true}\n  },\n  \"z\": 1\n}\n"
    );
    let left: Vec<_> = fs::read_dir(disk.path("home"))
        .expect("the home")
        .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
        .filter(|name| name != ".codex" && name != ".claude.json")
        .collect();
    assert_eq!(left, Vec::<String>::new());
}

#[test]
fn accepting_works_whatever_the_file_already_says() {
    let accepted = r#"{"hasTrustDialogAccepted":true}"#;
    for (before, after) in [
        ("{}", format!(r#"{{"projects":{{"/a \"b\"":{accepted}}}}}"#)),
        (
            r#"{"projects":{}}"#,
            format!(r#"{{"projects":{{"/a \"b\"":{accepted}}}}}"#),
        ),
        (
            r#"{"projects":{"/a \"b\"":{"hasTrustDialogAccepted": false,"n":1}}}"#,
            r#"{"projects":{"/a \"b\"":{"hasTrustDialogAccepted": true,"n":1}}}"#.to_string(),
        ),
    ] {
        let disk = Disk::new();
        disk.write("home/.claude.json", before);
        assert!(disk.accept(r#"/a "b""#), "{before}");
        assert_eq!(disk.read("home/.claude.json"), after);
    }
}

#[test]
fn a_busy_missing_or_broken_file_is_left_alone() {
    let disk = Disk::new();
    assert!(!disk.accept("/a"));
    assert!(!disk.path("home/.claude.json").exists());
    for broken in [
        "{ not json",
        "[]",
        r#"{"projects":[]}"#,
        r#"{"projects":{"/a":1}}"#,
    ] {
        disk.write("home/.claude.json", broken);
        assert!(!disk.accept("/a"), "{broken}");
        assert_eq!(disk.read("home/.claude.json"), broken);
        assert!(!disk.path("home/.claude.json.lock").exists());
    }
    disk.write("home/.claude.json", "{}");
    disk.make("home/.claude.json.lock");
    assert!(!disk.accept("/a"));
    assert_eq!(disk.read("home/.claude.json"), "{}");
    assert!(disk.path("home/.claude.json.lock").is_dir());
}

#[test]
fn a_folder_already_trusted_needs_no_lock() {
    let disk = Disk::new();
    let text = r#"{"projects":{"/a":{"hasTrustDialogAccepted":true}}}"#;
    disk.write("home/.claude.json", text);
    disk.make("home/.claude.json.lock");
    assert!(disk.accept("/a"));
    assert_eq!(disk.read("home/.claude.json"), text);
}

/// Several terminals start at once, and each must find what the others wrote.
#[test]
fn launches_at_the_same_time_keep_each_other() {
    let disk = Disk::new();
    disk.write("home/.claude.json", "{}");
    let config = disk.path("home/.claude.json");
    let folders = ["/a", "/b", "/c"];
    std::thread::scope(|scope| {
        for folder in folders {
            let config = &config;
            scope.spawn(move || while !claude::accept(config, folder) {});
        }
    });
    let saved: serde_json::Value =
        serde_json::from_str(&disk.read("home/.claude.json")).expect("valid JSON");
    for folder in folders {
        assert_eq!(
            saved["projects"][folder]["hasTrustDialogAccepted"], true,
            "{folder}"
        );
    }
}

#[cfg(unix)]
#[test]
fn the_file_keeps_its_permissions_and_its_link() {
    use std::os::unix::fs::PermissionsExt;
    let disk = Disk::new();
    disk.make("dotfiles");
    disk.write("dotfiles/claude.json", "{}");
    let real = disk.path("dotfiles/claude.json");
    fs::set_permissions(&real, fs::Permissions::from_mode(0o600)).expect("private");
    link_folder(&real, &disk.path("home/.claude.json"));
    assert!(disk.accept("/a"));
    let mode = fs::metadata(&real).expect("the file").permissions().mode();
    assert_eq!(mode & 0o777, 0o600);
    assert!(disk.path("home/.claude.json").is_symlink());
    assert!(disk.read("dotfiles/claude.json").contains("/a"));
}

#[test]
fn a_folder_refused_in_codex_stays_refused() {
    let disk = Disk::new();
    let config = disk.path("home/.codex/config.toml");
    assert!(!codex::is_refused(&config, "/a"));
    disk.write(
        "home/.codex/config.toml",
        "[projects.\"/a\"]\ntrust_level = \"untrusted\"\n[projects.\"/b\"]\ntrust_level = \"trusted\"\n",
    );
    assert!(codex::is_refused(&config, "/a"));
    assert!(!codex::is_refused(&config, "/b"));
    assert!(!codex::is_refused(&config, "/c"));
    assert_eq!(codex::is_refused(&config, "/A"), cfg!(windows));
    disk.write("home/.codex/config.toml", "projects = {");
    assert!(codex::is_refused(&config, "/b"));
}

#[test]
fn codex_gets_the_folder_as_a_key_its_launcher_leaves_whole() {
    for (folder, system, value) in [
        (
            "/work/app",
            CodexSystem::Posix,
            Some("projects={'/work/app'={trust_level='trusted'}}"),
        ),
        (
            "/work/it's",
            CodexSystem::Posix,
            Some(r#"projects={"/work/it's"={trust_level='trusted'}}"#),
        ),
        (
            r"D:\Work Files\app",
            CodexSystem::Windows,
            Some(r"projects={'D:\Work Files\app'={trust_level='trusted'}}"),
        ),
        (r"D:\R&D", CodexSystem::Windows, None),
        (r"D:\100%", CodexSystem::Windows, None),
        ("/work/line\nbreak", CodexSystem::Posix, None),
    ] {
        let args = codex::trust_args_on(folder, system);
        match value {
            Some(value) => {
                assert_eq!(args, ["-c", value, "-c", codex::NO_UPDATE_OFFER]);
                let parsed = value.parse::<toml_edit::DocumentMut>().expect("valid TOML");
                assert_eq!(
                    parsed["projects"][folder]["trust_level"].as_str(),
                    Some("trusted")
                );
            }
            None => assert_eq!(args, Vec::<String>::new(), "{folder}"),
        }
    }
}

#[test]
fn a_launch_settles_only_its_own_agent_and_only_inside_the_list() {
    let disk = Disk::new();
    disk.make("work/app/.git");
    disk.make("work/app/src");
    disk.make("other");
    disk.write("home/.claude.json", "{}");
    let listed = [disk.text("work")];
    let home = disk.home();
    let (inside, app) = (disk.text("work/app/src"), disk.text("work/app"));

    let args = launch_args_in("codex", &inside, &listed, &home);
    assert_eq!(args, codex::trust_args(&app));
    assert_eq!(args.len(), 4);
    for (command, cwd) in [
        ("claude", disk.text("other")),
        ("codex", disk.text("other")),
        ("opencode", inside.clone()),
    ] {
        assert!(launch_args_in(command, &cwd, &listed, &home).is_empty());
    }
    assert!(launch_args_in("claude", &inside, &[], &home).is_empty());
    assert_eq!(disk.read("home/.claude.json"), "{}");
    assert!(!disk.path("home/.codex/config.toml").exists());

    assert!(launch_args_in("claude", &inside, &listed, &home).is_empty());
    let saved: serde_json::Value =
        serde_json::from_str(&disk.read("home/.claude.json")).expect("valid JSON");
    assert_eq!(
        saved["projects"][claude::key(&app)]["hasTrustDialogAccepted"],
        true
    );
}

#[test]
fn codex_asks_where_the_person_refused() {
    let disk = Disk::new();
    disk.make("work/app/.git");
    let app = disk.text("work/app");
    disk.write(
        "home/.codex/config.toml",
        &format!("[projects.'{app}']\ntrust_level = \"untrusted\"\n"),
    );
    let args = launch_args_in("codex", &app, &[disk.text("work")], &disk.home());
    assert!(args.is_empty());
}

#[cfg(windows)]
#[test]
fn claude_knows_a_folder_by_forward_slashes() {
    assert_eq!(claude::key(r"D:\Work\App"), "D:/Work/App");
    let disk = Disk::new();
    disk.make("work/App/.git");
    let shouted = disk.text("work/App").to_uppercase();
    let trusted = disk.trusting("work");
    // However it was typed, the folder has the spelling it has on disk.
    assert_eq!(
        trusted.folder_to_trust(Path::new(&shouted)),
        Some(disk.path("work/App"))
    );
}
