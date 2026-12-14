use super::process::{frontend_path, git_argv, safe_directory_value, safe_directory_value_in};
use crate::system::wsl::{set_integration_enabled, TOGGLE_LOCK};
use std::path::Path;

#[test]
fn a_wsl_cwd_gets_the_git_unc_safe_directory_value_for_its_own_repository() {
    assert_eq!(
        safe_directory_value(r"\\wsl.localhost\Ubuntu-22.04\home\dev\projects\app"),
        Some("%(prefix)///wsl.localhost/Ubuntu-22.04/home/dev/projects/app".to_string())
    );
    assert_eq!(
        safe_directory_value(r"\\wsl$\Debian\srv\app"),
        Some("%(prefix)///wsl$/Debian/srv/app".to_string())
    );
}

#[test]
fn a_canonicalized_extended_length_cwd_still_gets_its_safe_directory_value() {
    assert_eq!(
        safe_directory_value(r"\\?\UNC\wsl.localhost\Ubuntu-22.04\home\dev\projects\app"),
        Some("%(prefix)///wsl.localhost/Ubuntu-22.04/home/dev/projects/app".to_string())
    );
}

#[test]
fn a_path_handed_to_the_frontend_stays_parseable_as_a_wsl_unc_path() {
    let cleaned = frontend_path(Path::new(
        r"\\?\UNC\wsl.localhost\Ubuntu\home\dev\projects\app",
    ));
    assert_eq!(cleaned, r"\\wsl.localhost\Ubuntu\home\dev\projects\app");
    assert_eq!(
        crate::system::wsl::parse_wsl_unc(&cleaned).map(|target| target.distro),
        Some("Ubuntu".to_string())
    );
    assert_eq!(
        frontend_path(Path::new(r"\\?\C:\Users\dev\projects")),
        r"C:\Users\dev\projects"
    );
    assert_eq!(
        frontend_path(Path::new(r"C:\Users\dev\projects")),
        r"C:\Users\dev\projects"
    );
    assert_eq!(
        frontend_path(Path::new("/home/dev/projects")),
        "/home/dev/projects"
    );
}

#[test]
fn the_safe_directory_value_is_keyed_on_the_repository_root_not_the_cwd() {
    let root = r"\\wsl.localhost\Ubuntu\home\dev\projects\app";
    assert_eq!(
        safe_directory_value_in(
            r"\\?\UNC\wsl.localhost\Ubuntu\home\dev\projects\app\packages\api",
            |candidate| candidate == root
        ),
        Some("%(prefix)///wsl.localhost/Ubuntu/home/dev/projects/app".to_string())
    );
    // The nearest root wins: a nested repository is not keyed on its parent.
    let nested = r"\\wsl.localhost\Ubuntu\home\dev\projects\app\packages\api";
    assert_eq!(
        safe_directory_value_in(nested, |candidate| candidate == root || candidate == nested),
        Some("%(prefix)///wsl.localhost/Ubuntu/home/dev/projects/app/packages/api".to_string())
    );
    // With no worktree root above it, the cwd stays the best value available.
    assert_eq!(
        safe_directory_value_in(root, |_| false),
        Some("%(prefix)///wsl.localhost/Ubuntu/home/dev/projects/app".to_string())
    );
}

#[test]
fn a_windows_or_empty_cwd_never_gets_a_safe_directory_value() {
    assert_eq!(safe_directory_value(r"C:\projects\app"), None);
    assert_eq!(safe_directory_value(""), None);
}

#[test]
fn the_safe_directory_option_precedes_the_subcommand_and_the_caller_args_survive_intact() {
    assert_eq!(
        git_argv(
            r"\\wsl.localhost\Ubuntu-22.04\home\dev\projects\app",
            &["commit", "-m", "acme release"]
        ),
        vec![
            "-c",
            "safe.directory=%(prefix)///wsl.localhost/Ubuntu-22.04/home/dev/projects/app",
            "commit",
            "-m",
            "acme release",
        ]
    );
}

#[test]
fn a_non_wsl_cwd_yields_exactly_the_caller_args() {
    assert_eq!(
        git_argv(r"C:\projects\app", &["status", "--porcelain"]),
        vec!["status", "--porcelain"]
    );
}

#[test]
fn no_safe_directory_value_while_the_integration_is_disabled() {
    let _guard = TOGGLE_LOCK.lock().unwrap();
    let wsl_cwd = r"\\wsl.localhost\Ubuntu-22.04\home\dev\projects\app";

    set_integration_enabled(false);
    assert_eq!(safe_directory_value(wsl_cwd), None);

    set_integration_enabled(true);
    assert_eq!(
        safe_directory_value(wsl_cwd),
        Some("%(prefix)///wsl.localhost/Ubuntu-22.04/home/dev/projects/app".to_string())
    );
}
