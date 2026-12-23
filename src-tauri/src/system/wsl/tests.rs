use super::*;

#[test]
fn parses_both_hosts_case_insensitively_and_both_slash_directions() {
    assert_eq!(
        parse_wsl_unc(r"\\wsl.localhost\Ubuntu\home\dev\projects"),
        Some(WslPath {
            distro: "Ubuntu".into(),
            linux_path: "/home/dev/projects".into(),
        })
    );
    assert_eq!(
        parse_wsl_unc(r"\\wsl$\Debian\etc"),
        Some(WslPath {
            distro: "Debian".into(),
            linux_path: "/etc".into(),
        })
    );
    assert_eq!(
        parse_wsl_unc(r"\\WSL.LOCALHOST\Ubuntu-22.04\srv"),
        Some(WslPath {
            distro: "Ubuntu-22.04".into(),
            linux_path: "/srv".into(),
        })
    );
    assert_eq!(
        parse_wsl_unc("//wsl.localhost/Ubuntu/home/x"),
        Some(WslPath {
            distro: "Ubuntu".into(),
            linux_path: "/home/x".into(),
        })
    );
}

#[test]
fn maps_a_distro_only_path_to_root_and_tolerates_duplicated_separators() {
    assert_eq!(
        parse_wsl_unc(r"\\wsl.localhost\Ubuntu"),
        Some(WslPath {
            distro: "Ubuntu".into(),
            linux_path: "/".into(),
        })
    );
    assert_eq!(
        parse_wsl_unc("\\\\wsl.localhost\\Ubuntu\\"),
        Some(WslPath {
            distro: "Ubuntu".into(),
            linux_path: "/".into(),
        })
    );
    assert_eq!(
        parse_wsl_unc("\\\\wsl.localhost\\Ubuntu\\\\home\\\\dev\\"),
        Some(WslPath {
            distro: "Ubuntu".into(),
            linux_path: "/home/dev".into(),
        })
    );
}

#[test]
fn rejects_anything_that_is_not_a_wsl_unc_path() {
    assert_eq!(parse_wsl_unc(r"\\server\share"), None);
    assert_eq!(parse_wsl_unc(r"C:\Users\x"), None);
    assert_eq!(parse_wsl_unc("/home/dev"), None);
    assert_eq!(parse_wsl_unc(""), None);
    assert_eq!(parse_wsl_unc("   "), None);
    assert_eq!(parse_wsl_unc(r"\\wsl.localhost"), None);
    assert_eq!(parse_wsl_unc("\\\\wsl$\\"), None);
}

#[test]
fn builds_the_home_unc_path_from_the_probe_output() {
    assert_eq!(
        home_unc("Ubuntu", "/home/dev\n"),
        Some(r"\\wsl.localhost\Ubuntu\home\dev".to_string())
    );
    assert_eq!(
        home_unc("Ubuntu", "\n   \n  /root  \n/home/dev\n"),
        Some(r"\\wsl.localhost\Ubuntu\home\dev".to_string())
    );
    assert_eq!(
        home_unc("Ubuntu", "/"),
        Some(r"\\wsl.localhost\Ubuntu".to_string())
    );
}

#[test]
fn reads_the_home_past_a_login_profile_banner() {
    assert_eq!(
        home_unc(
            "Ubuntu",
            "Welcome to Ubuntu 22.04\n__alethe_probe__/home/dev\n"
        ),
        Some(r"\\wsl.localhost\Ubuntu\home\dev".to_string())
    );
    assert_eq!(
        home_unc("Ubuntu", "Welcome to Ubuntu 22.04\n/home/dev\n"),
        Some(r"\\wsl.localhost\Ubuntu\home\dev".to_string())
    );
}

#[test]
fn reads_the_login_shell_past_a_login_profile_banner() {
    assert_eq!(
            parse_login_shell(
                "PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin:/usr/games\n__alethe_probe__dev:x:1000:1000::/home/dev:/usr/bin/zsh\n"
            ),
            Some("/usr/bin/zsh".to_string())
        );
}

