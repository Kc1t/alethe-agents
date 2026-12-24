//! Where an entry of an archive lands when it is unpacked.

use std::path::{Component, PathBuf};

/// Resolves an archive entry name to a path inside the destination, or refuses.
/// The name comes from the archive: `..`, absolute paths, Windows drive
/// prefixes and UNC roots are rejected rather than normalized away.
pub fn safe_entry_path(name: &str) -> Result<PathBuf, String> {
    if name.is_empty() {
        return Err("empty_entry".to_string());
    }
    if name.contains('\0') {
        return Err("nul_in_entry".to_string());
    }
    let normalized = name.replace('\\', "/");
    if normalized.starts_with('/') || normalized.contains(':') {
        return Err(format!("absolute_entry:{name}"));
    }

    let mut out = PathBuf::new();
    for part in normalized.split('/') {
        match part {
            "" | "." => continue,
            ".." => return Err(format!("escaping_entry:{name}")),
            part => out.push(part),
        }
    }
    if out.as_os_str().is_empty() {
        return Err("empty_entry".to_string());
    }
    // A second pass: `PathBuf::push` can still absorb something odd on Windows.
    if out.components().any(|c| !matches!(c, Component::Normal(_))) {
        return Err(format!("unexpected_entry:{name}"));
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_entry_may_not_escape_the_destination() {
        for name in [
            "../evil.js",
            "a/../../evil.js",
            "/etc/passwd",
            "C:/Windows/System32/evil.dll",
            "..\\evil.js",
            "a\\..\\..\\evil.js",
        ] {
            assert!(safe_entry_path(name).is_err(), "{name}");
        }
    }

    #[test]
    fn an_ordinary_entry_keeps_its_shape() {
        assert_eq!(
            safe_entry_path("main.js").unwrap(),
            PathBuf::from("main.js")
        );
        assert_eq!(
            safe_entry_path("./assets/icon.svg").unwrap(),
            PathBuf::from("assets").join("icon.svg")
        );
        assert_eq!(
            safe_entry_path("assets\\icon.svg").unwrap(),
            PathBuf::from("assets").join("icon.svg")
        );
    }
}
