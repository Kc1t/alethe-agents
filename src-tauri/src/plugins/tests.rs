use super::*;
use std::fs;

fn manifest(id: &str, kind: PluginKind) -> PluginManifest {
    PluginManifest {
        id: id.to_string(),
        name: format!("Plugin {id}"),
        version: "1.0.0".to_string(),
        kind,
        api_version: 1,
        description: String::new(),
        entry: None,
        styles: None,
        capabilities: Vec::new(),
        activation: Vec::new(),
        contributes: ManifestContributes::default(),
        spec: serde_json::json!({ "commands": ["echo ok"] }),
    }
}

fn temp_root(tag: &str) -> PathBuf {
    std::env::temp_dir().join(format!("alethe-plugins-{tag}-{}", nanoid::nanoid!(8)))
}

#[test]
fn installs_lists_filters_and_uninstalls() {
    let root = temp_root("crud");

    assert!(list_in(&root).unwrap().is_empty());

    install_in(
        &root,
        &manifest("val-default", PluginKind::ValidationPipeline),
    )
    .unwrap();
    install_in(&root, &manifest("merge-rust", PluginKind::Skill)).unwrap();

    install_in(&root, &manifest("merge-rust", PluginKind::Skill)).unwrap();

    let all = list_in(&root).unwrap();
    assert_eq!(all.len(), 2);
    assert_eq!(all[0].manifest.id, "merge-rust");
    assert_eq!(all[0].manifest.spec["commands"][0], "echo ok");
    // A local plugin is off until the user says otherwise.
    assert!(!all[0].enabled);

    let skills: Vec<_> = all
        .into_iter()
        .filter(|p| p.manifest.kind == PluginKind::Skill)
        .collect();
    assert_eq!(skills.len(), 1);

    let broken = root.join("broken");
    fs::create_dir_all(&broken).unwrap();
    fs::write(broken.join(MANIFEST_FILE), "{ not json").unwrap();
    assert_eq!(list_in(&root).unwrap().len(), 2);

    uninstall_in(&root, "merge-rust").unwrap();
    assert_eq!(list_in(&root).unwrap().len(), 1);
    assert!(uninstall_in(&root, "merge-rust").is_err());

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn rejects_forged_ids_and_assets() {
    let root = temp_root("forged");

    assert!(uninstall_in(&root, "../evil").is_err());
    assert!(install_in(&root, &manifest("../evil", PluginKind::Skill)).is_err());
    assert!(install_in(&root, &manifest("..", PluginKind::Skill)).is_err());
    assert!(set_enabled_in(&root, "../evil", false).is_err());

    // Dots are allowed inside a namespaced id like `alethe.git-control`.
    assert!(validate_id("alethe.git-control").is_ok());

    let mut with_asset = manifest("assets", PluginKind::Ui);
    with_asset.entry = Some("../../evil.js".to_string());
    assert!(install_in(&root, &with_asset).is_err());

    with_asset.entry = Some("main.js".to_string());
    with_asset.styles = Some("nested/styles.css".to_string());
    assert!(install_in(&root, &with_asset).is_err());

    with_asset.styles = Some("styles.css".to_string());
    assert!(install_in(&root, &with_asset).is_ok());

    let _ = fs::remove_dir_all(root);
}

#[test]
fn rejects_unsupported_api_version() {
    let root = temp_root("api-version");
    let mut future = manifest("from-the-future", PluginKind::Ui);
    future.api_version = PLUGIN_API_VERSION + 1;
    assert!(install_in(&root, &future).is_err());
    future.api_version = 0;
    assert!(install_in(&root, &future).is_err());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn accepts_every_api_version_up_to_the_current_one() {
    let root = temp_root("api-version-range");
    for version in 1..=PLUGIN_API_VERSION {
        let mut older = manifest(&format!("api-{version}"), PluginKind::Ui);
        older.api_version = version;
        assert!(install_in(&root, &older).is_ok());
    }
    let _ = fs::remove_dir_all(root);
}

#[test]
fn tracks_disabled_state_for_installed_and_bundled_ids() {
    let root = temp_root("state");
    install_in(&root, &manifest("local-one", PluginKind::Ui)).unwrap();

    // Dropping a plugin in the folder grants nothing on its own.
    assert!(!list_in(&root).unwrap()[0].enabled);

    set_enabled_in(&root, "local-one", true).unwrap();
    assert!(list_in(&root).unwrap()[0].enabled);

    set_enabled_in(&root, "local-one", false).unwrap();
    assert!(!list_in(&root).unwrap()[0].enabled);

    // A bundled plugin has no directory here but its choice is still stored.
    set_enabled_in(&root, "alethe.git-control", false).unwrap();
    assert!(read_state(&root).disabled.contains("alethe.git-control"));

    // Uninstalling clears both leftover entries for that id.
    set_enabled_in(&root, "local-one", true).unwrap();
    uninstall_in(&root, "local-one").unwrap();
    let state = read_state(&root);
    assert!(!state.enabled.contains("local-one"));
    assert!(!state.disabled.contains("local-one"));
    assert_eq!(
        state.disabled.into_iter().collect::<Vec<_>>(),
        vec!["alethe.git-control".to_string()]
    );

    fs::remove_dir_all(root).unwrap();
}

#[test]
fn declared_contributions_round_trip_and_validate() {
    let raw = r#"{
            "id": "alethe.git-control",
            "name": "Git Control",
            "version": "1.0.0",
            "kind": "ui",
            "activation": ["onView:git", "onCommand:git.reveal"],
            "contributes": {
                "views": [
                    { "id": "git", "container": "leftSidebar", "title": "Source Control",
                      "titleKey": "ui.sidebar.git", "icon": "git-branch", "order": 10 }
                ],
                "commands": [
                    { "id": "git.reveal", "title": "Source Control", "icon": "git-branch" }
                ]
            }
        }"#;
    let parsed: PluginManifest = serde_json::from_str(raw).unwrap();
    assert_eq!(
        parsed.activation,
        vec!["onView:git", "onCommand:git.reveal"]
    );
    assert_eq!(parsed.contributes.views.len(), 1);
    assert_eq!(
        parsed.contributes.views[0].container,
        ViewContainer::LeftSidebar
    );
    assert_eq!(parsed.contributes.commands[0].id, "git.reveal");
    assert!(validate_contributes(&parsed.contributes).is_ok());

    // An empty contributes block is not serialized back out.
    let plain = manifest("plain", PluginKind::Ui);
    let body = serde_json::to_string(&plain).unwrap();
    assert!(!body.contains("contributes"));
    assert!(!body.contains("activation"));
}

#[test]
fn rejects_bad_contribution_ids_titles_and_duplicates() {
    let mut contributes = ManifestContributes::default();
    contributes.views.push(ManifestView {
        id: "../evil".to_string(),
        container: ViewContainer::RightSidebar,
        title: "Evil".to_string(),
        title_key: None,
        panel_title_key: None,
        icon: None,
        order: None,
    });
    assert!(validate_contributes(&contributes).is_err());

    contributes.views[0].id = "ok".to_string();
    contributes.views[0].title = "   ".to_string();
    assert!(validate_contributes(&contributes).is_err());

    contributes.views[0].title = "Ok".to_string();
    assert!(validate_contributes(&contributes).is_ok());

    let duplicate = contributes.views[0].clone();
    contributes.views.push(duplicate);
    assert!(validate_contributes(&contributes)
        .unwrap_err()
        .starts_with("duplicate_contribution:"));
}

#[test]
fn an_unknown_field_inside_contributes_is_rejected() {
    let raw = r#"{
            "id": "future", "name": "F", "version": "1.0.0", "kind": "ui",
            "contributes": { "views": [
                { "id": "v", "container": "leftSidebar", "title": "V", "somethingNew": 1 }
            ] }
        }"#;
    assert!(serde_json::from_str::<PluginManifest>(raw).is_err());

    let unknown_container = r#"{
            "id": "future", "name": "F", "version": "1.0.0", "kind": "ui",
            "contributes": { "views": [
                { "id": "v", "container": "statusBar", "title": "V" }
            ] }
        }"#;
    assert!(serde_json::from_str::<PluginManifest>(unknown_container).is_err());
}

