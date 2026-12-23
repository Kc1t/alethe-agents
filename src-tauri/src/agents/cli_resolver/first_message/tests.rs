use super::*;

const NPM_CMD: &str = r#"@ECHO off
GOTO start
:find_dp0
SET dp0=%~dp0
EXIT /b
:start
SETLOCAL
CALL :find_dp0

IF EXIST "%dp0%\node.exe" (
  SET "_prog=%dp0%\node.exe"
) ELSE (
  SET "_prog=node"
  SET PATHEXT=%PATHEXT:;.JS;=;%
)

endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & "%_prog%"  "%dp0%\node_modules\@openai\codex\bin\codex.js" %*
"#;

/// What would run something, end an argument or change the text in one shell or another.
const NASTY: &str =
    "Fix \"it\" & don't | stop > here\r\nrun `id` or $(id) or \\' or \\\" %PATH% ^& calc.exe ; é\n";

/// A folder with files in it that goes away with the test.
struct Launchers(PathBuf);

impl Launchers {
    fn new() -> Self {
        let folder = std::env::temp_dir().join(format!("alethe-shim-{}", nanoid::nanoid!(12)));
        std::fs::create_dir_all(&folder).expect("folder");
        Self(folder)
    }

    fn write(&self, name: &str, text: &str) -> PathBuf {
        let path = name
            .split('/')
            .fold(self.0.clone(), |path, part| path.join(part));
        std::fs::create_dir_all(path.parent().expect("parent")).expect("folder");
        std::fs::write(&path, text).expect("file");
        path
    }
}

