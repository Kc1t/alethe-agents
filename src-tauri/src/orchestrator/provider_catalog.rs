//! The provider catalog of the installed `alethe` skill, read as data for the playbooks editor (ADR-015).

use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

use crate::plugins::skills::{bundled_version, root_for, skill_metadata_version};

const SKILL_NAME: &str = "alethe";
const SKILL_ROOT_AGENTS: [&str; 3] = ["claude", "codex", "shared"];
const MAX_SKILL_FILE_BYTES: u64 = 256 * 1024;

#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderCatalogFile {
    text: String,
    path: String,
    version: u32,
}

// The type is checked before opening: opening a FIFO would block.
pub(super) fn read_bounded(path: &Path, max_bytes: u64) -> Option<String> {
    if !fs::symlink_metadata(path).ok()?.is_file() {
        return None;
    }
    let mut bytes = Vec::new();
    fs::File::open(path)
        .ok()?
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > max_bytes {
        return None;
    }
    String::from_utf8(bytes).ok()
}

fn read_catalog(root: &Path, min_version: u32) -> Option<ProviderCatalogFile> {
    let skill = root.join(SKILL_NAME);
    let manifest = read_bounded(&skill.join("SKILL.md"), MAX_SKILL_FILE_BYTES)?;
    let version = skill_metadata_version(&manifest)?;
    if version < min_version {
        return None;
    }
    let assets = skill.join("assets");
    if !fs::symlink_metadata(&assets).ok()?.is_dir() {
        return None;
    }
    let path = assets.join("providers.json");
    Some(ProviderCatalogFile {
        text: read_bounded(&path, MAX_SKILL_FILE_BYTES)?,
        path: path.display().to_string(),
        version,
    })
}

// On a tie the earlier root wins.
fn newest_catalog(
    roots: impl Iterator<Item = PathBuf>,
    min_version: u32,
) -> Option<ProviderCatalogFile> {
    roots
        .filter_map(|root| read_catalog(&root, min_version))
        .reduce(|best, next| {
            if next.version > best.version {
                next
            } else {
                best
            }
        })
}

#[tauri::command(async)]
pub fn orchestrator_provider_catalog() -> Option<ProviderCatalogFile> {
    newest_catalog(
        SKILL_ROOT_AGENTS.into_iter().filter_map(root_for),
        bundled_version(SKILL_NAME)?,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    const BUNDLED: u32 = 24;
    const CATALOG: &str = r#"{"formatVersion":1}"#;

    struct Roots(PathBuf);

    impl Roots {
        fn new(label: &str) -> Self {
            let dir = std::env::temp_dir().join(format!(
                "alethe-provider-catalog-{label}-{}",
                std::process::id()
            ));
            let _ = fs::remove_dir_all(&dir);
            fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }

        fn install(&self, root: &str, version: Option<u32>, catalog: Option<&[u8]>) -> PathBuf {
            let root = self.0.join(root);
            let assets = root.join(SKILL_NAME).join("assets");
            fs::create_dir_all(&assets).unwrap();
            let metadata = version
                .map(|version| format!("metadata:\n  version: \"{version}\"\n"))
                .unwrap_or_default();
            fs::write(
                root.join(SKILL_NAME).join("SKILL.md"),
                format!("---\nname: alethe\n{metadata}---\nversion: 99\n"),
            )
            .unwrap();
            if let Some(catalog) = catalog {
                fs::write(assets.join("providers.json"), catalog).unwrap();
            }
            root
        }
    }

    impl Drop for Roots {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn found(roots: Vec<PathBuf>) -> Option<ProviderCatalogFile> {
        newest_catalog(roots.into_iter(), BUNDLED)
    }

    #[test]
    fn the_highest_installed_version_wins() {
        let temp = Roots::new("highest");
        let roots = vec![
            temp.install("claude", Some(BUNDLED), Some(b"old")),
            temp.install("codex", Some(BUNDLED + 2), Some(CATALOG.as_bytes())),
            temp.install("shared", Some(BUNDLED + 1), Some(b"middle")),
        ];
        let file = found(roots).unwrap();
        assert_eq!(file.version, BUNDLED + 2);
        assert_eq!(file.text, CATALOG);
        assert!(file.path.ends_with("providers.json"));
    }

    #[test]
    fn the_earlier_root_wins_a_tie() {
        let temp = Roots::new("tie");
        let roots = vec![
            temp.install("claude", Some(BUNDLED), Some(b"first")),
            temp.install("codex", Some(BUNDLED), Some(b"second")),
        ];
        assert_eq!(found(roots).unwrap().text, "first");
    }

    #[test]
    fn a_copy_that_is_old_unversioned_or_without_the_file_is_skipped() {
        let temp = Roots::new("skipped");
        let roots = vec![
            temp.install("claude", Some(BUNDLED - 1), Some(CATALOG.as_bytes())),
            temp.install("codex", None, Some(CATALOG.as_bytes())),
            temp.install("shared", Some(BUNDLED), None),
            temp.0.join("missing"),
        ];
        assert!(found(roots).is_none());
    }

    #[test]
    fn a_file_that_is_too_large_not_text_or_not_regular_is_skipped() {
        let temp = Roots::new("unsafe");
        let limit = MAX_SKILL_FILE_BYTES as usize;
        let large = temp.install("claude", Some(BUNDLED), Some(&vec![b' '; limit + 1]));
        let binary = temp.install("codex", Some(BUNDLED), Some(&[0xff, 0xfe]));
        let folder = temp.install("shared", Some(BUNDLED), None);
        fs::create_dir_all(
            folder
                .join(SKILL_NAME)
                .join("assets")
                .join("providers.json"),
        )
        .unwrap();
        assert!(found(vec![large, binary, folder]).is_none());

        let exact = temp.install("exact", Some(BUNDLED), Some(&vec![b' '; limit]));
        assert_eq!(found(vec![exact]).unwrap().text.len(), limit);
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_catalog_file_is_skipped_but_a_linked_skill_folder_is_read() {
        use std::os::unix::fs::symlink;

        let temp = Roots::new("links");
        let real = temp.install("shared", Some(BUNDLED), Some(CATALOG.as_bytes()));
        let linked_file = temp.install("claude", Some(BUNDLED), None);
        symlink(
            real.join("alethe/assets/providers.json"),
            linked_file.join("alethe/assets/providers.json"),
        )
        .unwrap();
        assert!(found(vec![linked_file]).is_none());

        let linked_assets = temp.install("claude-assets", Some(BUNDLED), None);
        fs::remove_dir(linked_assets.join("alethe/assets")).unwrap();
        symlink(
            real.join("alethe/assets"),
            linked_assets.join("alethe/assets"),
        )
        .unwrap();
        assert!(found(vec![linked_assets]).is_none());

        let linked_folder = temp.0.join("codex");
        fs::create_dir_all(&linked_folder).unwrap();
        symlink(real.join(SKILL_NAME), linked_folder.join(SKILL_NAME)).unwrap();
        assert_eq!(found(vec![linked_folder]).unwrap().text, CATALOG);
    }
}
