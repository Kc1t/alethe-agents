use std::io::{Cursor, Write};

use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipWriter};

use super::*;

const OLD_PROJECTS: &str = r#"{"projects":[{"name":"old"}]}"#;
const NEW_PROJECTS: &str = r#"{"projects":[{"name":"new"}]}"#;

fn archive_of(entries: &[(&str, &str)]) -> Vec<u8> {
    let mut writer = ZipWriter::new(Cursor::new(Vec::new()));
    // Stored, so a test can damage an entry by its contents.
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
    for (name, body) in entries {
        writer.start_file(*name, options).expect("entry");
        writer.write_all(body.as_bytes()).expect("body");
    }
    writer.finish().expect("archive").into_inner()
}

/// A scratch folder holding a `profile` with some state in it, removed on drop.
struct Scratch(PathBuf);

impl Scratch {
    fn new(label: &str) -> Self {
        let root = std::env::temp_dir().join(format!(
            "alethe-import-{label}-{}-{}",
            std::process::id(),
            nanoid::nanoid!(8)
        ));
        let scratch = Self(root);
        scratch.write("projects.json", OLD_PROJECTS);
        scratch.write("scrollback/old.bin", "old output");
        scratch.write("activity-stats.json", "{}");
        scratch.write("plugins/notes.json", "old notes");
        scratch
    }

    fn profile(&self) -> PathBuf {
        self.0.join("profile")
    }

    fn write(&self, relative: &str, content: &str) {
        let path = self.profile().join(relative);
        fs::create_dir_all(path.parent().expect("parent")).expect("dirs");
        fs::write(path, content).expect("write");
    }

    fn import(
        &self,
        bytes: Vec<u8>,
        finish: impl FnOnce() -> Result<(), String>,
    ) -> Result<(), String> {
        let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|e| e.to_string())?;
        replace_profile(&self.profile(), &mut archive, finish)
    }

    /// Every file in the scratch folder, as `path=content`, in order.
    fn snapshot(&self) -> Vec<String> {
        let mut files: Vec<String> = files_under(&self.0, Path::new(""))
            .expect("walk")
            .into_iter()
            .map(|relative| {
                let content = fs::read_to_string(self.0.join(&relative)).expect("read");
                format!(
                    "{}={content}",
                    relative.to_string_lossy().replace('\\', "/")
                )
            })
            .collect();
        files.sort();
        files
    }

    fn kept(&self) -> Vec<PathBuf> {
        children(&self.profile().join(KEPT_DIR))
    }
}

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn an_import_replaces_the_profile_and_keeps_what_it_replaced() {
    let scratch = Scratch::new("replace");
    scratch.write("untouched.json", "stays");
    let bytes = archive_of(&[
        ("projects.json", NEW_PROJECTS),
        ("scrollback/new.bin", "new output"),
        ("plugins/notes.json", "new notes"),
    ]);

    scratch.import(bytes, || Ok(())).expect("import");

    let kept = scratch.kept();
    assert_eq!(kept.len(), 1, "{kept:?}");
    let read = |path: PathBuf| fs::read_to_string(path).expect("read");
    assert_eq!(read(kept[0].join("projects.json")), OLD_PROJECTS);
    assert_eq!(read(kept[0].join("scrollback/old.bin")), "old output");
    assert_eq!(read(kept[0].join("activity-stats.json")), "{}");
    assert_eq!(read(kept[0].join("plugins/notes.json")), "old notes");
    fs::remove_dir_all(&kept[0]).expect("drop kept");
    assert_eq!(
        scratch.snapshot(),
        [
            "profile/plugins/notes.json=new notes".to_string(),
            format!("profile/projects.json={NEW_PROJECTS}"),
            "profile/scrollback/new.bin=new output".to_string(),
            "profile/untouched.json=stays".to_string(),
        ]
    );
}

#[test]
fn entry_names_from_windows_land_inside_the_profile_or_nowhere() {
    let scratch = Scratch::new("names");
    let bytes = archive_of(&[
        ("projects.json", NEW_PROJECTS),
        ("scrollback\\from-windows.bin", "kept"),
        ("\\rooted.txt", "x"),
        ("/rooted.txt", "x"),
        ("c:relative.txt", "x"),
        ("C:\\absolute.txt", "x"),
        ("C:/absolute.txt", "x"),
        ("\\\\server\\share\\file.txt", "x"),
        ("..\\outside.txt", "x"),
        ("scrollback\\..\\..\\outside.txt", "x"),
        ("../outside.txt", "x"),
        (".\\cloud_sync.json", "x"),
        ("import-backups\\old\\projects.json", "x"),
        ("agent-sessions\\claude\\dir\\a.jsonl", "x"),
    ]);

    scratch.import(bytes, || Ok(())).expect("import");

    for kept in scratch.kept() {
        fs::remove_dir_all(kept).expect("drop kept");
    }
    assert_eq!(
        scratch.snapshot(),
        [
            "profile/plugins/notes.json=old notes".to_string(),
            format!("profile/projects.json={NEW_PROJECTS}"),
            "profile/scrollback/from-windows.bin=kept".to_string(),
        ]
    );
}

