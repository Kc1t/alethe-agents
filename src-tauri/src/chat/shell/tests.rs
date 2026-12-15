use super::output::{clean_output, Captured};
use super::*;
use base64::Engine;

fn decode_powershell(args: &[String]) -> String {
    let encoded = args.last().expect("encoded command");
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(encoded)
        .expect("valid base64");
    let units: Vec<u16> = bytes
        .chunks_exact(2)
        .map(|pair| u16::from_le_bytes([pair[0], pair[1]]))
        .collect();
    String::from_utf16(&units).expect("valid UTF-16")
}

#[test]
fn posix_shells_get_the_command_after_dash_c() {
    assert_eq!(
        shell_invocation("/bin/zsh", "ls -la | head"),
        vec!["-c".to_string(), "ls -la | head".to_string()]
    );
}

#[test]
fn powershell_gets_an_encoded_script_that_keeps_quotes_and_the_exit_code() {
    let command = r#"Write-Output "it's ""quoted"""; git status"#;
    for shell in [
        "pwsh.exe",
        "powershell.exe",
        r"C:\Program Files\PowerShell\7\pwsh.exe",
    ] {
        let args = shell_invocation(shell, command);
        assert_eq!(
            args[..6],
            [
                "-NoLogo",
                "-NoProfile",
                "-NonInteractive",
                "-ExecutionPolicy",
                "Bypass",
                "-EncodedCommand"
            ]
        );
        let script = decode_powershell(&args);
        assert!(script.contains(command), "{script}");
        assert!(script.contains("exit $LASTEXITCODE"), "{script}");
        assert!(script.contains("[Console]::OutputEncoding = [Text.Encoding]::UTF8"));
    }
}

#[test]
fn clean_output_drops_colors_titles_and_progress_redraws() {
    let raw = "\u{1b}]0;title\u{7}\u{1b}[32mok\u{1b}[0m\r\n10%\r50%\r100%\nend  \n\n";
    assert_eq!(clean_output(raw), "ok\n100%\nend");
}

#[test]
fn clean_output_keeps_tabs_and_unicode() {
    assert_eq!(clean_output("a\tb\u{7}\ncafé ✓"), "a\tb\ncafé ✓");
}

#[test]
fn captured_output_keeps_the_last_bytes_from_a_whole_line() {
    let mut captured = Captured::new(16);
    for index in 0..10 {
        captured.push(format!("line {index}\n").as_bytes());
    }
    let (text, truncated) = captured.finish();
    assert!(truncated);
    assert_eq!(text, "line 8\nline 9");
}

#[test]
fn captured_output_under_the_limit_is_kept_whole() {
    let mut captured = Captured::new(OUTPUT_LIMIT);
    captured.push(b"hello\n");
    captured.push(b"world\n");
    assert_eq!(captured.finish(), ("hello\nworld".to_string(), false));
}

#[test]
fn empty_and_oversized_commands_and_missing_folders_are_refused() {
    let cwd = std::env::temp_dir();
    let cwd = cwd.to_string_lossy();
    let shell = cli_resolver::default_shell();
    let timeout = Duration::from_secs(5);
    assert_eq!(
        run_shell_blocking("t-empty", &cwd, "   ", &shell, timeout),
        Err("empty_command".to_string())
    );
    let long = "x".repeat(COMMAND_LIMIT + 1);
    assert_eq!(
        run_shell_blocking("t-long", &cwd, &long, &shell, timeout),
        Err("command_too_long".to_string())
    );
    assert_eq!(
        run_shell_blocking("t-dir", "/definitely/not/here", "echo hi", &shell, timeout),
        Err("directory_not_found".to_string())
    );
}

#[test]
fn cancelling_an_unknown_run_is_a_no_op() {
    assert_eq!(chat_shell_cancel("never-started".to_string()), Ok(()));
}

#[cfg(unix)]
mod unix {
    use super::*;

    fn run(run_id: &str, cwd: &str, command: &str, timeout: Duration) -> ChatShellResult {
        run_shell_blocking(run_id, cwd, command, "/bin/sh", timeout).expect("shell ran")
    }

    #[test]
    fn runs_in_the_folder_and_captures_both_pipes() {
        let dir = std::env::temp_dir().join(format!("alethe-chat-shell-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let cwd = dir.to_string_lossy().to_string();
        let result = run("t-pwd", &cwd, "pwd; echo oops >&2", Duration::from_secs(10));
        assert_eq!(result.exit_code, Some(0));
        assert!(
            result.output.contains("alethe-chat-shell-"),
            "{}",
            result.output
        );
        assert!(result.output.contains("oops"), "{}", result.output);
        assert!(!result.truncated && !result.timed_out && !result.cancelled);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn reports_the_exit_code() {
        let result = run(
            "t-exit",
            "/tmp",
            "echo before; exit 3",
            Duration::from_secs(10),
        );
        assert_eq!(result.exit_code, Some(3));
        assert_eq!(result.output, "before");
    }

    #[test]
    fn stops_a_command_that_runs_too_long() {
        let started = Instant::now();
        let result = run(
            "t-timeout",
            "/tmp",
            "echo start; sleep 30",
            Duration::from_millis(300),
        );
        assert!(result.timed_out);
        assert_eq!(result.exit_code, None);
        assert_eq!(result.output, "start");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[test]
    fn cancel_stops_a_running_command() {
        let canceller = thread::spawn(|| {
            let deadline = Instant::now() + Duration::from_secs(5);
            while Instant::now() < deadline {
                let started = running()
                    .lock()
                    .map(|runs| runs.contains_key("t-cancel"))
                    .unwrap_or(false);
                if started {
                    chat_shell_cancel("t-cancel".to_string()).unwrap();
                    return;
                }
                thread::sleep(Duration::from_millis(20));
            }
        });
        let started = Instant::now();
        let result = run("t-cancel", "/tmp", "sleep 30", Duration::from_secs(60));
        canceller.join().unwrap();
        assert!(result.cancelled);
        assert_eq!(result.exit_code, None);
        assert!(started.elapsed() < Duration::from_secs(10));
    }
}
