use portable_pty::CommandBuilder;

use super::launcher::launcher_file_names;
use super::models::{antigravity_models, is_valid_model_id};
use super::path_env::dedupe_paths;
#[cfg(windows)]
use super::path_env::{expand_windows_env_vars, split_windows_path_expanded};
#[cfg(unix)]
use super::probe::list_models_output_in;
#[cfg(not(windows))]
use super::search_dirs::fnm_alias_bin_dirs;
use super::terminal::{default_shell, is_powershell};
use super::*;

#[test]
fn administrator_mode_rejects_agent_commands() {
    let result = command_builder_for_terminal(Some("codex"), None, &[], None, true);
    assert!(result.is_err());
}
use std::path::PathBuf;

fn argv_of(builder: &CommandBuilder) -> Vec<String> {
    builder
        .get_argv()
        .iter()
        .map(|arg| arg.to_string_lossy().into_owned())
        .collect()
}

#[test]
fn a_shell_given_a_command_line_runs_it_and_exits_with_it() {
    let argv = argv_of(
        &command_builder_for_terminal(None, None, &[], Some("npm run dev"), false).unwrap(),
    );
    assert_eq!(
        argv.last().map(String::as_str),
        Some("npm run dev"),
        "{argv:?}"
    );
    let flag = if cfg!(windows) { "-Command" } else { "-lc" };
    assert_eq!(argv[argv.len() - 2], flag, "{argv:?}");
}

#[test]
fn a_plain_shell_stays_interactive() {
    let argv = argv_of(&command_builder_for_terminal(None, None, &[], None, false).unwrap());
    assert!(
        !argv.iter().any(|arg| arg == "-Command" || arg == "-lc"),
        "{argv:?}"
    );
}

#[test]
fn recognizes_powershell_by_file_stem() {
    for shell in [
        "pwsh",
        "pwsh.exe",
        "PowerShell.exe",
        r"C:\Program Files\PowerShell\7\pwsh.exe",
        "/usr/bin/pwsh",
    ] {
        assert!(is_powershell(shell), "expected a PowerShell shell: {shell}");
    }

    for shell in ["bash", "/bin/zsh", "nu.exe", "cmd.exe", "fish", ""] {
        assert!(
            !is_powershell(shell),
            "expected a non-PowerShell shell: {shell}"
        );
    }
}

#[test]
fn plain_shell_tab_uses_the_configured_shell() {
    let shell = if cfg!(windows) { "nu.exe" } else { "/bin/zsh" };
    let builder = command_builder_for_terminal(None, Some(shell), &[], None, false).unwrap();
    assert_eq!(builder.get_argv()[0], shell);
    // A non-PowerShell shell must not inherit PowerShell's switches.
    assert_eq!(builder.get_argv().len(), 1);
}

#[test]
fn plain_shell_tab_falls_back_to_the_default_shell() {
    for override_value in [None, Some("")] {
        let builder = command_builder_for_terminal(None, override_value, &[], None, false).unwrap();
        assert_eq!(builder.get_argv()[0], default_shell().as_str());
    }
}

#[test]
fn powershell_override_keeps_the_nologo_switch() {
    let shell = if cfg!(windows) {
        r"C:\Program Files\PowerShell\7\pwsh.exe"
    } else {
        "/usr/bin/pwsh"
    };
    let builder = command_builder_for_terminal(None, Some(shell), &[], None, false).unwrap();
    assert_eq!(builder.get_argv()[1], "-NoLogo");
}

#[test]
fn accepts_model_ids_and_rejects_cli_prose() {
    for id in ["claude-sonnet-4-5", "gpt-5", "o3-mini", "model-error-free"] {
        assert!(is_valid_model_id(id), "expected valid model id: {id}");
    }

    for id in [
        "",
        "ab",
        "--help",
        "# comment",
        "gpt 5",
        "usage: claude [options]",
        "Usage: claude [options]",
        "could not find model",
        "ERROR: invalid model",
        "failed to list models",
        "let me explain",
        "flags: --json",
        "available models:",
    ] {
        assert!(!is_valid_model_id(id), "expected invalid model id: {id}");
    }
}

#[test]
fn antigravity_models_keep_the_name_the_cli_gives_them() {
    let listed = antigravity_models(
        "gemini-helium-high\tGemini Helium (High)\n\ngpt-oss-120b-medium\nError: sign in first\n",
    );
    let models: Vec<_> = listed
        .iter()
        .map(|model| (model.id.as_str(), model.label.as_str()))
        .collect();
    assert_eq!(
        models,
        [
            ("gemini-helium-high", "Gemini Helium (High)"),
            ("gpt-oss-120b-medium", "gpt-oss-120b-medium"),
        ]
    );
}

#[test]
fn dedupe_paths_drops_empty_values_and_keeps_first_spelling() {
    let paths = dedupe_paths(vec![
        PathBuf::from("  "),
        PathBuf::from(r"C:\Bin"),
        PathBuf::from(r"c:\bin"),
        PathBuf::from(r"D:\Tools"),
        PathBuf::from(""),
    ]);

    assert_eq!(
        paths,
        vec![PathBuf::from(r"C:\Bin"), PathBuf::from(r"D:\Tools")]
    );
}

