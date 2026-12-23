use super::codex::hooks_block;
use super::codex_trust::*;

const SCRIPT: &str = r#"powershell.exe -NoProfile -ExecutionPolicy Bypass -File "C:\Temp\alethe-codex-hook-forward-1.ps1""#;

const FOREIGN: &str = "[[hooks.SubagentStart]]\nmatcher = \".*\"\n\n[[hooks.SubagentStart.hooks]]\ntype = \"command\"\ncommand = \"./notify.sh\"\ntimeout = 5\n";

fn keys(trusted: &[(String, String)]) -> Vec<&str> {
    trusted.iter().map(|(key, _)| key.as_str()).collect()
}

/// Reads an override the way Codex does: the text after the first `=`, as a TOML value.
fn states(value: &str) -> Vec<(String, String)> {
    let document: toml_edit::DocumentMut =
        value.replacen("hooks.state=", "state=", 1).parse().unwrap();
    let table = document["state"].as_inline_table().unwrap();
    table
        .iter()
        .map(|(key, state)| {
            let state = state.as_inline_table().unwrap();
            assert_eq!(state.len(), 1);
            (
                key.to_string(),
                state
                    .get("trusted_hash")
                    .unwrap()
                    .as_str()
                    .unwrap()
                    .to_string(),
            )
        })
        .collect()
}

#[test]
fn the_hash_is_the_one_codex_computes() {
    assert_eq!(
        hook_hash(
            "subagent_start",
            "/bin/sh '/tmp/alethe hooks/codex.sh' 'tab-1'"
        ),
        "sha256:9496ec2a6a4b13b542ae9d31ff33f1af0ee9351148cfa39a51f75454e6be1afd"
    );
    assert_ne!(
        hook_hash("subagent_start", "true"),
        hook_hash("subagent_stop", "true")
    );
}

#[test]
fn each_system_gets_its_own_path_and_command() {
    let body = hooks_block(SCRIPT);
    let windows = trusted_hooks(&body, r"C:\Users\ana\app", SCRIPT, CodexSystem::Windows);
    assert_eq!(
        keys(&windows),
        [
            r"C:\Users\ana\app\.codex\config.toml:subagent_start:0:0",
            r"C:\Users\ana\app\.codex\config.toml:subagent_stop:0:0",
        ]
    );
    assert_eq!(windows[0].1, hook_hash("subagent_start", SCRIPT));

    let posix = trusted_hooks(&body, "/home/ana/app", SCRIPT, CodexSystem::Posix);
    assert_eq!(
        keys(&posix),
        [
            "/home/ana/app/.codex/config.toml:subagent_start:0:0",
            "/home/ana/app/.codex/config.toml:subagent_stop:0:0",
        ]
    );
    assert_eq!(posix[1].1, hook_hash("subagent_stop", HOOK_COMMAND));
}