#[test]
fn an_archive_that_cannot_be_read_to_the_end_changes_nothing() {
    let scratch = Scratch::new("damaged");
    let before = scratch.snapshot();
    let mut damaged = archive_of(&[
        ("projects.json", NEW_PROJECTS),
        ("scrollback/new.bin", "some terminal output"),
    ]);
    let at = damaged
        .windows(4)
        .position(|window| window == b"some")
        .expect("body");
    damaged[at] ^= 0xff;

    assert!(scratch.import(damaged, || Ok(())).is_err());
    assert_eq!(scratch.snapshot(), before);
    assert!(!scratch.profile().join(KEPT_DIR).exists());
}

#[test]
fn an_archive_without_a_readable_projects_file_changes_nothing() {
    let scratch = Scratch::new("no-projects");
    let before = scratch.snapshot();

    let missing = archive_of(&[("scrollback/new.bin", "x")]);
    assert_eq!(
        scratch.import(missing, || Ok(())).unwrap_err(),
        "backup_missing_projects"
    );
    let invalid = archive_of(&[("projects.json", "{\"projects\":")]);
    assert_eq!(
        scratch.import(invalid, || Ok(())).unwrap_err(),
        "invalid_projects_file"
    );
    assert_eq!(scratch.snapshot(), before);
}

#[test]
fn a_replacement_that_fails_halfway_is_undone() {
    let scratch = Scratch::new("halfway");
    // A folder where the archive has a file: the entries before it are already in place by then.
    scratch.write("zz-folder/inner.txt", "old");
    let before = scratch.snapshot();
    let bytes = archive_of(&[
        ("projects.json", NEW_PROJECTS),
        ("added.json", "new"),
        ("plugins/notes.json", "new notes"),
        ("zz-folder", "a file"),
    ]);

    assert!(scratch.import(bytes, || Ok(())).is_err());
    assert_eq!(scratch.snapshot(), before);
}

#[test]
fn a_failure_after_the_replacement_is_undone() {
    let scratch = Scratch::new("finish");
    let before = scratch.snapshot();
    let bytes = archive_of(&[
        ("projects.json", NEW_PROJECTS),
        ("added.json", "new"),
        ("scrollback/old.bin", "same name, other output"),
    ]);
    let projects = scratch.profile().join("projects.json");

    let result = scratch.import(bytes, || {
        assert_eq!(fs::read_to_string(&projects).expect("read"), NEW_PROJECTS);
        Err("locked".to_string())
    });

    assert_eq!(result.unwrap_err(), "locked");
    assert_eq!(scratch.snapshot(), before);
}

#[test]
fn only_the_latest_kept_copies_stay_and_leftovers_are_cleared() {
    let scratch = Scratch::new("prune");
    for day in ["20260101", "20260102", "20260103"] {
        scratch.write(&format!("{KEPT_DIR}/{day}-000000-000/projects.json"), day);
    }
    scratch.write(&format!("{KEPT_DIR}/{STAGING_PREFIX}abandoned/x"), "x");

    scratch
        .import(archive_of(&[("projects.json", NEW_PROJECTS)]), || Ok(()))
        .expect("import");

    let mut names: Vec<String> = scratch.kept().iter().map(|path| file_name(path)).collect();
    names.sort();
    assert_eq!(names.len(), MAX_KEPT, "{names:?}");
    assert_eq!(names[..2], ["20260102-000000-000", "20260103-000000-000"]);
}

#[test]
fn an_import_into_an_empty_profile_keeps_nothing() {
    let scratch = Scratch::new("empty");
    fs::remove_dir_all(scratch.profile()).expect("empty");
    fs::create_dir_all(scratch.profile()).expect("profile");

    scratch
        .import(archive_of(&[("projects.json", NEW_PROJECTS)]), || Ok(()))
        .expect("import");

    assert_eq!(
        scratch.snapshot(),
        [format!("profile/projects.json={NEW_PROJECTS}")]
    );
}
