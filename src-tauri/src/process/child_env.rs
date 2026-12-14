//! Keeps the AppImage runtime environment out of processes Alethe starts for the user.
//!
//! The AppImage launchers (AppImageKit's `AppRun` and linuxdeploy's GTK hook) point
//! `LD_LIBRARY_PATH`, `PATH`, `PYTHONHOME`, `GTK_*` and friends into the squashfs mount. Alethe
//! itself needs them (WebKit's helper processes load the bundled libraries), so they cannot be
//! cleared at startup. Every child inherits them, though: system `curl` then resolves the
//! bundled `libnghttp2` and fails on a missing symbol, and `python` looks for its stdlib inside
//! the mount. The launchers append the values the user had, so dropping only the entries under
//! `$APPDIR` restores the original environment.
//!
//! It is also where every process Alethe starts is created. Alethe is a GUI app on Windows, so a
//! console program it starts without `CREATE_NO_WINDOW` (git, gh, where, wsl, node...) opens a
//! console window of its own that flashes on screen. [`command`] and [`async_command`] always set
//! the flag, and a test fails when a module calls `Command::new` directly.

use portable_pty::CommandBuilder;
use std::ffi::OsStr;
use std::process::Command;
use std::sync::OnceLock;

/// Sets up the environment of Alethe itself, which every terminal and agent it starts inherits.
pub(crate) fn prepare_process_environment() {
    // A `.env` in the working folder is a development convenience. In a release build it would be
    // whatever `.env` sits where Alethe was started from, handed to every PTY and agent.
    #[cfg(debug_assertions)]
    let _ = dotenvy::dotenv();
    // `npm run app` injects EDITOR=vi and GIT_EDITOR=true into the environment; strip those
    // exact npm defaults so child shells do not inherit unintended vi-mode settings.
    if std::env::var_os("npm_lifecycle_event").is_some() {
        if std::env::var("EDITOR").as_deref() == Ok("vi") {
            std::env::remove_var("EDITOR");
        }
        if std::env::var("GIT_EDITOR").as_deref() == Ok("true") {
            std::env::remove_var("GIT_EDITOR");
        }
    }
}

/// Starts a console program with no window of its own. Ignored by GUI programs (explorer).
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// A `std::process::Command` for `program` that opens no console window on Windows.
pub(crate) fn command(program: impl AsRef<OsStr>) -> Command {
    let mut command = Command::new(program);
    hide_console(&mut command);
    command
}

/// The tokio counterpart of [`command`].
pub(crate) fn async_command(program: impl AsRef<OsStr>) -> tokio::process::Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut command = tokio::process::Command::new(program);
    #[cfg(windows)]
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

/// Keeps `command` from opening a console window. No-op outside Windows.
pub(crate) fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

/// Set by the GTK hook with no path in them, overwriting whatever the user had.
const HOOK_ONLY_VARS: [&str; 2] = ["GDK_BACKEND", "GTK_THEME"];
/// Describe the AppImage itself and mean nothing to a child.
const APPIMAGE_VARS: [&str; 4] = ["APPDIR", "APPIMAGE", "ARGV0", "OWD"];

/// `Some(value)` sets the variable, `None` removes it.
type Override = (String, Option<String>);

/// Applies the overrides to a terminal before it spawns.
pub fn scrub_pty(builder: &mut CommandBuilder) {
    for (key, value) in overrides() {
        match value {
            Some(value) => builder.env(key, value),
            None => builder.env_remove(key),
        }
    }
}

/// Applies the overrides to a helper the user sees, such as the browser `xdg-open` launches.
#[cfg(unix)]
pub fn scrub_command(command: &mut Command) -> &mut Command {
    for (key, value) in overrides() {
        match value {
            Some(value) => command.env(key, value),
            None => command.env_remove(key),
        };
    }
    command
}