impl Drop for Launchers {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

#[test]
fn finds_what_a_launcher_runs() {
    let target = |text: &str| shim_target(text);
    assert_eq!(
        target(NPM_CMD).as_deref(),
        Some(r"node_modules\@openai\codex\bin\codex.js")
    );
    assert_eq!(
        target(r#""%dp0%\node_modules\@anthropic-ai\claude-code\bin\claude.exe"   %*"#).as_deref(),
        Some(r"node_modules\@anthropic-ai\claude-code\bin\claude.exe")
    );
    let pnpm = r#"@IF EXIST "%~dp0\node.exe" ("%~dp0\node.exe" "%~dp0\..\codex\bin\codex.js" %*)"#;
    assert_eq!(target(pnpm).as_deref(), Some(r"..\codex\bin\codex.js"));
    let powershell =
        r#"& "$basedir/node$exe"  "$basedir/node_modules/@openai/codex/bin/codex.js" $args"#;
    assert_eq!(
        target(powershell).as_deref(),
        Some("node_modules/@openai/codex/bin/codex.js")
    );
    assert_eq!(target("@echo off\r\nclaude-real %*"), None);
}

#[test]
fn a_launcher_script_is_replaced_by_the_program_it_runs() {
    let files = Launchers::new();
    let shim = files.write("codex.cmd", NPM_CMD);
    let script = files.write("node_modules/@openai/codex/bin/codex.js", "");
    let elsewhere = files.write("elsewhere/node.exe", "");
    assert_eq!(
        without_shim(&shim, || Some(elsewhere.clone())),
        Ok((elsewhere, Some(script.clone())))
    );
    let beside = files.write("node.exe", "");
    assert_eq!(without_shim(&shim, || None), Ok((beside, Some(script))));

    let claude = files.write("claude-code/bin/claude.exe", "");
    let shim = files.write("claude.cmd", r#""%dp0%\claude-code\bin\claude.exe"   %*"#);
    assert_eq!(without_shim(&shim, || None), Ok((claude.clone(), None)));
    assert_eq!(without_shim(&claude, || None), Ok((claude, None)));
}

/// Any of these would let `cmd.exe` read the message.
#[test]
fn never_starts_anything_but_a_program() {
    let files = Launchers::new();
    let refused = |launcher: &Path, node: Option<PathBuf>| {
        without_shim(launcher, || node.clone())
            .expect_err("refused")
            .contains("cannot take a first message")
    };
    assert!(refused(Path::new("claude"), None));
    assert!(refused(Path::new("claude.exe"), None));
    assert!(refused(&files.0.join("claude.exe"), None));
    assert!(refused(&files.write("wrapper.cmd", "claude-real %*"), None));
    assert!(refused(&files.write("claude", "#!/bin/sh"), None));
    assert!(refused(&files.write("missing.cmd", NPM_CMD), None));

    files.write("node_modules/@openai/codex/bin/codex.js", "");
    let shim = files.write("codex.cmd", NPM_CMD);
    assert!(refused(&shim, None));
    assert!(refused(&shim, Some(files.write("elsewhere/node.cmd", ""))));
}

#[test]
fn refuses_what_does_not_fit_a_windows_command_line() {
    let fits = |text: &str| require_fitting(["claude.exe", "--", text].into_iter()).is_ok();
    assert!(fits(&"a".repeat(32_000)));
    assert!(!fits(&"a".repeat(33_000)));
    // Quoting doubles these.
    assert!(!fits(&"\"".repeat(17_000)));
    assert!(!fits(&"\\".repeat(17_000)));
}

/// Runs the line with a program that prints its arguments, and with the variable it reads.
#[cfg(unix)]
fn printed(program: &str, arguments: &[String], message: &str) -> String {
    let output = crate::process::child_env::command(program)
        .args(arguments)
        .env(MESSAGE_VARIABLE, message)
        .output()
        .expect("run");
    String::from_utf8_lossy(&output.stdout).into_owned()
}

fn arguments_of(builder: &CommandBuilder) -> Vec<String> {
    builder
        .get_argv()
        .iter()
        .map(|part| part.to_string_lossy().into_owned())
        .collect()
}

#[cfg(unix)]
#[test]
fn the_message_arrives_as_one_unchanged_argument() {
    let extra_args = ["<%s>\\n".to_string(), "it's".to_string()];
    let builder =
        command_builder_with_message("printf", None, &extra_args, NASTY).expect("builder");
    let argv = arguments_of(&builder);
    assert!(!argv.concat().contains("calc.exe"));
    assert_eq!(
        printed(&argv[0], &argv[1..], NASTY),
        format!("<it's>\n<-->\n<{NASTY}>\n")
    );
}

#[test]
fn inside_wsl_the_message_never_meets_a_command_line() {
    let target = WslPath {
        distro: "Ubuntu".into(),
        linux_path: "/work".into(),
    };
    let env = HashMap::from([("ALETHE_PLANNER".to_string(), "p1".to_string())]);
    let extra_args = ["--model".to_string(), "opus".to_string()];
    let builder =
        wsl_command_builder_with_message(&target, "claude", &extra_args, NASTY, Some(&env))
            .expect("builder");
    let argv = arguments_of(&builder);
    assert_eq!(argv[..4], ["wsl.exe", "-d", "Ubuntu", "-e"]);
    assert_eq!(
        argv.last().map(String::as_str),
        Some("exec env -u ALETHE_FIRST_MESSAGE 'claude' '--model' 'opus' -- \"$ALETHE_FIRST_MESSAGE\"")
    );
    let value = |name: &str| builder.get_env(name).map(|value| value.to_string_lossy());
    assert_eq!(value(MESSAGE_VARIABLE).as_deref(), Some(NASTY));
    let crossing = value("WSLENV").expect("WSLENV").into_owned();
    for name in [MESSAGE_VARIABLE, "ALETHE_PLANNER"] {
        assert!(crossing.split(':').any(|entry| entry == name), "{crossing}");
    }
    let too_long = "a".repeat(33_000);
    assert!(wsl_command_builder_with_message(&target, "claude", &[], &too_long, None).is_err());
}

#[cfg(windows)]
#[test]
fn on_windows_the_agents_own_program_gets_the_message() {
    let files = Launchers::new();
    let shim = files.write("codex.cmd", NPM_CMD);
    let script = files.write("node_modules/@openai/codex/bin/codex.js", "");
    let node = files.write("node.exe", "");
    let launcher = shim.to_string_lossy();
    let builder = command_builder_with_message("codex", Some(&launcher), &["resume".into()], NASTY)
        .expect("builder");
    let argv = arguments_of(&builder);
    assert_eq!(argv[0], node.to_string_lossy());
    assert_eq!(argv[1], script.to_string_lossy());
    assert_eq!(argv[2..], ["resume", "--", NASTY]);
    assert!(command_builder_with_message("codex", None, &[], NASTY).is_err());
}