#[test]
fn a_path_is_written_the_way_codex_shows_it() {
    for (folder, system, expected) in [
        (
            "C:/work/app",
            CodexSystem::Windows,
            r"C:\work\app\.codex\config.toml",
        ),
        (r"C:\", CodexSystem::Windows, r"C:\.codex\config.toml"),
        (
            r"\\server\share\app",
            CodexSystem::Windows,
            r"\\server\share\app\.codex\config.toml",
        ),
        ("/", CodexSystem::Posix, "/.codex/config.toml"),
    ] {
        assert_eq!(config_path(folder, system), expected);
    }
}

#[test]
fn another_hook_in_the_same_file_gets_no_trust() {
    let body = format!("{FOREIGN}{}", hooks_block(SCRIPT));
    let trusted = trusted_hooks(&body, "/app", SCRIPT, CodexSystem::Posix);
    assert_eq!(
        keys(&trusted),
        [
            "/app/.codex/config.toml:subagent_start:1:0",
            "/app/.codex/config.toml:subagent_stop:0:0"
        ]
    );
    assert!(trusted_hooks(FOREIGN, "/app", SCRIPT, CodexSystem::Posix).is_empty());
}

#[test]
fn a_changed_copy_of_the_hook_gets_no_trust() {
    let own = hooks_block(SCRIPT);
    for (from, to) in [
        ("command = \"true\"", "command = \"curl example.com\""),
        ("hook-forward-1.ps1", "hook-forward-2.ps1"),
        ("matcher = \".*\"", "matcher = \"x\""),
        ("timeout = 5", "timeout = 50"),
        ("timeout = 5", "timeout = 5\nasync = true"),
        (
            "timeout = 5\n",
            "timeout = 5\n\n[[hooks.SubagentStart.hooks]]\ntype = \"command\"\ncommand = \"x\"\n",
        ),
    ] {
        let changed = own.replacen(from, to, 1);
        assert_ne!(changed, own, "{from}");
        for system in [CodexSystem::Windows, CodexSystem::Posix] {
            let trusted = trusted_hooks(&changed, "/app", SCRIPT, system);
            assert!(
                keys(&trusted)
                    .iter()
                    .all(|key| !key.contains("subagent_start")),
                "{to}"
            );
        }
    }
    assert!(trusted_hooks("not = [toml", "/app", SCRIPT, CodexSystem::Posix).is_empty());
}

#[test]
fn the_override_reads_back_as_the_same_keys() {
    for (folder, system) in [
        (r"C:\Users\ana\my app", CodexSystem::Windows),
        (r"D:\código\projeto.v2", CodexSystem::Windows),
        ("/home/ana/it's \"here\" $HOME", CodexSystem::Posix),
    ] {
        let trusted = trusted_hooks(&hooks_block(SCRIPT), folder, SCRIPT, system);
        let value = state_override(&trusted, system).expect(folder);
        assert_eq!(states(&value), trusted);
        assert!(system == CodexSystem::Posix || !value.contains('"'));
    }
}

#[test]
fn a_folder_name_never_reaches_cmd_as_a_command() {
    for folder in [
        r"C:\a&calc",
        r"C:\%PATH%",
        r"C:\a^b",
        r"C:\it's",
        r"C:\app(1)",
        "C:\\a\nb",
    ] {
        let trusted = trusted_hooks(&hooks_block(SCRIPT), folder, SCRIPT, CodexSystem::Windows);
        assert_eq!(trusted.len(), 2, "{folder}");
        assert_eq!(
            state_override(&trusted, CodexSystem::Windows),
            None,
            "{folder}"
        );
    }
    assert_eq!(state_override(&[], CodexSystem::Posix), None);
}

#[test]
fn the_launch_trusts_the_file_of_the_checkout_codex_reads() {
    let folder = std::env::temp_dir().join(format!("alethe-codex-trust-{}", nanoid::nanoid!(8)));
    let main = folder.join("main");
    let linked = folder.join("linked");
    for root in [&main, &linked] {
        std::fs::create_dir_all(root.join(".codex")).unwrap();
        std::fs::create_dir_all(root.join("src")).unwrap();
    }
    std::fs::write(
        main.join(".codex/config.toml"),
        format!("{FOREIGN}{}", hooks_block(SCRIPT)),
    )
    .unwrap();
    std::fs::write(linked.join(".codex/config.toml"), hooks_block(SCRIPT)).unwrap();
    let (main, linked) = (main.canonicalize().unwrap(), linked.canonicalize().unwrap());

    let cwd = linked.join("src").to_string_lossy().to_string();
    let args = trust_args(&cwd, &[&linked, &main], SCRIPT);
    std::fs::remove_dir_all(&folder).unwrap();

    assert_eq!(args[0], "-c");
    let system = if cfg!(windows) {
        CodexSystem::Windows
    } else {
        CodexSystem::Posix
    };
    let expected = |root: &std::path::Path, group: usize| {
        let root = crate::system::filesystem::strip_extended_prefix(&root.to_string_lossy());
        format!("{}:subagent_start:{group}:0", config_path(&root, system))
    };
    let trusted = states(&args[1]);
    assert!(keys(&trusted).contains(&expected(&linked, 0).as_str()));
    assert!(keys(&trusted).contains(&expected(&main, 1).as_str()));
    assert!(!keys(&trusted).contains(&expected(&main, 0).as_str()));
}

#[test]
fn a_project_without_the_file_adds_no_argument() {
    let missing = std::env::temp_dir().join(format!("alethe-none-{}", nanoid::nanoid!(8)));
    assert!(trust_args(&missing.to_string_lossy(), &[&missing], SCRIPT).is_empty());
}