fn overrides() -> &'static [Override] {
    static OVERRIDES: OnceLock<Vec<Override>> = OnceLock::new();
    OVERRIDES.get_or_init(|| {
        if !cfg!(target_os = "linux") || std::env::var_os("APPIMAGE").is_none() {
            return Vec::new();
        }
        let Ok(appdir) = std::env::var("APPDIR") else {
            return Vec::new();
        };
        let vars = std::env::vars_os()
            .filter_map(|(key, value)| Some((key.into_string().ok()?, value.into_string().ok()?)));
        compute_overrides(&appdir, vars)
    })
}

fn compute_overrides(appdir: &str, vars: impl Iterator<Item = (String, String)>) -> Vec<Override> {
    let appdir = appdir.trim_end_matches('/');
    if appdir.is_empty() {
        return Vec::new();
    }
    let under_appdir = |entry: &str| {
        entry
            .strip_prefix(appdir)
            .is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
    };
    let mut overrides = Vec::new();
    for (key, value) in vars {
        if HOOK_ONLY_VARS.contains(&key.as_str()) || APPIMAGE_VARS.contains(&key.as_str()) {
            overrides.push((key, None));
            continue;
        }
        if !value.split(':').any(&under_appdir) {
            continue;
        }
        // Empty entries come from the launchers appending an unset original; in PATH or
        // LD_LIBRARY_PATH they would mean the current directory.
        let kept: Vec<&str> = value
            .split(':')
            .filter(|entry| !entry.is_empty() && !under_appdir(entry))
            .collect();
        let restored = (!kept.is_empty()).then(|| kept.join(":"));
        overrides.push((key, restored));
    }
    overrides
}

#[cfg(test)]
mod spawn_guard {
    use std::path::Path;

    /// Code that starts a process without going through [`super::command`].
    const DIRECT_SPAWN: &str = "Command::new(";
    const NO_WINDOW_FLAG: &str = "creation_flags(CREATE_NO_WINDOW)";
    const THIS_FILE: &str = "process/child_env.rs";
    /// Compiled into the standalone MCP binary and the orchestrator test without this module, so
    /// they set the flag themselves: one flag per spawn.
    const SELF_HIDING: [&str; 5] = [
        "orchestrator_core/config.rs",
        "orchestrator_core/process.rs",
        "orchestrator_core/worker.rs",
        "orchestrator_core/worktree.rs",
        "bin/alethe-orchestrator-mcp.rs",
    ];

    /// Line numbers (from 1) and text of a source file outside its test modules, nested ones
    /// included: tests may start what they like.
    fn production_lines(source: &str) -> Vec<(usize, &str)> {
        let lines: Vec<&str> = source.lines().collect();
        let mut kept = Vec::new();
        let mut index = 0;
        while index < lines.len() {
            let line = lines[index].trim_start();
            let opens_test_module = line.starts_with("#[cfg(")
                && line.contains("test")
                && lines.get(index + 1).is_some_and(|next| {
                    next.trim_start().starts_with("mod ") && next.trim_end().ends_with('{')
                });
            if !opens_test_module {
                kept.push((index + 1, lines[index]));
                index += 1;
                continue;
            }
            let mut depth = 0_i64;
            index += 1;
            while index < lines.len() {
                depth += lines[index].matches('{').count() as i64;
                depth -= lines[index].matches('}').count() as i64;
                index += 1;
                if depth <= 0 {
                    break;
                }
            }
        }
        kept
    }