fn write_source_plugin(dir: &Path, manifest_json: &str) {
    fs::create_dir_all(dir).unwrap();
    fs::write(dir.join(MANIFEST_FILE), manifest_json).unwrap();
    fs::write(dir.join("main.js"), "// entry").unwrap();
}

const IMPORTABLE: &str = r#"{
        "id": "example.notes", "name": "Notes", "version": "1.0.0", "kind": "ui",
        "entry": "main.js", "capabilities": ["ui.sidebarTab"],
        "contributes": { "views": [
            { "id": "notes", "container": "leftSidebar", "title": "Notes" }
        ] }
    }"#;

#[test]
fn imports_a_directory_and_leaves_the_plugin_switched_off() {
    let root = temp_root("import");
    let source = temp_root("import-src").join("example.notes");
    write_source_plugin(&source, IMPORTABLE);
    fs::create_dir_all(source.join("assets")).unwrap();
    fs::write(source.join("assets").join("logo.svg"), "<svg/>").unwrap();

    let manifest = import_dir_into(&root, &source).unwrap();
    assert_eq!(manifest.id, "example.notes");

    let installed = list_in(&root).unwrap();
    assert_eq!(installed.len(), 1);
    assert!(!installed[0].enabled, "importing is not consent to run");
    assert!(root.join("example.notes").join("main.js").is_file());
    assert!(root
        .join("example.notes")
        .join("assets")
        .join("logo.svg")
        .is_file());

    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(source.parent().unwrap());
}

