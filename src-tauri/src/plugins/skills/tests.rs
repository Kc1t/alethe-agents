use super::*;

#[test]
fn frontmatter_reads_plain_quoted_and_folded_values() {
    let front = "name: motion\ndescription: \"Creates motion graphics\"\nlicense: MIT";
    let fields = parse_frontmatter(front);
    assert_eq!(fields.get("name").map(String::as_str), Some("motion"));
    assert_eq!(
        fields.get("description").map(String::as_str),
        Some("Creates motion graphics")
    );
    assert_eq!(fields.get("license").map(String::as_str), Some("MIT"));
}

#[test]
fn frontmatter_joins_a_folded_block() {
    let front =
        "name: pptx\ndescription: >-\n  Use this skill any time\n  a .pptx file is involved.\n";
    let fields = parse_frontmatter(front);
    assert_eq!(
        fields.get("description").map(String::as_str),
        Some("Use this skill any time a .pptx file is involved.")
    );
}

#[test]
fn frontmatter_keeps_a_nested_map_as_its_indented_text() {
    let front = "name: imagegen\nmetadata:\n  short-description: Generates images\n";
    let fields = parse_frontmatter(front);
    assert_eq!(
        fields.get("metadata").map(String::as_str),
        Some("short-description: Generates images")
    );
}

#[test]
fn split_frontmatter_separates_body_and_tolerates_its_absence() {
    let (front, body) = split_frontmatter("---\nname: a\n---\n\n# Title\ntext\n");
    assert_eq!(front, "name: a");
    assert!(body.starts_with("# Title"));

    let (front, body) = split_frontmatter("# Just a body\n");
    assert!(front.is_empty());
    assert_eq!(body, "# Just a body\n");
}

#[test]
fn a_crafted_name_cannot_escape_the_root() {
    assert_eq!(validate_name("../../etc").unwrap_err(), "invalid_name");
    assert_eq!(validate_name("a/b").unwrap_err(), "invalid_name");
    assert_eq!(validate_name("..").unwrap_err(), "invalid_name");
    assert_eq!(validate_name("   ").unwrap_err(), "invalid_name");
    assert!(validate_name("promo-film").is_ok());
}

#[test]
fn display_path_drops_the_windows_verbatim_prefix() {
    assert_eq!(
        display_path(Path::new(r"\\?\C:\Users\x\.agents\skills\brand")),
        r"C:\Users\x\.agents\skills\brand"
    );
}

#[test]
fn scanning_returns_one_snapshot_per_root_without_panicking() {
    let snapshots = scan_inner();
    assert_eq!(snapshots.len(), ROOTS.len());
    for snapshot in &snapshots {
        if !snapshot.exists {
            assert!(snapshot.skills.is_empty());
        }
        for skill in &snapshot.skills {
            assert!(!skill.name.is_empty());
            assert_eq!(skill.agent, snapshot.agent);
        }
    }
}

fn temp_home(label: &str) -> PathBuf {
    let suffix = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_nanos();
    let home = std::env::temp_dir().join(format!("alethe-skills-{label}-{suffix}"));
    fs::create_dir_all(&home).unwrap();
    home
}

fn both() -> Vec<String> {
    vec!["claude".to_string(), "codex".to_string()]
}

fn states(agents: &[BundledSkillAgent]) -> Vec<&str> {
    agents.iter().map(|agent| agent.state.as_str()).collect()
}

#[test]
fn every_bundled_skill_is_a_valid_skill_file() {
    for skill in &BUNDLED_SKILLS {
        assert!(validate_name(skill.name).is_ok());
        let (front, body) = split_frontmatter(skill.entrypoint());
        let fields = parse_frontmatter(&front);
        assert_eq!(fields.get("name").map(String::as_str), Some(skill.name));
        assert!(!fields.get("description").unwrap().is_empty());
        assert_eq!(
            fields.get("metadata").map(String::as_str),
            Some(format!("version: \"{}\"", skill.version).as_str()),
            "run npm run skill:sync so the bundled version matches the skill"
        );
        assert!(!body.trim().is_empty());
        let mut paths = std::collections::BTreeSet::new();
        for file in skill.files {
            assert!(bundled_relative_path(file.path).is_ok(), "{}", file.path);
            assert!(paths.insert(file.path), "duplicate file {}", file.path);
            assert!(!file.content.trim().is_empty(), "empty file {}", file.path);
        }
        for agent in skill.agents {
            assert!(root_for(agent).is_some(), "{agent} has no root");
        }
    }
}