    fn collect(dir: &Path, offenders: &mut Vec<String>) {
        let Ok(entries) = std::fs::read_dir(dir) else {
            return;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                collect(&path, offenders);
                continue;
            }
            let is_rust = path.extension().is_some_and(|ext| ext == "rs");
            if !is_rust || path.ends_with(THIS_FILE) {
                continue;
            }
            let source = std::fs::read_to_string(&path).unwrap_or_default();
            let code: Vec<(usize, &str)> = production_lines(&source)
                .into_iter()
                .filter(|(_, line)| !line.trim_start().starts_with("//"))
                .collect();
            let spawns: Vec<usize> = code
                .iter()
                .filter(|(_, line)| line.contains(DIRECT_SPAWN))
                .map(|(number, _)| *number)
                .collect();
            let self_hiding = SELF_HIDING.iter().any(|file| path.ends_with(file));
            let flags = code
                .iter()
                .filter(|(_, line)| line.contains(NO_WINDOW_FLAG))
                .count();
            if self_hiding && flags >= spawns.len() {
                continue;
            }
            for number in spawns {
                offenders.push(format!("{}:{number}", path.display()));
            }
        }
    }

    #[test]
    fn every_process_is_started_without_a_console_window() {
        let src = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut offenders = Vec::new();
        collect(&src, &mut offenders);
        assert!(
            offenders.is_empty(),
            "start processes with crate::process::child_env::command (or async_command) so Windows opens \
             no console window for them: {offenders:#?}"
        );
    }

    #[test]
    fn the_guard_skips_test_modules_but_not_the_code_after_them() {
        let source = "mod a {\n    #[cfg(test)]\n    mod tests {\n        fn t() { x(); }\n    }\n}\nfn b() {}\n";
        let kept: Vec<&str> = production_lines(source)
            .into_iter()
            .map(|(_, line)| line)
            .collect();
        assert_eq!(kept, vec!["mod a {", "}", "fn b() {}"]);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const APPDIR: &str = "/tmp/.mount_aletheX";

    fn run(vars: &[(&str, &str)]) -> Vec<Override> {
        let mut out = compute_overrides(
            APPDIR,
            vars.iter().map(|(k, v)| (k.to_string(), v.to_string())),
        );
        out.sort();
        out
    }

    #[test]
    fn keeps_the_user_entries_of_path_lists() {
        let out = run(&[
            (
                "PATH",
                "/tmp/.mount_aletheX/usr/bin/:/tmp/.mount_aletheX/bin/:/usr/bin:/bin",
            ),
            (
                "LD_LIBRARY_PATH",
                "/tmp/.mount_aletheX/usr/lib/:/opt/cuda/lib64:",
            ),
        ]);
        assert_eq!(
            out,
            vec![
                ("LD_LIBRARY_PATH".into(), Some("/opt/cuda/lib64".into())),
                ("PATH".into(), Some("/usr/bin:/bin".into())),
            ]
        );
    }

    #[test]
    fn removes_variables_left_with_only_bundle_entries() {
        let out = run(&[
            ("PYTHONHOME", "/tmp/.mount_aletheX/usr/"),
            (
                "PERLLIB",
                "/tmp/.mount_aletheX/usr/share/perl5/:/tmp/.mount_aletheX/usr/lib/perl5/:",
            ),
            ("GTK_PATH", "/tmp/.mount_aletheX//usr/lib/gtk-3.0"),
        ]);
        assert_eq!(
            out,
            vec![
                ("GTK_PATH".into(), None),
                ("PERLLIB".into(), None),
                ("PYTHONHOME".into(), None),
            ]
        );
    }

    #[test]
    fn removes_hook_and_appimage_variables() {
        let out = run(&[
            ("GDK_BACKEND", "x11"),
            ("GTK_THEME", "Adwaita:dark"),
            ("APPDIR", APPDIR),
            ("APPIMAGE", "/home/u/AppImages/alethe.appimage"),
        ]);
        assert!(out.iter().all(|(_, value)| value.is_none()));
        assert_eq!(out.len(), 4);
    }

    #[test]
    fn leaves_unrelated_and_lookalike_values_alone() {
        let out = run(&[
            ("HOME", "/home/u"),
            ("PATH", "/usr/bin:/tmp/.mount_aletheXY/bin"),
        ]);
        assert!(out.is_empty());
    }

    #[test]
    fn does_nothing_without_an_appdir() {
        let out = compute_overrides(
            "/",
            [("PATH".to_string(), "/usr/bin".to_string())].into_iter(),
        );
        assert!(out.is_empty());
    }
}