#[test]
fn rejects_a_probe_output_that_is_not_an_absolute_home() {
    assert_eq!(home_unc("Ubuntu", ""), None);
    assert_eq!(home_unc("Ubuntu", "   \n\n"), None);
    assert_eq!(home_unc("Ubuntu", "home/dev"), None);
    assert_eq!(home_unc("Ubuntu", "sh: 1: HOME: not found"), None);
    assert_eq!(home_unc("", "/home/dev"), None);
    assert_eq!(home_unc("   ", "/home/dev"), None);
}

fn utf16le(text: &str) -> Vec<u8> {
    text.encode_utf16().flat_map(u16::to_le_bytes).collect()
}

#[test]
fn decodes_the_distro_listing_and_drops_docker_utility_distros() {
    let stdout = utf16le("Ubuntu\r\ndocker-desktop\r\ndocker-desktop-data\r\nDebian\r\n");
    assert_eq!(parse_distro_list(&stdout), vec!["Ubuntu", "Debian"]);
}

#[test]
fn drops_a_diagnostic_line_that_cannot_be_a_distro_name() {
    let stdout = b"There are no installed distributions.\r\n";
    assert_eq!(parse_distro_list(stdout), Vec::<String>::new());
    let mixed = b"Ubuntu\r\nWindows Subsystem for Linux has no installed distributions.\r\nUbuntu-22.04\r\n";
    assert_eq!(parse_distro_list(mixed), vec!["Ubuntu", "Ubuntu-22.04"]);
}

#[test]
fn decodes_a_utf8_distro_listing_the_same_way() {
    let stdout = b"Ubuntu\r\ndocker-desktop\r\nDebian\r\n";
    assert_eq!(parse_distro_list(stdout), vec!["Ubuntu", "Debian"]);
}

#[test]
fn reads_the_login_shell_from_the_getent_passwd_line() {
    assert_eq!(
        parse_login_shell("dev:x:1000:1000::/home/dev:/usr/bin/zsh\n"),
        Some("/usr/bin/zsh".to_string())
    );
    assert_eq!(
        parse_login_shell("dev:x:1000:1000:Dev User,,,:/home/dev:/bin/bash"),
        Some("/bin/bash".to_string())
    );
}

#[test]
fn rejects_a_getent_line_without_a_usable_shell_field() {
    assert_eq!(parse_login_shell(""), None);
    assert_eq!(parse_login_shell("   \n\n"), None);
    assert_eq!(parse_login_shell("dev:x:1000:1000::/home/dev:"), None);
    assert_eq!(parse_login_shell("dev:x:1000:1000::/home/dev"), None);
    assert_eq!(
        parse_login_shell("dev:x:1000:1000::/home/dev:usr/bin/zsh"),
        None
    );
}

#[test]
fn the_interactive_probe_runs_the_discovered_login_shell_with_lic() {
    let args = probe_command_args("/usr/bin/zsh", true, "opencode");
    assert_eq!(args[0], "-e");
    assert_eq!(args[1], "/usr/bin/zsh");
    assert_eq!(args[2], "-lic");
    assert_eq!(args.last().map(String::as_str), Some("opencode"));
}

#[test]
fn the_fallback_probe_runs_bin_sh_with_lc() {
    let args = probe_command_args("/usr/bin/zsh", false, "opencode");
    assert_eq!(args[0], "-e");
    assert_eq!(args[1], "/bin/sh");
    assert_eq!(args[2], "-lc");
    assert_eq!(args.last().map(String::as_str), Some("opencode"));
}

#[test]
fn an_unusable_login_shell_falls_back_to_bin_sh() {
    assert_eq!(probe_command_args("", true, "opencode")[1], "/bin/sh");
    assert_eq!(probe_command_args("   ", true, "opencode")[1], "/bin/sh");
}

#[test]
fn the_probe_script_prepends_the_rc_file_manager_directories() {
    let script = probe_command_args("/bin/sh", false, "opencode")[3].clone();
    for dir in [
        "$HOME/.opencode/bin",
        "$HOME/.npm-global/bin",
        "$HOME/.local/share/mise/shims",
        "$HOME/.asdf/shims",
        "$HOME/.local/bin",
    ] {
        assert!(script.contains(dir), "{dir} must be on the probe PATH");
    }
}

