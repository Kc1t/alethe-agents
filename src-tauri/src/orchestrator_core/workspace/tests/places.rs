use super::*;

struct TempFolder(PathBuf);

impl TempFolder {
    fn new() -> Self {
        let path = std::env::temp_dir().join(format!("alethe-places-{}", std::process::id()));
        std::fs::create_dir_all(&path).expect("folder");
        Self(path)
    }
}

impl Drop for TempFolder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn opens_a_folder_as_a_project_and_makes_it_when_asked() {
    let temp = TempFolder::new();
    let mut host = FakeHost::new(shop());
    host.home = temp.0.clone();
    let host = Arc::new(host);
    let control = control(&host);

    let missing = call(
        &control,
        "alethe_open_project",
        json!({ "folder": "~/new" }),
    );
    assert!(missing
        .expect_err("not there")
        .starts_with("there is no folder at "));
    assert!(host.calls().is_empty());

    let asked = json!({ "folder": "~/new", "create": true, "name": "New", "description": "a try" });
    let answer = call(&control, "alethe_open_project", asked.clone()).expect("opened");
    assert_eq!(answer, json!({ "projectId": "new", "created": true }));
    assert!(temp.0.join("new").is_dir());
    let again = call(&control, "alethe_open_project", asked).expect("opened");
    assert_eq!(again, json!({ "projectId": "new", "created": false }));
    assert!(host.calls().contains(&"describe new - a try".to_string()));

    let relative = call(&control, "alethe_open_project", json!({ "folder": "new" }));
    assert_eq!(relative, Err("pass an absolute path, not new".to_string()));
}

#[test]
fn a_grid_is_created_once_whatever_its_case() {
    let host = Arc::new(FakeHost::new(shop()));
    let control = control(&host);
    let open = |name: &str| {
        call(
            &control,
            "alethe_open_grid",
            json!({ "project": "Shop", "name": name, "description": "what it is for" }),
        )
        .expect("grid")
    };
    assert_eq!(
        open("CHECKOUT"),
        json!({ "projectId": "p1", "gridId": "g1", "created": false })
    );
    assert_eq!(
        open("Search"),
        json!({ "projectId": "p1", "gridId": "g2", "created": true })
    );
    assert_eq!(
        host.calls(),
        [
            "describe p1 g1 what it is for",
            "grid p1 Search",
            "describe p1 g2 what it is for"
        ]
    );
}

#[test]
fn describes_a_project_or_one_of_its_grids_and_clears_it() {
    let host = Arc::new(FakeHost::new(shop()));
    let control = control(&host);
    let describe = |arguments: Value| call(&control, "alethe_describe", arguments);
    assert_eq!(
        describe(json!({ "project": "p1", "description": " Cart done. " })),
        Ok(json!({
            "projectId": "p1", "description": "Cart done.", "describedAt": "2026-01-02T03:04:05Z"
        }))
    );
    assert_eq!(
        describe(json!({ "project": "p1", "grid": "checkout", "description": "Coupons" })),
        Ok(json!({
            "projectId": "p1", "gridId": "g1", "description": "Coupons",
            "describedAt": "2026-01-02T03:04:05Z"
        }))
    );
    assert_eq!(
        describe(json!({ "project": "p1", "description": "" })),
        Ok(json!({ "projectId": "p1" }))
    );
    assert_eq!(
        describe(json!({ "project": "p1" })),
        Err("missing description".to_string())
    );
    assert_eq!(
        describe(json!({ "project": "p1", "grid": "x", "description": "y" })),
        Err("Shop has no grid x: call alethe_terminals, or alethe_open_grid".to_string())
    );
    assert!(describe(json!({ "project": "p1", "description": "é".repeat(2_000) })).is_ok());
    assert_eq!(
        describe(json!({ "project": "p1", "description": "a".repeat(2_001) })),
        Err("a description takes at most 2000 characters".to_string())
    );
}

#[test]
fn a_project_is_found_by_id_folder_or_name_but_never_by_a_guess() {
    let mut workspace = shop();
    let mut twin = workspace.projects[0].clone();
    twin.id = "p2".into();
    twin.folder = "/work/other".into();
    twin.terminals.clear();
    workspace.projects.push(twin);
    let host = Arc::new(FakeHost::new(workspace));
    let control = control(&host);
    let found = |reference: &str| {
        call(
            &control,
            "alethe_terminals",
            json!({ "project": reference }),
        )
        .map(|answer| answer["projects"][0]["projectId"].clone())
    };
    assert_eq!(found("p2"), Ok(json!("p2")));
    assert_eq!(found("/work/x/../other/"), Ok(json!("p2")));
    assert_eq!(
        found("shop"),
        Err("2 projects are called shop: pass the projectId".to_string())
    );
}