#[test]
fn a_bundled_skill_installs_for_each_agent_and_reinstalls_cleanly() {
    let home = temp_home("install");
    let root_of = |agent: &str| Some(home.join(agent));
    let skill = &BUNDLED_SKILLS[0];

    assert_eq!(
        states(&catalog_inner(&root_of)[0].agents),
        ["available", "available"]
    );

    let report = install_bundled_inner(skill.name, &both(), &root_of).unwrap();
    assert_eq!(states(&report), ["installed", "installed"]);
    for agent in ["claude", "codex"] {
        let dir = home.join(agent).join(skill.name);
        for file in skill.files {
            assert_eq!(
                fs::read_to_string(dir.join(file.path)).unwrap(),
                file.content
            );
        }
        assert_eq!(sidecar_version(&dir), Some(skill.version));
        assert_eq!(sidecar_files(&dir).len(), skill.files.len());
        let summary = summarize(agent, &home.join(agent), &dir, false).unwrap();
        assert!(summary.from_alethe);
        assert!(!summary.bundled);
    }

    let again = install_bundled_inner(skill.name, &both(), &root_of).unwrap();
    assert_eq!(states(&again), ["installed", "installed"]);
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn an_older_install_updates_and_a_newer_one_is_left_alone() {
    let home = temp_home("versions");
    let root_of = |agent: &str| Some(home.join(agent));
    let skill = &BUNDLED_SKILLS[0];

    let old = home.join("claude").join(skill.name);
    fs::create_dir_all(old.join("references")).unwrap();
    fs::write(old.join(SKILL_FILE), "old body").unwrap();
    fs::write(old.join("references/obsolete.md"), "old managed file").unwrap();
    fs::write(old.join("personal-notes.md"), "user file").unwrap();
    fs::write(
        old.join(ALETHE_SIDECAR),
        r#"{"version":0,"files":["SKILL.md","references/obsolete.md"]}"#,
    )
    .unwrap();

    let future = home.join("codex").join(skill.name);
    fs::create_dir_all(&future).unwrap();
    fs::write(future.join(SKILL_FILE), "future body").unwrap();
    fs::write(future.join(ALETHE_SIDECAR), r#"{"version":999}"#).unwrap();

    assert_eq!(
        states(&catalog_inner(&root_of)[0].agents),
        ["update", "installed"]
    );
    install_bundled_inner(skill.name, &both(), &root_of).unwrap();

    assert_eq!(
        fs::read_to_string(old.join(SKILL_FILE)).unwrap(),
        skill.entrypoint()
    );
    assert!(!old.join("references/obsolete.md").exists());
    assert_eq!(
        fs::read_to_string(old.join("personal-notes.md")).unwrap(),
        "user file"
    );
    assert_eq!(
        fs::read_to_string(future.join(SKILL_FILE)).unwrap(),
        "future body"
    );
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn a_legacy_single_file_install_upgrades_to_the_full_package() {
    let home = temp_home("legacy-package");
    let root_of = |agent: &str| Some(home.join(agent));
    let skill = &BUNDLED_SKILLS[0];
    let installed = home.join("codex").join(skill.name);
    fs::create_dir_all(&installed).unwrap();
    fs::write(installed.join(SKILL_FILE), "version two").unwrap();
    fs::write(installed.join(ALETHE_SIDECAR), r#"{"version":2}"#).unwrap();

    let report = install_bundled_inner(skill.name, &["codex".to_string()], &root_of).unwrap();

    assert_eq!(states(&report), ["installed"]);
    for file in skill.files {
        assert_eq!(
            fs::read_to_string(installed.join(file.path)).unwrap(),
            file.content
        );
    }
    assert_eq!(sidecar_files(&installed).len(), skill.files.len());
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn a_skill_alethe_did_not_create_is_never_overwritten() {
    let home = temp_home("conflict");
    let root_of = |agent: &str| Some(home.join(agent));
    let skill = &BUNDLED_SKILLS[0];

    let theirs = home.join("claude").join(skill.name);
    fs::create_dir_all(&theirs).unwrap();
    fs::write(theirs.join(SKILL_FILE), "user skill").unwrap();

    let report = install_bundled_inner(skill.name, &both(), &root_of).unwrap();
    assert_eq!(states(&report), ["conflict", "installed"]);
    assert_eq!(
        fs::read_to_string(theirs.join(SKILL_FILE)).unwrap(),
        "user skill"
    );
    fs::remove_dir_all(home).unwrap();
}

#[cfg(unix)]
#[test]
fn an_update_never_writes_through_a_nested_link() {
    use std::os::unix::fs::symlink;

    let home = temp_home("nested-link");
    let outside = temp_home("nested-link-outside");
    let root_of = |agent: &str| Some(home.join(agent));
    let skill = &BUNDLED_SKILLS[0];
    let installed = home.join("claude").join(skill.name);
    fs::create_dir_all(&installed).unwrap();
    fs::write(installed.join(SKILL_FILE), "old body").unwrap();
    fs::write(installed.join(ALETHE_SIDECAR), r#"{"version":0}"#).unwrap();
    symlink(&outside, installed.join("references")).unwrap();

    let report = install_bundled_inner(skill.name, &["claude".to_string()], &root_of).unwrap();
    let error = report[0]
        .error
        .clone()
        .expect("the nested link must be refused");

    assert!(error.starts_with("managed_path_conflict:"), "{error}");
    assert_eq!(
        fs::read_to_string(installed.join(SKILL_FILE)).unwrap(),
        "old body"
    );
    assert!(fs::read_dir(&outside).unwrap().next().is_none());
    fs::remove_dir_all(home).unwrap();
    fs::remove_dir_all(outside).unwrap();
}

#[test]
fn installing_rejects_unknown_skills_and_agents() {
    let home = temp_home("reject");
    let root_of = |agent: &str| Some(home.join(agent));
    assert_eq!(
        install_bundled_inner("nope", &both(), &root_of).unwrap_err(),
        "not_found"
    );
    assert_eq!(
        install_bundled_inner(BUNDLED_SKILLS[0].name, &["opencode".to_string()], &root_of)
            .unwrap_err(),
        "unknown_agent:opencode"
    );
    assert!(fs::read_dir(&home).unwrap().next().is_none());
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn installing_replaces_an_alethe_copy_under_an_earlier_name() {
    let home = temp_home("legacy-name");
    let root_of = |agent: &str| Some(home.join(agent));
    let skill = &BUNDLED_SKILLS[0];
    let legacy = home.join("claude").join(skill.legacy_names[0]);
    fs::create_dir_all(legacy.join("references")).unwrap();
    fs::write(legacy.join(SKILL_FILE), "old").unwrap();
    fs::write(legacy.join("references/routing.md"), "old").unwrap();
    fs::write(
        legacy.join(ALETHE_SIDECAR),
        r#"{"version":12,"files":["SKILL.md","references/routing.md"]}"#,
    )
    .unwrap();
    let theirs = home.join("codex").join(skill.legacy_names[0]);
    fs::create_dir_all(&theirs).unwrap();
    fs::write(theirs.join(SKILL_FILE), "user copy").unwrap();

    let report = install_bundled_inner(skill.name, &both(), &root_of).unwrap();

    assert_eq!(states(&report), ["installed", "installed"]);
    assert!(report.iter().all(|agent| agent.error.is_none()));
    assert!(!legacy.exists());
    assert_eq!(
        fs::read_to_string(theirs.join(SKILL_FILE)).unwrap(),
        "user copy"
    );
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn a_project_install_goes_where_each_agent_reads_repository_skills() {
    let project = temp_home("project");
    let skill = &BUNDLED_SKILLS[0];
    let raw = project.to_string_lossy().to_string();

    let report = with_roots(Some(raw.clone()), |roots| {
        install_bundled_inner(skill.name, &both(), roots)
    })
    .unwrap();

    assert_eq!(states(&report), ["installed", "installed"]);
    let claude = project.join(".claude").join("skills").join(skill.name);
    let codex = project.join(".agents").join("skills").join(skill.name);
    assert_eq!(
        fs::read_to_string(claude.join(SKILL_FILE)).unwrap(),
        skill.entrypoint()
    );
    assert_eq!(sidecar_version(&codex), Some(skill.version));
    fs::write(codex.join("notes.md"), "mine").unwrap();

    let removed = with_roots(Some(raw), |roots| {
        remove_bundled_inner(skill.name, &both(), roots)
    })
    .unwrap();
    assert_eq!(states(&removed), ["available", "conflict"]);
    assert!(!claude.exists());
    assert_eq!(fs::read_to_string(codex.join("notes.md")).unwrap(), "mine");
    assert!(!codex.join(SKILL_FILE).exists());
    assert_eq!(
        with_roots(Some("relative/path".to_string()), |roots| Ok(
            catalog_inner(roots)
        ))
        .unwrap_err(),
        "invalid_project"
    );
    fs::remove_dir_all(project).unwrap();
}

#[test]
fn an_empty_folder_left_by_a_failed_install_is_available() {
    let home = temp_home("empty");
    let root_of = |agent: &str| Some(home.join(agent));
    let skill = &BUNDLED_SKILLS[0];
    fs::create_dir_all(home.join("claude").join(skill.name)).unwrap();
    assert_eq!(
        states(&catalog_inner(&root_of)[0].agents),
        ["available", "available"]
    );
    let report = install_bundled_inner(skill.name, &["claude".to_string()], &root_of).unwrap();
    assert_eq!(states(&report), ["installed"]);
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn a_codex_system_skill_cannot_be_uninstalled() {
    let home = temp_home("system");
    let system = home
        .join(".codex")
        .join("skills")
        .join(".system")
        .join("imagegen");
    fs::create_dir_all(&system).unwrap();
    fs::write(system.join(SKILL_FILE), "---\nname: imagegen\n---\nbody").unwrap();
    std::env::set_var("ALETHE_MCP_HOME", &home);
    let result = uninstall_inner("codex".to_string(), "imagegen".to_string());
    std::env::remove_var("ALETHE_MCP_HOME");
    assert_eq!(result.unwrap_err(), "bundled_skill");
    assert!(system.join(SKILL_FILE).exists());
    fs::remove_dir_all(home).unwrap();
}

#[test]
fn every_root_resolves_to_a_path() {
    for (agent, _) in ROOTS {
        assert!(root_for(agent).is_some(), "{agent} has no root");
    }
    assert!(root_for("nonsense").is_none());
}
