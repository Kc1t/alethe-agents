use super::sessions::SessionRoots;
use super::{
    export_backup_from_dir, is_device_bound_entry, is_device_bound_path, is_manifest_entry,
    is_runtime_archive_entry, is_runtime_backup_path, prepare_projects_for_backup, read_manifest,
    remote_image_urls, EmbeddedImages, ExportContext, MANIFEST_NAME,
};
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::io::Read;
use std::path::{Path, PathBuf};

fn scratch(label: &str) -> PathBuf {
    let root = std::env::temp_dir().join(format!(
        "alethe-{label}-{}-{}",
        std::process::id(),
        nanoid::nanoid!(8)
    ));
    fs::create_dir_all(root.join("profile")).expect("profile");
    root
}

fn read_entry(archive: &mut zip::ZipArchive<fs::File>, name: &str) -> String {
    let mut content = String::new();
    archive
        .by_name(name)
        .expect("entry")
        .read_to_string(&mut content)
        .expect("read entry");
    content
}

#[test]
fn excludes_webview_runtime_data_from_backups() {
    let root = Path::new("profile");
    assert!(is_runtime_backup_path(
        root,
        Path::new("profile/EBWebView/Default/LOCK")
    ));
    assert!(is_runtime_archive_entry("EBWebView/Default/LOCK"));
    assert!(is_runtime_archive_entry("ebwebview\\Default\\LOCK"));
    assert!(!is_runtime_archive_entry("scrollback/session.bin"));
}

#[test]
fn device_bound_and_secret_bearing_data_stays_out_of_backups() {
    let root = Path::new("profile");
    for excluded in [
        "profile/browser-session/Default/Cookies",
        "profile/mcp/backups/claude-user-1.json",
        "profile/speech-models/parakeet/model.onnx",
        "profile/tools/ai-memory/ai-memory.exe",
        "profile/import-backups/20260101-000000-000/projects.json",
        "profile/cloud_sync.json",
        "profile/sync-state.json",
    ] {
        assert!(
            is_device_bound_path(root, Path::new(excluded)),
            "{excluded}"
        );
    }
    for kept in [
        "profile/projects.json",
        "profile/mcp/registry-cache.json",
        "profile/ai-memory-data/wiki/index.md",
        "profile/scrollback/a.bin",
    ] {
        assert!(!is_device_bound_path(root, Path::new(kept)), "{kept}");
    }
    assert!(is_device_bound_entry("cloud_sync.json"));
    assert!(is_device_bound_entry("MCP\\Backups\\codex-user-2.toml"));
    assert!(!is_device_bound_entry("projects.json"));
    assert!(is_manifest_entry("alethe-backup.json"));
    assert!(!is_manifest_entry("plugins/alethe-backup.json"));
}

#[test]
fn exported_backup_excludes_spotify_plaintext() {
    let root = scratch("spotify-backup");
    let profile = root.join("profile");
    let archive_path = root.join("profile.zip");
    fs::write(
            profile.join("projects.json"),
            r#"{"preferences":{"spotifyClientId":"public-id","spotifyClientSecret":"backup-client-secret"}}"#,
        )
        .expect("projects");
    fs::write(
        profile.join("spotify_tokens.json"),
        r#"{"access_token":"backup-access","refresh_token":"backup-refresh","expires_at":1}"#,
    )
    .expect("tokens");

    export_backup_from_dir(
        profile,
        archive_path.to_string_lossy().into_owned(),
        ExportContext::default(),
    )
    .expect("export");
    let file = fs::File::open(&archive_path).expect("archive");
    let mut archive = zip::ZipArchive::new(file).expect("zip");
    assert!(archive.by_name("spotify_tokens.json").is_err());
    let projects = read_entry(&mut archive, "projects.json");
    assert!(projects.contains("public-id"));
    assert!(!projects.contains("backup-client-secret"));
    assert!(!projects.contains("spotifyClientSecret"));

    fs::remove_dir_all(root).expect("cleanup");
}

