use super::process::{git_command, repository_root};
use crate::agents::cli_resolver;
use crate::agents::provider_common::run_blocking;
use std::io::{Read, Write};
use std::path::Path;
use std::process::Stdio;
use std::thread;
use std::time::{Duration, Instant};

const MAX_DIFF_CHARS: usize = 40_000;
const RECENT_SUBJECTS: &str = "12";
const TIMEOUT: Duration = Duration::from_secs(90);
const POLL: Duration = Duration::from_millis(150);

const INSTRUCTIONS: &str = "Write a git commit message for the change below. Match the style of \
the recent commit subjects listed (language, conventional-commit prefix, casing). Reply with only \
the message: an imperative subject line of at most 72 characters, then, only if the change needs \
explaining, a blank line and a short body wrapped at 72 characters. No code fences, no quotes, no \
emoji or gitmoji codes, no commentary.";

fn git_text(root: &Path, args: &[&str]) -> String {
    git_command(root, args)
        .ok()
        .filter(|output| output.status.success())
        .map(|output| String::from_utf8_lossy(&output.stdout).into_owned())
        .unwrap_or_default()
}

fn truncated(text: &str, max: usize) -> String {
    if text.chars().count() <= max {
        return text.to_string();
    }
    let cut: String = text.chars().take(max).collect();
    format!("{cut}\n[diff truncated]")
}

pub(super) fn change_context(root: &Path) -> Option<String> {
    let mut diff = git_text(root, &["diff", "--cached", "--no-color"]);
    if diff.trim().is_empty() {
        diff = git_text(root, &["diff", "--no-color"]);
    }
    let untracked = git_text(root, &["ls-files", "--others", "--exclude-standard"]);
    if diff.trim().is_empty() && untracked.trim().is_empty() {
        return None;
    }
    let subjects = git_text(root, &["log", "-n", RECENT_SUBJECTS, "--pretty=%s"]);
    let mut context = format!("Recent commit subjects:\n{}\n", subjects.trim());
    if !untracked.trim().is_empty() {
        context.push_str(&format!("\nNew files:\n{}\n", untracked.trim()));
    }
    context.push_str(&format!("\nDiff:\n{}", truncated(&diff, MAX_DIFF_CHARS)));
    Some(context)
}

fn is_emoji(c: char) -> bool {
    matches!(c as u32, 0x1F000..=0x1FAFF | 0x2600..=0x27BF | 0x2B00..=0x2BFF | 0xFE0F | 0x200D)
}

fn without_emoji(line: &str) -> String {
    let kept: String = line.chars().filter(|c| !is_emoji(*c)).collect();
    let mut words = kept.split(' ').filter(|word| !word.is_empty()).peekable();
    while words
        .peek()
        .is_some_and(|word| word.len() > 2 && word.starts_with(':') && word.ends_with(':'))
    {
        words.next();
    }
    words.collect::<Vec<_>>().join(" ")
}

pub(super) fn clean_message(raw: &str) -> String {
    let trimmed = raw
        .trim()
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim()
        .trim_matches('"')
        .trim();
    trimmed
        .lines()
        .map(without_emoji)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string()
}

pub(super) fn valid_option(value: &str) -> bool {
    !value.starts_with('-')
        && value
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_' | ':' | '[' | ']'))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(super) struct SuggestEngine {
    pub agent: String,
    pub model: String,
    pub effort: String,
}

pub(super) fn engine_args(engine: &SuggestEngine, output: &Path) -> Result<Vec<String>, String> {
    if !valid_option(&engine.model) || !valid_option(&engine.effort) {
        return Err("invalid_model".to_string());
    }
    let mut args: Vec<String> = Vec::new();
    match engine.agent.as_str() {
        "claude" => {
            args.extend(
                ["-p", "--output-format", "text", "--no-session-persistence"].map(String::from),
            );
            if !engine.model.is_empty() {
                args.extend(["--model".to_string(), engine.model.clone()]);
            }
            if !engine.effort.is_empty() {
                args.extend(["--effort".to_string(), engine.effort.clone()]);
            }
        }
        "codex" => {
            args.extend(
                [
                    "exec",
                    "--ephemeral",
                    "--skip-git-repo-check",
                    "--sandbox",
                    "read-only",
                    "--color",
                    "never",
                ]
                .map(String::from),
            );
            args.extend(["-o".to_string(), output.to_string_lossy().into_owned()]);
            if !engine.model.is_empty() {
                args.extend(["-m".to_string(), engine.model.clone()]);
            }
            if !engine.effort.is_empty() {
                args.extend([
                    "-c".to_string(),
                    format!("model_reasoning_effort=\"{}\"", engine.effort),
                ]);
            }
            args.push("-".to_string());
        }
        _ => return Err("invalid_agent".to_string()),
    }
    Ok(args)
}

