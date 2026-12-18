use super::*;
use crate::system::wsl::tests::ubuntu;

fn argv(builder: &CommandBuilder) -> Vec<String> {
    builder
        .get_argv()
        .iter()
        .map(|arg| arg.to_string_lossy().to_string())
        .collect()
}

#[test]
fn a_shell_terminal_launches_the_plain_distro_login_shell() {
    let builder = command_builder_for_wsl(&ubuntu(), None, &[], None, None);
    assert_eq!(argv(&builder), vec!["wsl.exe", "-d", "Ubuntu"]);
}

#[test]
fn a_plain_wsl_terminal_opens_the_login_shell_of_its_distro() {
    for launcher in [
        "wsl.exe",
        "WSL.EXE",
        "wsl",
        r"C:\Windows\System32\wsl.exe",
        "C:/Windows/System32/WSL.EXE",
    ] {
        let builder = command_builder_for_wsl(&ubuntu(), Some(launcher), &[], None, None);
        assert_eq!(argv(&builder), vec!["wsl.exe", "-d", "Ubuntu"]);
    }
}

#[test]
fn an_unresolved_command_falls_back_to_the_distro_shell_with_quoted_args() {
    let extras = vec!["--resume".to_string(), "it's me".to_string()];
    let builder = command_builder_for_wsl(&ubuntu(), Some("claude"), &extras, None, None);
    assert_eq!(
        argv(&builder),
        vec![
            "wsl.exe",
            "-d",
            "Ubuntu",
            "-e",
            "/bin/sh",
            "-lc",
            r"exec 'claude' '--resume' 'it'\''s me'",
        ]
    );
}

#[test]
fn an_orchestrator_command_line_runs_through_the_distro_login_shell() {
    let builder = command_builder_for_wsl(&ubuntu(), None, &[], Some("  npm run dev  "), None);
    let shell = distro_login_shell("Ubuntu");
    let (program, flags) = posix_login_shell(&shell);
    assert_eq!(
        argv(&builder),
        vec![
            "wsl.exe",
            "-d",
            "Ubuntu",
            "-e",
            &program,
            flags,
            "npm run dev"
        ]
    );
}

#[test]
fn a_command_line_keeps_chained_commands_unquoted() {
    assert_eq!(
        command_line_args("/bin/bash", "npm i && npm run dev"),
        vec!["-e", "/bin/bash", "-lic", "npm i && npm run dev"]
    );
    // A login shell that is not POSIX (fish, nu) falls back to /bin/sh.
    assert_eq!(
        command_line_args("/usr/bin/fish", "make watch"),
        vec!["-e", "/bin/sh", "-lc", "make watch"]
    );
}

#[test]
fn a_blank_command_line_leaves_the_terminal_interactive() {
    let builder = command_builder_for_wsl(&ubuntu(), None, &[], Some("   "), None);
    assert_eq!(argv(&builder), vec!["wsl.exe", "-d", "Ubuntu"]);
}

#[test]
fn a_command_line_also_runs_when_the_launcher_is_wsl_itself() {
    let builder = command_builder_for_wsl(&ubuntu(), Some("wsl.exe"), &[], Some("npm start"), None);
    assert_eq!(argv(&builder).last().map(String::as_str), Some("npm start"));
}

/// The tests below mutate the process-wide `WSLENV`, so they must not run concurrently.
static ENV_LOCK: Mutex<()> = Mutex::new(());

fn wslenv_of(builder: &CommandBuilder) -> String {
    builder
        .get_env("WSLENV")
        .map(|raw| raw.to_string_lossy().to_string())
        .unwrap_or_default()
}

#[test]
fn never_names_path_shaped_variables_in_wslenv() {
    let _guard = ENV_LOCK.lock().unwrap();
    std::env::set_var("WSLENV", "");
    let mut env = HashMap::new();
    for key in ["PATH", "HOME", "TMP", "TEMP"] {
        env.insert(key.to_string(), format!("C:\\windows\\{key}"));
    }
    env.insert("ANTHROPIC_API_KEY".to_string(), "sk-test".to_string());

    let builder = command_builder_for_wsl(&ubuntu(), None, &[], None, Some(&env));
    let wslenv = wslenv_of(&builder);
    let names: Vec<&str> = wslenv.split(':').collect();

    assert!(names.contains(&"COLORTERM"));
    assert!(names.contains(&"ANTHROPIC_API_KEY"));
    for excluded in ["PATH", "HOME", "TMP", "TEMP", "WSLENV"] {
        assert!(!names.contains(&excluded), "{excluded} must not cross");
    }
    assert_eq!(
        builder
            .get_env("PATH")
            .map(|raw| raw.to_string_lossy().to_string()),
        Some(r"C:\windows\PATH".to_string())
    );
}

#[test]
fn filters_path_shaped_names_inherited_from_the_process_wslenv() {
    let _guard = ENV_LOCK.lock().unwrap();
    std::env::set_var("WSLENV", "KEEP:PATH:HOME");

    let builder = command_builder_for_wsl(&ubuntu(), None, &[], None, None);
    let wslenv = wslenv_of(&builder);
    let names: Vec<&str> = wslenv.split(':').collect();

    assert!(names.contains(&"KEEP"));
    assert!(!names.contains(&"PATH"));
    assert!(!names.contains(&"HOME"));
}

#[test]
fn filters_and_dedupes_wslenv_entries_that_carry_translation_flags() {
    let _guard = ENV_LOCK.lock().unwrap();
    std::env::set_var("WSLENV", "PATH/l:HOME/p:TERM/u:KEEP/w");

    let builder = command_builder_for_wsl(&ubuntu(), None, &[], None, None);
    let wslenv = wslenv_of(&builder);
    let names: Vec<&str> = wslenv.split(':').collect();

    for blocked in ["PATH/l", "HOME/p", "PATH", "HOME"] {
        assert!(!names.contains(&blocked), "{blocked} must not cross");
    }
    assert!(names.contains(&"KEEP/w"));
    // The inherited `TERM/u` would keep our own TERM from crossing, and naming TERM twice is
    // not a valid WSLENV either.
    assert!(names.contains(&"TERM"));
    assert_eq!(
        names.iter().filter(|name| name.starts_with("TERM")).count(),
        1
    );
}

#[test]
fn asks_wsl_exe_for_utf8_messages_in_the_terminal_environment() {
    let builder = command_builder_for_wsl(&ubuntu(), None, &[], None, None);
    assert_eq!(
        builder
            .get_env("WSL_UTF8")
            .map(|raw| raw.to_string_lossy().to_string()),
        Some("1".to_string())
    );
}

#[test]
fn exports_the_terminal_env_across_the_boundary_through_wslenv() {
    let _guard = ENV_LOCK.lock().unwrap();
    std::env::set_var("WSLENV", "EXISTING::EXISTING");
    let mut env = HashMap::new();
    env.insert("ALETHE_PANE".to_string(), "42".to_string());

    let builder = command_builder_for_wsl(&ubuntu(), None, &[], None, Some(&env));
    let value = |key: &str| {
        builder
            .get_env(key)
            .map(|raw| raw.to_string_lossy().to_string())
    };

    assert_eq!(value("TERM"), Some("xterm-256color".to_string()));
    assert_eq!(value("COLORTERM"), Some("truecolor".to_string()));
    assert_eq!(value("ALETHE_PANE"), Some("42".to_string()));
    assert_eq!(
        value("WSLENV"),
        Some("EXISTING:TERM:COLORTERM:ALETHE_PANE".to_string())
    );
}