#[test]
fn import_rejects_a_bad_source() {
    let root = temp_root("import-bad");
    let base = temp_root("import-bad-src");

    assert_eq!(
        import_dir_into(&root, &base.join("nope")).unwrap_err(),
        "plugin_source_not_found"
    );

    let empty = base.join("empty");
    fs::create_dir_all(&empty).unwrap();
    assert_eq!(
        import_dir_into(&root, &empty).unwrap_err(),
        "plugin_manifest_missing"
    );

    let no_entry = base.join("no-entry");
    fs::create_dir_all(&no_entry).unwrap();
    fs::write(no_entry.join(MANIFEST_FILE), IMPORTABLE).unwrap();
    assert_eq!(
        import_dir_into(&root, &no_entry).unwrap_err(),
        "missing_plugin_asset:main.js"
    );

    let future = base.join("future");
    write_source_plugin(
        &future,
        r#"{"id":"f","name":"F","version":"1.0.0","kind":"ui","apiVersion":9,"entry":"main.js"}"#,
    );
    assert_eq!(
        import_dir_into(&root, &future).unwrap_err(),
        "unsupported_api_version:9"
    );

    assert!(list_in(&root).unwrap().is_empty());
    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(&base);
}

#[test]
fn reimporting_keeps_the_enabled_choice() {
    let root = temp_root("reimport");
    let source = temp_root("reimport-src").join("example.notes");
    write_source_plugin(&source, IMPORTABLE);

    import_dir_into(&root, &source).unwrap();
    set_enabled_in(&root, "example.notes", true).unwrap();
    assert!(list_in(&root).unwrap()[0].enabled);

    import_dir_into(&root, &source).unwrap();
    assert!(
        list_in(&root).unwrap()[0].enabled,
        "an update must not silently switch a plugin off"
    );

    let _ = fs::remove_dir_all(&root);
    let _ = fs::remove_dir_all(source.parent().unwrap());
}

#[test]
fn a_directory_whose_name_does_not_match_the_id_is_skipped() {
    let root = temp_root("dir-name");
    let dir = root.join("wrong-folder-name");
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join(MANIFEST_FILE),
        r#"{"id":"example.notes","name":"Notes","version":"1.0.0","kind":"ui","entry":"main.js"}"#,
    )
    .unwrap();
    assert!(list_in(&root).unwrap().is_empty());

    let right = root.join("example.notes");
    fs::create_dir_all(&right).unwrap();
    fs::write(
        right.join(MANIFEST_FILE),
        r#"{"id":"example.notes","name":"Notes","version":"1.0.0","kind":"ui","entry":"main.js"}"#,
    )
    .unwrap();
    assert_eq!(list_in(&root).unwrap().len(), 1);

    let _ = fs::remove_dir_all(root);
}

