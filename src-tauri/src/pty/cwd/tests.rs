use super::*;
use portable_pty::{native_pty_system, PtySize};
use std::io::Read;
use std::path::PathBuf;
use std::thread;

fn temp_cwd_dir(tag: &str) -> PathBuf {
    let suffix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    std::env::temp_dir().join(format!("alethe-cwd-{tag}-{suffix}"))
}

fn test_pty_size() -> PtySize {
    PtySize {
        rows: 24,
        cols: 80,
        pixel_width: 0,
        pixel_height: 0,
    }
}

#[cfg(windows)]
fn marker_command() -> CommandBuilder {
    let mut command = CommandBuilder::new("cmd.exe");
    command.args(["/c", "echo ok> marker.txt"]);
    command
}

#[cfg(unix)]
fn marker_command() -> CommandBuilder {
    let mut command = CommandBuilder::new("/bin/sh");
    command.args(["-c", "echo ok > marker.txt"]);
    command
}

#[test]
fn no_requested_cwd_keeps_the_platform_default() {
    assert_eq!(resolve_requested_cwd(None), Ok(None));
    assert_eq!(resolve_requested_cwd(Some(String::new())), Ok(None));
    assert_eq!(resolve_requested_cwd(Some("   ".to_string())), Ok(None));
}

#[test]
fn an_existing_directory_is_kept_untouched() {
    let dir = temp_cwd_dir("valid");
    std::fs::create_dir_all(&dir).unwrap();
    let requested = dir.to_string_lossy().into_owned();
    assert_eq!(
        resolve_requested_cwd(Some(requested.clone())),
        Ok(Some(requested))
    );
    std::fs::remove_dir_all(&dir).unwrap();
}

#[test]
fn a_missing_directory_is_an_error_instead_of_a_fallback() {
    let dir = temp_cwd_dir("missing");
    let requested = dir.to_string_lossy().into_owned();
    assert_eq!(
        resolve_requested_cwd(Some(requested.clone())),
        Err(format!("{CWD_UNAVAILABLE_PREFIX}{requested}"))
    );
}

#[test]
fn a_file_is_not_a_directory() {
    let base = temp_cwd_dir("file");
    std::fs::create_dir_all(&base).unwrap();
    let file = base.join("notes.txt");
    std::fs::write(&file, "x").unwrap();
    assert!(resolve_requested_cwd(Some(file.to_string_lossy().into_owned())).is_err());
    std::fs::remove_dir_all(&base).unwrap();
}

#[test]
fn a_real_pty_starts_in_the_requested_directory() {
    let dir = temp_cwd_dir("spawn");
    std::fs::create_dir_all(&dir).unwrap();
    let pair = native_pty_system().openpty(test_pty_size()).unwrap();
    let mut reader = pair.master.try_clone_reader().unwrap();
    let drain = thread::spawn(move || {
        let mut buffer = [0_u8; 1024];
        while matches!(reader.read(&mut buffer), Ok(count) if count > 0) {}
    });

    let resolved = resolve_requested_cwd(Some(dir.to_string_lossy().into_owned()))
        .expect("an existing folder resolves");
    let mut child =
        spawn_in_resolved_cwd(pair.slave.as_ref(), marker_command(), resolved.as_deref())
            .expect("the PTY starts in the requested folder");
    let status = child.wait().unwrap();
    drop(pair);
    drain.join().unwrap();

    assert!(status.success());
    assert!(dir.join("marker.txt").is_file());
    std::fs::remove_dir_all(&dir).unwrap();
}
