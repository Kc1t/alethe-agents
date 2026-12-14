use super::*;

fn args(list: &[&str]) -> Vec<String> {
    list.iter().map(|item| item.to_string()).collect()
}

#[test]
fn parses_long_and_short_version_flags() {
    for flag in ["--version", "-V"] {
        assert_eq!(
            parse_cli_action(&args(&["alethe", flag])),
            CliAction::PrintVersion
        );
    }
}

#[test]
fn parses_long_and_short_help_flags() {
    for flag in ["--help", "-h"] {
        assert_eq!(
            parse_cli_action(&args(&["alethe", flag])),
            CliAction::PrintHelp
        );
    }
}

#[test]
fn print_flags_work_after_paths_and_other_flags() {
    assert_eq!(
        parse_cli_action(&args(&["alethe", "--open-path", "/tmp/x", "--help"])),
        CliAction::PrintHelp
    );
    assert_eq!(
        parse_cli_action(&args(&["alethe", "/tmp/x", "-V"])),
        CliAction::PrintVersion
    );
}

#[test]
fn unknown_flags_still_launch_gui() {
    assert_eq!(
        parse_cli_action(&args(&["alethe", "--unknown"])),
        CliAction::LaunchGui
    );
}

#[test]
fn paths_and_open_path_values_are_not_print_actions() {
    assert_eq!(
        parse_cli_action(&args(&["alethe", "--open-path", "--version"])),
        CliAction::LaunchGui
    );
    assert_eq!(
        parse_cli_action(&args(&["alethe", "/tmp/--help"])),
        CliAction::LaunchGui
    );
    assert_eq!(
        cli_action_output(CliAction::PrintVersion),
        Some(format!("alethe {}\n", env!("CARGO_PKG_VERSION")))
    );
    assert!(cli_action_output(CliAction::PrintHelp)
        .unwrap()
        .contains("alethe --help"));
    assert!(cli_action_output(CliAction::PrintHelp)
        .unwrap()
        .contains("alethe update"));
    assert_eq!(cli_action_output(CliAction::LaunchGui), None);
    assert_eq!(cli_action_output(CliAction::Update), None);
}

#[test]
fn parses_update_subcommand_and_preserves_help_version_precedence() {
    assert_eq!(
        parse_cli_action(&args(&["alethe", "update"])),
        CliAction::Update
    );
    assert_eq!(
        parse_cli_action(&args(&["alethe", "update", "--help"])),
        CliAction::PrintHelp
    );
    assert_eq!(
        parse_cli_action(&args(&["alethe", "update", "-V"])),
        CliAction::PrintVersion
    );
    assert_eq!(
        parse_cli_action(&args(&["alethe", "--open-path", "update"])),
        CliAction::LaunchGui
    );
    assert_eq!(
        parse_cli_action(&args(&["alethe", "--open-path=update"])),
        CliAction::LaunchGui
    );
    assert_eq!(
        parse_cli_action(&args(&["alethe", "/tmp/x", "update"])),
        CliAction::LaunchGui
    );
}

#[test]
fn formats_update_outcomes_and_exit_behavior() {
    let up_to_date = format_update_outcome(Ok(CliUpdateReport::UpToDate {
        current_version: "1.7.0".to_string(),
    }));
    assert_eq!(up_to_date.code, 0);
    assert_eq!(up_to_date.stdout, "alethe 1.7.0 is already up to date.\n");
    assert!(up_to_date.stderr.is_empty());

    let updated = format_update_outcome(Ok(CliUpdateReport::Updated {
        from_version: "1.7.0".to_string(),
        to_version: "1.8.0".to_string(),
    }));
    assert_eq!(updated.code, 0);
    assert_eq!(updated.stdout, "Updated alethe from 1.7.0 to 1.8.0.\n");
    assert!(updated.stderr.is_empty());

    let blocked = format_update_outcome(Ok(CliUpdateReport::BlockedByRunningApp {
        available_version: "1.8.0".to_string(),
    }));
    assert_eq!(blocked.code, 1);
    assert!(blocked.stdout.is_empty());
    assert!(blocked
        .stderr
        .contains("alethe 1.8.0 is available, but Alethe is open."));

    assert_eq!(
        format_install_start("1.7.0", "1.8.0"),
        "Installing alethe 1.8.0 (currently 1.7.0)...\n"
    );

    let failed = format_update_outcome(Err("network unreachable".to_string()));
    assert_eq!(failed.code, 1);
    assert!(failed.stdout.is_empty());
    assert_eq!(failed.stderr, "alethe update failed: network unreachable\n");

    let version_exit = cli_immediate_exit(CliAction::PrintVersion).expect("version exit");
    assert_eq!(version_exit.code, 0);
    assert!(version_exit.stderr.is_empty());
    assert_eq!(cli_immediate_exit(CliAction::Update), None);
    assert_eq!(cli_immediate_exit(CliAction::LaunchGui), None);
}