#[cfg(windows)]
#[test]
fn expands_windows_environment_variables_case_insensitively() {
    std::env::set_var("alethe_test_path", r"C:\Tools");

    assert_eq!(
        expand_windows_env_vars(r"%ALETHE_TEST_PATH%\bin;%alethe_test_path%"),
        r"C:\Tools\bin;C:\Tools"
    );
    assert_eq!(expand_windows_env_vars(r"%NOPE%"), r"%NOPE%");

    std::env::remove_var("alethe_test_path");
}

#[cfg(windows)]
#[test]
fn splits_expanded_windows_paths_and_drops_empty_segments() {
    assert_eq!(
        split_windows_path_expanded(r"a;; b ;"),
        vec![PathBuf::from("a"), PathBuf::from("b")]
    );
}

#[cfg(not(windows))]
#[test]
fn resolves_cli_launcher_on_unix() {
    assert!(find_windows_cli_launcher("sh").is_some());
    assert!(find_windows_cli_launcher("non_existent_binary_xyz_123").is_none());
}

#[cfg(not(windows))]
#[test]
fn fnm_aliases_resolve_to_their_bin_dirs_with_the_default_first() {
    let root = std::env::temp_dir().join(format!("alethe-fnm-{}", std::process::id()));
    for alias in ["lts-latest", "default", "v20"] {
        std::fs::create_dir_all(root.join("aliases").join(alias).join("bin"))
            .expect("create alias bin dir");
    }
    // An alias whose target is gone has no bin dir and is skipped.
    std::fs::create_dir_all(root.join("aliases").join("stale")).expect("create stale alias");

    let dirs = fnm_alias_bin_dirs(&root);

    assert_eq!(dirs.len(), 3, "{dirs:?}");
    assert_eq!(dirs[0], root.join("aliases").join("default").join("bin"));
    assert!(fnm_alias_bin_dirs(&root.join("missing")).is_empty());
    let _ = std::fs::remove_dir_all(&root);
}

#[cfg(unix)]
#[test]
fn models_are_asked_for_from_the_folder_of_the_project() {
    use std::os::unix::fs::PermissionsExt;

    let root = std::env::temp_dir().join(format!("alethe-models-{}", std::process::id()));
    let project = root.join("project");
    std::fs::create_dir_all(&project).expect("create project");
    let agent = root.join("agent");
    std::fs::write(&agent, "#!/bin/sh\n[ \"$1\" = models ] && pwd -P\n").expect("write fake agent");
    std::fs::set_permissions(&agent, std::fs::Permissions::from_mode(0o755)).expect("chmod");
    let asked_from = |folder| {
        let output = list_models_output_in(&agent.to_string_lossy(), folder).expect("run");
        PathBuf::from(String::from_utf8_lossy(&output.stdout).trim())
    };

    assert_eq!(
        asked_from(Some(&project)),
        project.canonicalize().expect("real path")
    );
    // A folder that is gone must not leave the menu without models.
    assert_eq!(asked_from(Some(&root.join("gone"))), asked_from(None));
    let _ = std::fs::remove_dir_all(&root);
}

/// With the user-bin-dirs fallback, an agent installed via
/// `npm --prefix ~/.npm-global` is found even under the minimal PATH a
/// Linux desktop menu hands the app.
#[cfg(not(windows))]
#[test]
fn user_bin_dirs_finds_npm_global_agents() {
    let home = std::env::temp_dir().join("alethe-audit-home");
    let npm_global = home.join(".npm-global").join("bin");
    std::fs::create_dir_all(&npm_global).expect("create npm-global dir");
    std::fs::write(npm_global.join("fake-agent-audit"), "#!/bin/sh\necho hi\n")
        .expect("write fake agent");
    let original_home = std::env::var_os("HOME");
    let original_path = std::env::var_os("PATH");
    std::env::set_var("HOME", &home);
    std::env::set_var(
        "PATH",
        "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin",
    );
    let found = find_windows_cli_launcher("fake-agent-audit");
    assert!(
        found.is_some(),
        "user_bin_dirs should find npm-global installs: {found:?}"
    );
    if let Some(h) = original_home {
        std::env::set_var("HOME", h);
    } else {
        std::env::remove_var("HOME");
    }
    if let Some(p) = original_path {
        std::env::set_var("PATH", p);
    } else {
        std::env::remove_var("PATH");
    }
    let _ = std::fs::remove_dir_all(&home);
}

#[test]
fn a_command_with_an_extension_is_tried_as_written_before_the_script_extensions() {
    assert_eq!(
        launcher_file_names("wsl.exe"),
        [
            "wsl.exe",
            "wsl.exe.cmd",
            "wsl.exe.exe",
            "wsl.exe.bat",
            "wsl.exe.ps1"
        ]
    );
    assert_eq!(
        launcher_file_names("claude"),
        ["claude.cmd", "claude.exe", "claude.bat", "claude.ps1"]
    );
}
