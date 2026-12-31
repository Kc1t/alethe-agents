use super::*;

fn scratch(label: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("alethe-freeway-{label}-{}", nanoid::nanoid!(8)));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn combo(id: &str, name: &str) -> FreewayCombo {
    FreewayCombo {
        id: id.into(),
        name: name.into(),
        order: vec![
            "opencode/hy4-flash-free".into(),
            "kilo/kilo-auto/free".into(),
        ],
        strict: true,
        wait: Some(30),
    }
}

fn config(model: Option<&str>) -> FreewayConfig {
    FreewayConfig {
        model: model.map(ToOwned::to_owned),
        combos: vec![
            combo("recommended", "Recomendado"),
            combo("work", "Só \"trabalho\" 组合"),
        ],
        active: Some("work".into()),
        state_path: None,
    }
}

#[test]
fn turning_on_writes_one_managed_file_with_the_choice() {
    let dir = scratch("on");
    let path = dir.join("plugin").join(PLUGIN_FILE_NAME);
    let wanted = config(Some("opencode/deepseek-v4.1-flash-free"));

    enable_at(&path, &wanted).unwrap();

    let source = std::fs::read_to_string(&path).unwrap();
    assert!(is_managed(&source));
    assert_eq!(read_config(&source), wanted);
    let entries = std::fs::read_dir(dir.join("plugin")).unwrap().count();
    assert_eq!(entries, 1, "nothing else is left in OpenCode's folder");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn turning_off_removes_the_file_and_can_be_repeated() {
    let dir = scratch("off");
    let path = dir.join(PLUGIN_FILE_NAME);
    enable_at(&path, &config(None)).unwrap();

    disable_at(&path).unwrap();
    disable_at(&path).unwrap();

    assert!(!path.exists());
    assert!(!status_at(&path, || None).unwrap().enabled);
    assert!(in_use_at(&path).unwrap().is_none());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_file_someone_else_wrote_is_never_touched() {
    let dir = scratch("foreign");
    let path = dir.join(PLUGIN_FILE_NAME);
    std::fs::write(&path, "export default {}\n").unwrap();

    let expected = Err("freeway_file_not_managed".to_string());
    assert_eq!(enable_at(&path, &config(None)), expected);
    assert_eq!(disable_at(&path), expected);
    assert_eq!(
        std::fs::read_to_string(&path).unwrap(),
        "export default {}\n"
    );
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_model_name_cannot_carry_code_into_the_file() {
    let dir = scratch("inject");
    let path = dir.join(PLUGIN_FILE_NAME);
    for bad in [
        "",
        "sem-barra",
        "/x",
        "x/",
        "a/b\n;process.exit()",
        "a/\"b",
        "a/b c",
    ] {
        let result = enable_at(&path, &config(Some(bad)));
        assert_eq!(result, Err("freeway_invalid_model".to_string()), "{bad:?}");
    }
    let long = format!("a/{}", "b".repeat(MAX_MODEL_LEN));
    assert!(enable_at(&path, &config(Some(&long))).is_err());
    assert!(!path.exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn a_combo_needs_a_plain_id_a_short_name_and_to_be_known_when_active() {
    let dir = scratch("combo");
    let path = dir.join(PLUGIN_FILE_NAME);
    let refused = |combos: Vec<FreewayCombo>, active: Option<&str>| {
        let wanted = FreewayConfig {
            combos,
            active: active.map(ToOwned::to_owned),
            ..config(None)
        };
        let expected = Err("freeway_invalid_combo".to_string());
        assert_eq!(enable_at(&path, &wanted), expected, "{wanted:?}");
    };

    let long = "b".repeat(MAX_COMBO_NAME_LEN + 1);
    for (id, name) in [
        ("", "Work"),
        ("My Work", "Work"),
        ("a/b", "Work"),
        (long.as_str(), "Work"),
        ("work", " "),
        ("work", "two\nlines"),
        ("work", long.as_str()),
    ] {
        refused(vec![combo(id, name)], None);
    }
    refused(vec![combo("work", "Work")], Some("gone"));
    refused(vec![combo("work", "Work"); MAX_COMBOS + 1], None);
    assert!(!path.exists());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn the_wait_of_a_combo_is_kept_when_it_makes_sense() {
    let dir = scratch("wait");
    let path = dir.join(PLUGIN_FILE_NAME);
    let with = |wait| FreewayConfig {
        combos: vec![FreewayCombo {
            wait,
            ..combo("work", "Work")
        }],
        ..config(None)
    };
    for wait in [0, 4, 601] {
        let expected = Err("freeway_invalid_combo".to_string());
        assert_eq!(enable_at(&path, &with(Some(wait))), expected, "{wait}");
    }
    enable_at(&path, &with(Some(15))).unwrap();
    let source = std::fs::read_to_string(&path).unwrap();
    assert_eq!(read_config(&source), with(Some(15)));

    // The plugin goes by its own limits when there is no key at all.
    enable_at(&path, &with(None)).unwrap();
    let source = std::fs::read_to_string(&path).unwrap();
    let config_line = source.lines().find(|line| line.starts_with(CONFIG_PREFIX));
    assert!(!config_line.unwrap().contains("wait"));
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn an_older_file_is_updated_without_losing_the_choice() {
    let dir = scratch("upgrade");
    let path = dir.join(PLUGIN_FILE_NAME);
    let kept = config(Some("kilo/kilo-auto/free"));
    let line = serde_json::to_string(&kept).unwrap();
    std::fs::write(
        &path,
        format!("// alethe-freeway: v0\n{CONFIG_PREFIX}{line}\nold()\n"),
    )
    .unwrap();

    let old = read_managed(&path).unwrap().unwrap();
    enable_at(&path, &read_config(&old)).unwrap();

    let source = std::fs::read_to_string(&path).unwrap();
    assert_eq!(source, render(&kept).unwrap());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn status_passes_on_what_the_opencode_side_reported() {
    let dir = scratch("state");
    let path = dir.join(PLUGIN_FILE_NAME);
    let state_path = dir.join("state.json");
    std::fs::write(&state_path, r#"{"current":"kilo/kilo-auto/free"}"#).unwrap();
    let wanted = FreewayConfig {
        state_path: Some(state_path.clone()),
        ..config(None)
    };
    enable_at(&path, &wanted).unwrap();

    let status = status_at(&path, || panic!("no process while it is on")).unwrap();
    assert!(status.enabled);
    assert_eq!(status.opencode, OpencodeSupport::Ready);
    assert_eq!(status.combos, wanted.combos);
    assert_eq!(status.active, wanted.active);
    assert_eq!(status.state.unwrap()["current"], "kilo/kilo-auto/free");
    let in_use = in_use_at(&path).unwrap().unwrap();
    assert_eq!(in_use.combos, wanted.combos);

    std::fs::write(&state_path, "{half").unwrap();
    assert_eq!(status_at(&path, || None).unwrap().state, None);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn opencode_1_is_refused_and_an_unreadable_version_is_not() {
    assert_eq!(support_for(None), OpencodeSupport::Missing);
    assert_eq!(support_for(Some("1.19.6")), OpencodeSupport::Outdated);
    assert_eq!(support_for(Some("2.2.7")), OpencodeSupport::Ready);
    assert_eq!(support_for(Some("dev")), OpencodeSupport::Ready);
}

#[test]
fn the_asset_has_exactly_one_config_line() {
    let lines = PLUGIN_SOURCE
        .lines()
        .filter(|line| line.starts_with(CONFIG_PREFIX));
    assert_eq!(lines.count(), 1);
    assert_eq!(read_config(PLUGIN_SOURCE), FreewayConfig::default());
}