#[cfg(all(test, unix))]
mod direct_spawn {
    use super::*;

    pub(super) fn run_probe(shell: &str, home: &std::path::Path, command: &str) -> Option<String> {
        if !std::path::Path::new(shell).exists() {
            return None;
        }
        let args = probe_command_args("/bin/sh", false, command);
        let output = std::process::Command::new(shell)
            .arg("-c")
            .args(&args[3..])
            .env("HOME", home)
            // The system folders stay: without them Fedora's command-not-found handler, loaded by
            // /etc/profile, calls a command it cannot find and starts itself without end.
            .env(
                "PATH",
                format!("{}:/usr/bin:/bin", home.join("elsewhere").display()),
            )
            .output()
            .expect("the probe shell must run");
        Some(String::from_utf8_lossy(&output.stdout).to_string())
    }
}

#[cfg(unix)]
use direct_spawn::run_probe;

#[cfg(unix)]
fn stub_cli(home: &std::path::Path, dir: &str) -> String {
    use std::os::unix::fs::PermissionsExt;

    let dir = home.join(dir);
    std::fs::create_dir_all(&dir).expect("the stub directory must be creatable");
    let file = dir.join("acmecli");
    std::fs::write(&file, "#!/bin/sh\n").expect("the stub CLI must be writable");
    std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o755))
        .expect("the stub CLI must be executable");
    file.display().to_string()
}

#[cfg(unix)]
fn probe_home_dir(name: &str) -> std::path::PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-probe-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).expect("the probe home must be creatable");
    dir
}

#[cfg(unix)]
const PROBE_SHELLS: [&str; 3] = ["/bin/sh", "/bin/bash", "/usr/bin/zsh"];

#[cfg(unix)]
#[test]
fn the_probe_reaches_command_v_with_no_version_manager_directory_present() {
    let home = probe_home_dir("bare");
    // Reachable through PATH alone: none of the directories the script prepends exists.
    let expected = stub_cli(&home, "elsewhere");
    let mut ran = 0;
    for shell in PROBE_SHELLS {
        let Some(stdout) = run_probe(shell, &home, "acmecli") else {
            continue;
        };
        ran += 1;
        assert_eq!(
            probe_resolved_path(&stdout),
            Some(expected.clone()),
            "{shell} must still print the marker line, got {stdout:?}"
        );
    }
    assert!(ran > 0, "no probe shell was available to run this test");
}

#[cfg(unix)]
#[test]
fn the_probe_finds_a_cli_under_a_manager_directory_that_does_exist() {
    let home = probe_home_dir("managers");
    stub_cli(&home, ".local/bin");
    let expected = stub_cli(&home, ".nvm/versions/node/v22.0.0/bin");

    let mut ran = 0;
    for shell in PROBE_SHELLS {
        let Some(stdout) = run_probe(shell, &home, "acmecli") else {
            continue;
        };
        ran += 1;
        // `.local/bin` is prepended before the nvm entry, so the nvm one wins.
        assert_eq!(
            probe_resolved_path(&stdout),
            Some(expected.clone()),
            "{shell} must prepend the manager directories"
        );
    }
    assert!(ran > 0, "no probe shell was available to run this test");
}

#[test]
fn a_resolved_cli_launches_through_the_login_shell_with_argv_kept_apart() {
    let extras = vec!["--resume".to_string(), "it's me".to_string()];
    let args = resolved_command_args("/usr/bin/zsh", "/home/dev/.local/bin/codex", &extras);
    assert_eq!(
        args,
        vec![
            "-e",
            "/usr/bin/zsh",
            "-lic",
            r#"exec "$0" "$@""#,
            "/home/dev/.local/bin/codex",
            "--resume",
            "it's me",
        ]
    );
}

#[test]
fn an_unusable_login_shell_falls_back_to_bin_sh_for_the_resolved_cli() {
    assert_eq!(
        resolved_command_args("", "/usr/bin/claude", &[])[1],
        "/bin/sh"
    );
    assert_eq!(
        resolved_command_args("usr/bin/zsh", "/usr/bin/claude", &[])[1],
        "/bin/sh"
    );
}