#[test]
fn unknown_manifest_fields_are_rejected() {
    let raw = r#"{
            "id": "future",
            "name": "Future",
            "version": "1.0.0",
            "kind": "ui",
            "somethingFromApiVersion2": true
        }"#;
    assert!(serde_json::from_str::<PluginManifest>(raw).is_err());
}

#[test]
fn a_manifest_with_an_unknown_field_never_reaches_the_list() {
    let root = temp_root("unknown-field");
    let dir = root.join("broken");
    fs::create_dir_all(&dir).unwrap();
    fs::write(
        dir.join(MANIFEST_FILE),
        r#"{"id":"broken","name":"B","version":"1.0.0","kind":"ui","futureField":1}"#,
    )
    .unwrap();
    assert!(list_in(&root).unwrap().is_empty());
    let _ = fs::remove_dir_all(root);
}

#[test]
fn legacy_manifests_without_v2_fields_still_parse() {
    let raw = r#"{
            "id": "legacy",
            "name": "Legacy",
            "version": "0.1.0",
            "kind": "skill",
            "spec": { "commands": [] }
        }"#;
    let parsed: PluginManifest = serde_json::from_str(raw).unwrap();
    assert_eq!(parsed.api_version, 1);
    assert!(parsed.entry.is_none());
    assert!(parsed.capabilities.is_empty());
}

#[test]
fn stores_a_plugin_blob_outside_the_served_plugin_directory() {
    let root = temp_root("storage");
    assert_eq!(storage_read_in(&root, "a.b").unwrap(), None);

    storage_write_in(&root, "a.b", Some(r#"{"n":1}"#)).unwrap();
    assert_eq!(
        storage_read_in(&root, "a.b").unwrap().as_deref(),
        Some(r#"{"n":1}"#)
    );
    assert!(!root.join("a.b").is_dir());

    storage_write_in(&root, "a.b", None).unwrap();
    assert_eq!(storage_read_in(&root, "a.b").unwrap(), None);
    storage_write_in(&root, "a.b", None).unwrap();
    let _ = fs::remove_dir_all(root);
}

#[test]
fn refuses_a_traversing_id_oversized_and_non_json_bodies() {
    let root = temp_root("storage-guards");
    assert!(storage_write_in(&root, "../evil", Some("{}")).is_err());
    assert!(storage_read_in(&root, "..").is_err());
    assert_eq!(
        storage_write_in(&root, "a.b", Some("not json")).unwrap_err(),
        "storage_not_json"
    );

    let huge = format!("{{\"v\":\"{}\"}}", "x".repeat(MAX_STORAGE_BYTES));
    assert_eq!(
        storage_write_in(&root, "a.b", Some(&huge)).unwrap_err(),
        "storage_too_large"
    );
    assert_eq!(storage_read_in(&root, "a.b").unwrap(), None);
    let _ = fs::remove_dir_all(root);
}

#[test]
fn a_manifest_without_a_spec_reads_as_an_empty_one() {
    let root = temp_root("no-spec");
    for (id, spec) in [("absent", ""), ("null", r#","spec":null"#)] {
        let dir = root.join(id);
        fs::create_dir_all(&dir).unwrap();
        let body = format!(r#"{{"id":"{id}","name":"Voice","version":"0.1.0","kind":"ui"{spec}}}"#);
        fs::write(dir.join(MANIFEST_FILE), body).unwrap();
    }

    let all = list_in(&root).unwrap();

    assert_eq!(all.len(), 2);
    for plugin in all {
        assert_eq!(plugin.manifest.spec, serde_json::json!({}));
    }
    fs::remove_dir_all(&root).unwrap();
}