#[test]
fn finds_only_linked_logos_and_profile_photos() {
    let projects = serde_json::json!({
        "preferences": { "profileImageUrl": "https://img.example/me.jpg", "homepage": "https://kc1t.com" },
        "projects": [
            { "name": "A", "iconUrl": "https://img.example/a.png" },
            { "name": "B", "iconUrl": "data:image/png;base64,AAAA" },
            { "name": "C" }
        ],
        "workspace": { "tabs": [{ "iconUrl": "http://img.example/a.png" }] }
    });
    let urls: Vec<String> = remote_image_urls(&projects).into_iter().collect();
    assert_eq!(
        urls,
        [
            "http://img.example/a.png",
            "https://img.example/a.png",
            "https://img.example/me.jpg"
        ]
    );
}

#[test]
fn linked_images_are_embedded_and_the_secret_still_dropped() {
    let content = r#"{"preferences":{"profileImageUrl":"https://img.example/me.jpg","spotifyClientSecret":"s"},"projects":[{"name":"A","iconUrl":"https://img.example/a.png"},{"name":"B","iconUrl":"https://gone.example/b.png"}]}"#;
    let images = HashMap::from([
        (
            "https://img.example/me.jpg".to_string(),
            "data:image/jpeg;base64,ME".to_string(),
        ),
        (
            "https://img.example/a.png".to_string(),
            "data:image/png;base64,AA".to_string(),
        ),
    ]);
    let (prepared, embedded) = prepare_projects_for_backup(content, &images).expect("prepare");
    assert_eq!(embedded, 2);
    let value: serde_json::Value = serde_json::from_str(&prepared).expect("json");
    assert_eq!(
        value["preferences"]["profileImageUrl"],
        "data:image/jpeg;base64,ME"
    );
    assert_eq!(value["projects"][0]["iconUrl"], "data:image/png;base64,AA");
    assert_eq!(
        value["projects"][1]["iconUrl"],
        "https://gone.example/b.png"
    );
    assert!(value["preferences"].get("spotifyClientSecret").is_none());
    let keys: Vec<&String> = value["preferences"]
        .as_object()
        .expect("prefs")
        .keys()
        .collect();
    assert_eq!(keys, ["profileImageUrl"]);
}

#[test]
fn the_manifest_carries_the_profile_and_its_local_state() {
    let root = scratch("backup-manifest");
    let profile = root.join("profile");
    let archive_path = root.join("profile.zip");
    fs::write(
        profile.join("projects.json"),
        r#"{"preferences":{"uiTheme":"nord","profileImageUrl":"https://img.example/me.jpg"}}"#,
    )
    .expect("projects");
    fs::write(profile.join(MANIFEST_NAME), "stale").expect("stale manifest");
    let context = ExportContext {
        app_version: "1.7.0".to_string(),
        created_at_ms: 42,
        profile_name: Some("Kc1t".to_string()),
        local_storage: BTreeMap::from([(
            "promptHistory:pty-1".to_string(),
            "[\"npm test\"]".to_string(),
        )]),
        images: EmbeddedImages {
            by_url: HashMap::from([(
                "https://img.example/me.jpg".to_string(),
                "data:image/jpeg;base64,ME".to_string(),
            )]),
            failed: vec!["https://gone.example/b.png".to_string()],
        },
        sessions: SessionRoots::default(),
    };

    let report = export_backup_from_dir(
        profile,
        archive_path.to_string_lossy().into_owned(),
        context,
    )
    .expect("export");
    assert_eq!(report.embedded_images, 1);
    assert_eq!(report.image_links_kept, ["https://gone.example/b.png"]);

    let file = fs::File::open(&archive_path).expect("archive");
    let mut archive = zip::ZipArchive::new(file).expect("zip");
    assert_eq!(
        archive
            .file_names()
            .filter(|name| *name == MANIFEST_NAME)
            .count(),
        1
    );
    let manifest = read_manifest(&mut archive).expect("manifest");
    assert_eq!(manifest.format, 1);
    assert_eq!(manifest.app_version, "1.7.0");
    assert_eq!(manifest.profile_name.as_deref(), Some("Kc1t"));
    assert_eq!(
        manifest.local_storage["promptHistory:pty-1"],
        "[\"npm test\"]"
    );
    let projects = read_entry(&mut archive, "projects.json");
    assert!(projects.contains("data:image/jpeg;base64,ME"));
    assert!(projects.contains("\"uiTheme\": \"nord\""));

    fs::remove_dir_all(root).expect("cleanup");
}

