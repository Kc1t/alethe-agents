/// Whether `path` is an existing directory, including a distro folder that only WSL can see: the
/// `\\wsl.localhost\...` view of a distro can be unavailable while the distro (or its filesystem
/// provider) is not running, and a folder WSL itself can see must not be reported as missing.
pub fn path_is_dir(path: &str) -> bool {
    if std::path::Path::new(path).is_dir() {
        return true;
    }
    #[cfg(windows)]
    if let Some(target) = super::wsl_target(path) {
        return distro_path_is_dir(&target);
    }
    false
}

/// Whether the distro's own filesystem agrees that the target is a directory.
#[cfg(windows)]
pub fn distro_path_is_dir(target: &super::WslPath) -> bool {
    // The path travels as `$0`, so nothing is interpolated into the script.
    let args: Vec<String> = vec![
        "-e".to_string(),
        "/bin/sh".to_string(),
        "-lc".to_string(),
        r#"test -d "$0""#.to_string(),
        target.linux_path.clone(),
    ];
    super::wsl_output(&target.distro, &args, super::PROBE_TIMEOUT)
        .is_some_and(|output| output.success)
}