#[test]
fn another_process_of_the_same_executable_counts_as_a_running_app() {
    let own = Path::new("/opt/alethe/alethe");
    let other = Path::new("/usr/bin/other");
    assert!(is_other_instance(
        10,
        own,
        [(10, Some(own)), (11, Some(own))]
    ));
    assert!(!is_other_instance(
        10,
        own,
        [(10, Some(own)), (11, Some(other)), (12, None)]
    ));
}

#[cfg(windows)]
#[test]
fn running_app_match_ignores_case_and_verbatim_prefix_on_windows() {
    let own = Path::new(r"C:\Users\me\AppData\Local\Alethe\alethe.exe");
    let other = Path::new(r"\\?\C:\USERS\ME\AppData\Local\Alethe\ALETHE.EXE");
    assert!(is_other_instance(10, own, [(11, Some(other))]));
}

fn temp_root() -> PathBuf {
    strip_verbatim_prefix(std::env::temp_dir().canonicalize().expect("temp dir"))
}

#[test]
fn ignores_argv0_and_reads_flag() {
    assert_eq!(
        extract_path_arg(&args(&["alethe", "--open-path", "/tmp/x"])),
        Some("/tmp/x".to_string())
    );
}

#[test]
fn reads_inline_flag_form() {
    assert_eq!(
        extract_path_arg(&args(&["alethe", "--open-path=/tmp/x"])),
        Some("/tmp/x".to_string())
    );
}

#[test]
fn reads_bare_positional() {
    assert_eq!(
        extract_path_arg(&args(&["alethe", "/tmp/x"])),
        Some("/tmp/x".to_string())
    );
}

#[test]
fn skips_unknown_flags() {
    assert_eq!(extract_path_arg(&args(&["alethe", "-psn_0_1234"])), None);
    assert_eq!(
        extract_path_arg(&args(&["alethe", "-psn_0_1234", "/tmp/x"])),
        Some("/tmp/x".to_string())
    );
}

#[test]
fn no_args_means_no_target() {
    assert_eq!(extract_path_arg(&args(&["alethe"])), None);
    assert_eq!(resolve_target_dir(&args(&["alethe"]), Path::new("/")), None);
}

#[test]
fn dot_resolves_against_caller_cwd() {
    let cwd = temp_root();
    let resolved = resolve_target_dir(&args(&["alethe", "."]), &cwd).expect("resolved");
    assert_eq!(resolved, cwd);
}

#[test]
fn relative_path_resolves_against_caller_cwd() {
    let base = temp_root();
    let nested = base.join("alethe-cli-test-rel");
    std::fs::create_dir_all(&nested).expect("create dir");

    let resolved =
        resolve_target_dir(&args(&["alethe", "alethe-cli-test-rel"]), &base).expect("resolved");
    assert_eq!(resolved, nested);

    let _ = std::fs::remove_dir_all(&nested);
}

#[test]
fn file_target_falls_back_to_its_directory() {
    let base = temp_root();
    let dir = base.join("alethe-cli-test-file");
    std::fs::create_dir_all(&dir).expect("create dir");
    let file = dir.join("README.md");
    std::fs::write(&file, b"x").expect("write file");

    let resolved = resolve_target_dir(&args(&["alethe", &file.to_string_lossy()]), Path::new("/"))
        .expect("resolved");
    assert_eq!(resolved, dir);

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn missing_path_resolves_to_none() {
    let target = std::env::temp_dir().join("alethe-cli-test-inexistente-xyz");
    let _ = std::fs::remove_dir_all(&target);
    assert_eq!(
        resolve_target_dir(
            &args(&["alethe", &target.to_string_lossy()]),
            Path::new("/")
        ),
        None
    );
}

#[test]
fn strips_windows_verbatim_prefix() {
    assert_eq!(
        strip_verbatim_prefix(PathBuf::from(r"\\?\C:\dev\app")),
        PathBuf::from(r"C:\dev\app")
    );
    assert_eq!(
        strip_verbatim_prefix(PathBuf::from("/home/u/app")),
        PathBuf::from("/home/u/app")
    );
}

#[test]
fn restores_unc_network_paths() {
    assert_eq!(
        strip_verbatim_prefix(PathBuf::from(r"\\?\UNC\servidor\share\app")),
        PathBuf::from(r"\\servidor\share\app")
    );
}