#[test]
fn the_cli_probe_reads_the_resolved_path_past_rc_file_chatter() {
    assert_eq!(
        probe_resolved_path(
            "direnv: loading ~/.envrc\n/home/dev\n__alethe_probe__/home/dev/.local/bin/opencode\n"
        ),
        Some("/home/dev/.local/bin/opencode".to_string())
    );
    // A shell builtin or an alias is not a binary this launcher can exec.
    assert_eq!(probe_resolved_path("__alethe_probe__opencode\n"), None);
    assert_eq!(probe_resolved_path("mise: no such command\n"), None);
}

#[test]
fn the_cli_probe_rejects_a_windows_install_reached_through_a_drive_mount() {
    // Interop puts the Windows PATH on the guest PATH, so `command -v` can answer with the
    // Windows npm-global install, which ships the win32 binary and dies inside the distro.
    assert_eq!(
        probe_resolved_path("__alethe_probe__/mnt/c/Users/dev/AppData/Roaming/npm/codex\n"),
        None
    );
    assert_eq!(
        probe_resolved_path("__alethe_probe__/mnt/D/tools/codex\n"),
        None
    );
}

#[test]
fn the_cli_probe_still_resolves_a_guest_install() {
    assert_eq!(
            probe_resolved_path(
                "direnv: loading ~/.envrc\n__alethe_probe__/home/dev/.local/share/pi-node/node-v22/bin/codex\n"
            ),
            Some("/home/dev/.local/share/pi-node/node-v22/bin/codex".to_string())
        );
    assert_eq!(
        probe_resolved_path("/home/dev/.local/share/pi-node/node-v22/bin/codex\n"),
        Some("/home/dev/.local/share/pi-node/node-v22/bin/codex".to_string())
    );
}

#[test]
fn the_cli_probe_keeps_an_ordinary_multi_character_mount() {
    assert_eq!(
        probe_resolved_path("__alethe_probe__/mnt/data/tools/codex\n"),
        Some("/mnt/data/tools/codex".to_string())
    );
    assert_eq!(
        probe_resolved_path("__alethe_probe__/mnt/nas/bin/codex\n"),
        Some("/mnt/nas/bin/codex".to_string())
    );
}

#[test]
fn a_non_posix_login_shell_is_replaced_by_bin_sh_for_the_resolved_cli() {
    // `exec "$0" "$@"` is POSIX shell syntax fish and tcsh do not have.
    for shell in [
        "/usr/bin/fish",
        "/usr/bin/tcsh",
        "/usr/bin/csh",
        "/usr/bin/elvish",
    ] {
        let args = resolved_command_args(shell, "/usr/bin/opencode", &[]);
        assert_eq!(args[1], "/bin/sh", "{shell} cannot run the launch script");
        assert_eq!(args[2], "-lc");
    }
    // A POSIX login shell is kept: its rc files are where the binary was resolved.
    for shell in ["/bin/bash", "/usr/bin/zsh", "/bin/dash", "/bin/ksh"] {
        let args = resolved_command_args(shell, "/usr/bin/opencode", &[]);
        assert_eq!(args[1], shell);
        assert_eq!(args[2], "-lic");
    }
}

pub(super) fn ubuntu() -> WslPath {
    WslPath {
        distro: "Ubuntu".into(),
        linux_path: "/home/dev".into(),
    }
}

#[test]
fn a_ttl_cache_serves_a_fresh_entry_and_forgets_an_expired_one() {
    let fresh: TtlCache<String, u32> = TtlCache::new(Duration::from_secs(60));
    fresh.insert("Ubuntu".to_string(), 7);
    assert_eq!(fresh.get(&"Ubuntu".to_string()), Some(7));
    assert_eq!(fresh.get(&"Debian".to_string()), None);

    let stale: TtlCache<String, u32> = TtlCache::new(Duration::from_millis(1));
    stale.insert("Ubuntu".to_string(), 7);
    std::thread::sleep(Duration::from_millis(10));
    assert_eq!(stale.get(&"Ubuntu".to_string()), None);
}