fn ask_agent(cwd: &Path, engine: &SuggestEngine, prompt: String) -> Result<String, String> {
    let output_file = std::env::temp_dir().join(format!(
        "alethe-commit-{}-{}.txt",
        std::process::id(),
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|elapsed| elapsed.as_nanos())
            .unwrap_or_default()
    ));
    let args = engine_args(engine, &output_file)?;
    let program = cli_resolver::find_windows_cli_launcher(&engine.agent)
        .ok_or_else(|| format!("{}_not_found", engine.agent))?;
    let mut command = crate::process::child_env::command(program);
    command
        .args(&args)
        .current_dir(cwd)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    command.env_remove("ALETHE_PLANNER");
    #[cfg(windows)]
    command.env("Path", cli_resolver::rebuilt_path());
    #[cfg(unix)]
    crate::process::child_env::scrub_command(&mut command);
    crate::git::control::hide_console(&mut command);
    let mut child = command
        .spawn()
        .map_err(|error| format!("{} did not start: {error}", engine.agent))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(prompt.as_bytes())
            .map_err(|error| error.to_string())?;
    }
    let mut stdout = child.stdout.take().ok_or("agent stdout unavailable")?;
    let reader = thread::spawn(move || {
        let mut text = String::new();
        let _ = stdout.read_to_string(&mut text);
        text
    });
    let deadline = Instant::now() + TIMEOUT;
    loop {
        if let Some(status) = child.try_wait().map_err(|error| error.to_string())? {
            let printed = reader.join().unwrap_or_default();
            let written = std::fs::read_to_string(&output_file).ok();
            let _ = std::fs::remove_file(&output_file);
            return if status.success() {
                Ok(written
                    .filter(|text| !text.trim().is_empty())
                    .unwrap_or(printed))
            } else {
                Err("commit_suggest_failed".to_string())
            };
        }
        if Instant::now() >= deadline {
            crate::chat::kill_tree(&mut child);
            let _ = std::fs::remove_file(&output_file);
            return Err("commit_suggest_timeout".to_string());
        }
        thread::sleep(POLL);
    }
}

#[tauri::command]
pub async fn git_suggest_commit_message(
    repo_root: String,
    agent: String,
    model: String,
    effort: String,
) -> Result<String, String> {
    run_blocking("git_suggest_commit_message", move || {
        let engine = SuggestEngine {
            agent,
            model,
            effort,
        };
        let root = repository_root(&repo_root)?;
        let context = change_context(&root).ok_or("nothing_to_commit")?;
        let message = clean_message(&ask_agent(
            &root,
            &engine,
            format!("{INSTRUCTIONS}\n\n{context}"),
        )?);
        if message.is_empty() {
            Err("commit_suggest_failed".to_string())
        } else {
            Ok(message)
        }
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_fences_and_quotes_from_the_reply() {
        assert_eq!(clean_message("```\nfix: a\n```\n"), "fix: a");
        assert_eq!(clean_message("\"feat: b\""), "feat: b");
    }

    #[test]
    fn drops_emoji_and_gitmoji_codes_from_the_reply() {
        assert_eq!(
            clean_message("\u{2728} feat: add login \u{1F680}\n\nWhy it \u{2705} helps"),
            "feat: add login\n\nWhy it helps"
        );
        assert_eq!(
            clean_message(":sparkles: feat: add login"),
            "feat: add login"
        );
        assert_eq!(
            clean_message("fix: keep the 10:30 time"),
            "fix: keep the 10:30 time"
        );
    }

    #[test]
    fn builds_cheap_headless_runs_for_each_agent() {
        let out = Path::new("out.txt");
        let claude = SuggestEngine {
            agent: "claude".into(),
            model: "haiku".into(),
            effort: String::new(),
        };
        let args = engine_args(&claude, out).unwrap();
        assert!(args.windows(2).any(|w| w == ["--model", "haiku"]));
        assert!(args.contains(&"--no-session-persistence".to_string()));
        let codex = SuggestEngine {
            agent: "codex".into(),
            model: "gpt-5-mini".into(),
            effort: "low".into(),
        };
        let args = engine_args(&codex, out).unwrap();
        assert!(args.contains(&"--ephemeral".to_string()));
        assert!(args.windows(2).any(|w| w == ["--sandbox", "read-only"]));
        assert!(args.windows(2).any(|w| w == ["-m", "gpt-5-mini"]));
        assert_eq!(args.last().map(String::as_str), Some("-"));
    }

    #[test]
    fn rejects_options_smuggled_in_as_a_model() {
        let engine = SuggestEngine {
            agent: "claude".into(),
            model: "--dangerously-skip-permissions".into(),
            effort: String::new(),
        };
        assert!(engine_args(&engine, Path::new("o")).is_err());
        let other = SuggestEngine {
            agent: "rm".into(),
            model: String::new(),
            effort: String::new(),
        };
        assert!(engine_args(&other, Path::new("o")).is_err());
    }

    #[test]
    fn marks_a_cut_diff() {
        assert!(truncated(&"x".repeat(50), 10).ends_with("[diff truncated]"));
        assert_eq!(truncated("short", 10), "short");
    }
}
