use super::settings::Appearance;
use super::*;
use serde_json::json;

struct World(PathBuf);

impl World {
    fn new() -> Self {
        let root = std::env::temp_dir().join(format!("alethe-apps-{}", nanoid::nanoid!(8)));
        fs::create_dir_all(&root).unwrap();
        Self(root)
    }

    fn path(&self, path: &str) -> PathBuf {
        let path = self.0.join(path);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        path
    }

    fn folder(&self, name: &str) -> String {
        let path = self.0.join("code").join(name);
        fs::create_dir_all(&path).unwrap();
        path.to_string_lossy().into_owned()
    }

    fn json(&self, path: &str, content: serde_json::Value) {
        fs::write(self.path(path), content.to_string()).unwrap();
    }

    fn database(&self, path: &str) -> rusqlite::Connection {
        rusqlite::Connection::open(self.path(path)).unwrap()
    }

    fn names(&self, app: OtherApp) -> Vec<String> {
        scan_in(&self.0, &self.0.join("config"))
            .into_iter()
            .filter(|entry| entry.app == app)
            .flat_map(|entry| entry.projects)
            .map(|project| project.name)
            .collect()
    }
}

impl Drop for World {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[test]
fn finds_nothing_without_the_other_apps() {
    let world = World::new();
    assert!(scan_in(&world.0, &world.0.join("config")).is_empty());
}

#[test]
fn reads_the_active_orca_profile_and_leaves_remote_repos_out() {
    let world = World::new();
    world.json(
        "config/orca/orca-profile-index.json",
        json!({ "activeProfileId": "p1", "profiles": [] }),
    );
    world.json(
        "config/orca/profiles/p1/orca-data.json",
        json!({ "repos": [{ "path": world.folder("stale"), "displayName": "Stale" }] }),
    );
    let repos = json!([
        { "path": world.folder("shop"), "displayName": "Shop", "connectionId": null },
        { "path": world.folder("api"), "displayName": "", "executionHostId": "local" },
        { "path": world.folder("far"), "displayName": "Far", "connectionId": "ssh-1" },
        { "path": world.folder("vm"), "displayName": "VM", "executionHostId": "runtime:1" },
    ]);
    let database = world.database("config/orca/profiles/p1/profile-state.db");
    database
        .execute_batch("CREATE TABLE profile_state_documents (domain TEXT, payload TEXT)")
        .unwrap();
    database
        .execute(
            "INSERT INTO profile_state_documents VALUES ('repos', ?1)",
            [repos.to_string()],
        )
        .unwrap();
    drop(database);
    assert_eq!(world.names(OtherApp::Orca), ["Shop", "api"]);
}

#[test]
fn reads_the_json_of_an_older_orca() {
    let world = World::new();
    world.json(
        "config/orca/orca-data.json",
        json!({ "repos": [{ "path": world.folder("old"), "displayName": "Old" }] }),
    );
    assert_eq!(world.names(OtherApp::Orca), ["Old"]);
}

#[test]
fn reads_t3_projects_with_and_without_the_archive_column() {
    let world = World::new();
    let columns = "title TEXT, workspace_root TEXT, deleted_at TEXT";
    let old = world.database(".t3/userdata/state.sqlite");
    old.execute_batch(&format!("CREATE TABLE projection_projects ({columns})"))
        .unwrap();
    old.execute(
        "INSERT INTO projection_projects VALUES ('First', ?1, NULL), ('Gone', ?2, '1')",
        [world.folder("first"), world.folder("gone")],
    )
    .unwrap();
    drop(old);
    assert_eq!(world.names(OtherApp::T3), ["First"]);

    let new = world.database(".t3/userdata/statev2.sqlite");
    new.execute_batch(&format!(
        "CREATE TABLE projection_projects ({columns}, archived_at TEXT)"
    ))
    .unwrap();
    new.execute(
        "INSERT INTO projection_projects VALUES ('Live', ?1, NULL, NULL), ('Shelf', ?2, NULL, '1')",
        [world.folder("live"), world.folder("shelf")],
    )
    .unwrap();
    drop(new);
    assert_eq!(world.names(OtherApp::T3), ["Live"]);
}

#[test]
fn reads_maestri_workspaces_whose_folder_exists_once_each() {
    let world = World::new();
    let shared = world.folder("shared");
    let missing = world.0.join("missing").to_string_lossy().into_owned();
    for (id, name, folder) in [
        ("a", "Alpha", Some(shared.clone())),
        ("b", "Beta", Some(format!("{shared}/"))),
        ("c", "Missing", Some(missing)),
        ("d", "No folder", None),
    ] {
        world.json(
            &format!(".maestri/workspaces/{id}/workspace.json"),
            json!({ "payload": { "name": name, "workingDirectory": folder, "nodes": [] } }),
        );
    }
    fs::write(world.path(".maestri/workspaces/e/workspace.json"), "{").unwrap();
    assert_eq!(world.names(OtherApp::Maestri), ["Alpha"]);
}

fn settings_of(world: &World, app: OtherApp) -> AppSettings {
    scan_in(&world.0, &world.0.join("config"))
        .into_iter()
        .find(|entry| entry.app == app)
        .unwrap()
        .settings
}

#[test]
fn reads_the_look_agent_and_shortcuts_of_orca() {
    let world = World::new();
    world.json(
        "config/orca/orca-data.json",
        json!({ "settings": {
            "theme": "dark",
            "terminalThemeDark": "Dracula",
            "terminalThemeLight": "Builtin Tango Light",
            "terminalUseSeparateLightTheme": true,
            "terminalFontFamily": "JetBrains Mono",
            "defaultTuiAgent": "codex",
        } }),
    );
    world.json(
        ".orca/keybindings.json",
        json!({
            "version": 1,
            "keybindings": { "tab.next": ["Mod+J"], "tab.close": null },
            "platforms": {
                "win32": { "tab.next": ["Ctrl+J"] },
                "linux": { "tab.next": ["Ctrl+J"] },
                "darwin": { "tab.next": ["Cmd+J"] },
            },
        }),
    );
    assert_eq!(
        settings_of(&world, OtherApp::Orca),
        AppSettings {
            appearance: Some(Appearance::Dark),
            terminal_theme: Some("Dracula".into()),
            terminal_font: Some("JetBrains Mono".into()),
            default_agent: Some("codex".into()),
            custom_shortcuts: 2,
        }
    );
}

#[test]
fn leaves_out_orca_defaults_and_values_it_does_not_know() {
    let world = World::new();
    world.json(
        "config/orca/orca-data.json",
        json!({ "settings": {
            "theme": "system",
            "terminalThemeDark": "Dracula",
            "terminalFontFamily": "Cascadia Mono",
            "defaultTuiAgent": 7,
        } }),
    );
    assert_eq!(
        settings_of(&world, OtherApp::Orca),
        AppSettings {
            appearance: Some(Appearance::System),
            ..AppSettings::default()
        }
    );
}

#[test]
fn reads_the_t3_look_in_both_client_file_shapes() {
    let world = World::new();
    world.json(
        ".t3/userdata/settings.json",
        json!({ "defaultAppearance": "light" }),
    );
    for client in [
        json!({ "settings": { "fontFamilyTerminal": "Fira Code" } }),
        json!({ "fontFamilyTerminal": "Fira Code" }),
    ] {
        world.json(".t3/userdata/client-settings.json", client);
        assert_eq!(
            settings_of(&world, OtherApp::T3),
            AppSettings {
                appearance: Some(Appearance::Light),
                terminal_font: Some("Fira Code".into()),
                ..AppSettings::default()
            }
        );
    }
}