#[test]
fn a_ttl_cache_remembers_a_negative_answer() {
    let cache: TtlCache<String, Option<String>> = TtlCache::new(Duration::from_secs(60));
    cache.insert("Ubuntu".to_string(), None);
    assert_eq!(cache.get(&"Ubuntu".to_string()), Some(None));
    assert_eq!(cache.len(), 1);
}

#[test]
fn clearing_a_ttl_cache_drops_every_entry() {
    let cache: TtlCache<String, u32> = TtlCache::new(Duration::from_secs(60));
    cache.insert("Ubuntu".to_string(), 1);
    cache.insert("Debian".to_string(), 2);
    assert_eq!(cache.len(), 2);

    cache.clear();
    assert_eq!(cache.len(), 0);
    assert_eq!(cache.get(&"Ubuntu".to_string()), None);
}

#[test]
fn the_gate_hides_a_wsl_target_while_the_integration_is_disabled() {
    let _guard = TOGGLE_LOCK.lock().unwrap();
    let wsl_cwd = r"\\wsl.localhost\Ubuntu\home\dev\projects";
    let windows_cwd = r"C:\Users\dev\projects";
    let parsed = WslPath {
        distro: "Ubuntu".into(),
        linux_path: "/home/dev/projects".into(),
    };

    assert!(integration_enabled());
    assert_eq!(wsl_target(wsl_cwd), Some(parsed.clone()));
    assert_eq!(wsl_target(windows_cwd), None);

    set_integration_enabled(false);
    assert!(!integration_enabled());
    assert_eq!(wsl_target(wsl_cwd), None);
    assert_eq!(wsl_target(windows_cwd), None);

    set_integration_enabled(true);
    assert_eq!(wsl_target(wsl_cwd), Some(parsed));
}

fn seed_the_probe_caches() {
    DISTRO_CACHE.insert((), vec!["Ubuntu".to_string()]);
    CLI_CACHE.insert(
        ("Ubuntu".to_string(), "claude".to_string()),
        Some("/home/dev/.local/bin/claude".to_string()),
    );
    HOME_CACHE.insert(
        "Ubuntu".to_string(),
        Some(r"\\wsl.localhost\Ubuntu\home\dev".to_string()),
    );
}

fn probe_caches_are_empty() -> bool {
    DISTRO_CACHE.len() == 0 && CLI_CACHE.len() == 0 && HOME_CACHE.len() == 0
}

#[test]
fn flipping_the_toggle_discards_every_memoized_probe_result() {
    let _guard = TOGGLE_LOCK.lock().unwrap();

    seed_the_probe_caches();
    set_integration_enabled(false);
    assert!(
        probe_caches_are_empty(),
        "turning it off must drop the caches"
    );

    seed_the_probe_caches();
    set_integration_enabled(true);
    assert!(
        probe_caches_are_empty(),
        "turning it back on must not serve what was cached while it was off"
    );
}

#[test]
fn the_distro_listing_is_empty_while_the_integration_is_disabled() {
    let _guard = TOGGLE_LOCK.lock().unwrap();
    set_integration_enabled(false);
    seed_the_probe_caches();

    assert_eq!(installed_distros(), Vec::<String>::new());
    // The seeded entry survives, proving the disabled path neither read nor rewrote it.
    assert_eq!(DISTRO_CACHE.get(&()), Some(vec!["Ubuntu".to_string()]));

    set_integration_enabled(true);
}

#[test]
fn the_guest_probes_report_nothing_while_the_integration_is_disabled() {
    let _guard = TOGGLE_LOCK.lock().unwrap();
    set_integration_enabled(false);
    seed_the_probe_caches();

    assert_eq!(resolve_cli_in_distro("Ubuntu", "claude", false), None);
    assert_eq!(find_cli_in_distro("Ubuntu", "claude"), None);
    assert_eq!(distro_home_unc("Ubuntu"), None);
    // The seeded entries survive: the disabled path neither read nor rewrote them.
    assert_eq!(CLI_CACHE.len(), 1);
    assert_eq!(HOME_CACHE.len(), 1);

    set_integration_enabled(true);
}