#[test]
fn the_backup_carries_the_transcripts_its_tabs_resume() {
    let root = scratch("backup-sessions");
    let profile = root.join("profile");
    let archive_path = root.join("profile.zip");
    fs::write(
        profile.join("projects.json"),
        r#"{"projects":[{"terminals":[{"tabs":[{"type":"claude","sessionId":"aaa-1"}]}]}]}"#,
    )
    .expect("projects");
    let claude = root.join("home").join(".claude").join("projects");
    fs::create_dir_all(claude.join("C--Projetos-app")).expect("claude dir");
    fs::write(
        claude.join("C--Projetos-app").join("aaa-1.jsonl"),
        "{\"t\":1}",
    )
    .expect("kept");
    fs::write(claude.join("C--Projetos-app").join("unrelated.jsonl"), "{}").expect("other");
    let context = ExportContext {
        sessions: SessionRoots {
            claude: Some(claude),
            codex: None,
        },
        ..ExportContext::default()
    };

    let report = export_backup_from_dir(
        profile,
        archive_path.to_string_lossy().into_owned(),
        context,
    )
    .expect("export");

    assert_eq!(report.agent_sessions, 1);
    let file = fs::File::open(&archive_path).expect("archive");
    let mut archive = zip::ZipArchive::new(file).expect("zip");
    let transcript = read_entry(
        &mut archive,
        "agent-sessions/claude/C--Projetos-app/aaa-1.jsonl",
    );
    assert_eq!(transcript, "{\"t\":1}");
    assert!(archive
        .by_name("agent-sessions/claude/C--Projetos-app/unrelated.jsonl")
        .is_err());

    fs::remove_dir_all(root).expect("cleanup");
}

#[cfg(windows)]
#[test]
fn a_file_another_process_holds_is_skipped_instead_of_failing_the_export() {
    use std::os::windows::fs::OpenOptionsExt;

    let root = scratch("backup-locked");
    let profile = root.join("profile");
    let archive_path = root.join("profile.zip");
    fs::write(profile.join("projects.json"), r#"{"preferences":{}}"#).expect("projects");
    fs::create_dir_all(profile.join("plugin-data")).expect("plugin dir");
    fs::write(profile.join("plugin-data").join("state.db"), "locked").expect("locked file");
    fs::write(profile.join("plugin-data").join("notes.json"), "{}").expect("readable file");
    let held = fs::OpenOptions::new()
        .read(true)
        .share_mode(0)
        .open(profile.join("plugin-data").join("state.db"))
        .expect("hold");

    let report = export_backup_from_dir(
        profile,
        archive_path.to_string_lossy().into_owned(),
        ExportContext::default(),
    )
    .expect("export");
    drop(held);

    assert_eq!(report.skipped.len(), 1);
    assert!(report.skipped[0].starts_with("plugin-data/state.db ("));
    let file = fs::File::open(&archive_path).expect("archive");
    let mut archive = zip::ZipArchive::new(file).expect("zip");
    assert!(archive.by_name("plugin-data/notes.json").is_ok());
    assert!(archive.by_name("plugin-data/state.db").is_err());
    let manifest = read_manifest(&mut archive).expect("manifest");
    assert_eq!(manifest.skipped, report.skipped);

    fs::remove_dir_all(root).expect("cleanup");
}
