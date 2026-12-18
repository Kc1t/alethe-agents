use super::{ensure_private_dir, write_private_file};
use std::os::unix::fs::PermissionsExt;

fn scratch(label: &str) -> std::path::PathBuf {
    std::env::temp_dir().join(format!("alethe-hooks-{label}-{}", nanoid::nanoid!(8)))
}

// The hook settings carry the listener token: only their owner may read them (#116).
#[test]
fn hook_settings_are_readable_only_by_their_owner() {
    let dir = scratch("private");
    ensure_private_dir(&dir).unwrap();
    let path = dir.join("settings.json");
    write_private_file(&path, b"first").unwrap();
    write_private_file(&path, b"second").unwrap();

    assert_eq!(std::fs::read(&path).unwrap(), b"second");
    let mode = |p: &std::path::Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
    assert_eq!(mode(&path), 0o600);
    assert_eq!(mode(&dir), 0o700);
    let _ = std::fs::remove_dir_all(&dir);
}

// Someone else's symlink at the folder's name must not redirect where the token is written.
#[test]
fn a_symlinked_hook_folder_is_refused() {
    let target = scratch("target");
    std::fs::create_dir_all(&target).unwrap();
    let link = scratch("link");
    std::os::unix::fs::symlink(&target, &link).unwrap();

    assert!(ensure_private_dir(&link).is_err());
    let _ = std::fs::remove_file(&link);
    let _ = std::fs::remove_dir_all(&target);
}
