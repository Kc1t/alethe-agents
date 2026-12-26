//! Stand-ins for the OpenCode and Antigravity CLIs, which replay what the real ones print. On
//! Windows each is a `.cmd` in front of the program that does the work, as npm installs them.

use std::path::Path;

use serde_json::{json, Value};

use super::orchestrator_core::Launcher;

pub(crate) fn events(list: &[Value]) -> String {
    list.iter().map(|event| format!("{event}\n")).collect()
}

pub(crate) fn opencode_turn(text: &str) -> String {
    events(&[
        json!({ "type": "step_start", "sessionID": "ses_1", "part": { "type": "step-start" } }),
        json!({ "type": "text", "sessionID": "ses_1", "part": { "id": "prt_1", "text": text } }),
        json!({ "type": "step_finish", "sessionID": "ses_1", "part": {
            "reason": "stop", "cost": 0,
            "tokens": { "input": 100, "output": 20, "reasoning": 5, "cache": { "read": 1000, "write": 0 } }
        } }),
    ])
}

pub(crate) fn antigravity_turn(text: &str, output_tokens: u64) -> String {
    events(&[
        json!({ "event": "init", "conversation_id": "conv-1", "init": {} }),
        json!({ "event": "result", "result": {
            "conversation_id": "conv-1", "status": "SUCCESS", "response": text,
            "usage": { "input_tokens": 100, "output_tokens": output_tokens, "cache_read_tokens": 0 }
        } }),
    ])
}

/// What an OpenCode stand-in does between the first line of its first turn and the rest of it.
pub(crate) enum FirstRun {
    Answers,
    TakesSeconds(u32),
    /// Leaves `late.txt` in its folder after a while, unless it is stopped first.
    WritesLate,
}

/// Runs `body`, in the language of `script_body`'s platform, with its folder at hand.
fn launcher(kind: &str, dir: &Path, body: &str) -> Launcher {
    #[cfg(unix)]
    let (program, args) = {
        let path = dir.join("cli.sh");
        std::fs::write(&path, format!("dir='{}'\n{body}", dir.display())).expect("write script");
        ("sh", vec![path.to_string_lossy().into_owned()])
    };
    #[cfg(windows)]
    let (program, args) = {
        let path = dir.join("cli.cmd");
        std::fs::write(
            &path,
            "@powershell -NoProfile -ExecutionPolicy Bypass -File \"%~dp0cli.ps1\" %*\r\n",
        )
        .expect("write launcher");
        let prelude = "$dir = $PSScriptRoot\n\
            $utf8 = New-Object System.Text.UTF8Encoding($false)\n\
            $in = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), $utf8)\n\
            function Log($line) { [IO.File]::AppendAllText(\"$dir\\log\", \"$line`n\", $utf8) }\n\
            function Say($lines) { foreach ($line in $lines) { [Console]::Out.WriteLine($line) }; \
            [Console]::Out.Flush() }\n";
        std::fs::write(dir.join("cli.ps1"), format!("{prelude}{body}")).expect("write script");
        (
            "cmd",
            vec!["/c".into(), path.to_string_lossy().into_owned()],
        )
    };
    Launcher {
        kind: kind.into(),
        program: program.into(),
        args,
        env: Vec::new(),
    }
}

/// Logs its folder, arguments and prompt, then replays a turn; only the first run does `first`.
pub(crate) fn opencode(dir: &Path, first: &FirstRun) -> Launcher {
    std::fs::write(dir.join("turn.jsonl"), opencode_turn("done")).expect("write turn");
    #[cfg(unix)]
    let body = {
        let first = match first {
            FirstRun::Answers => "true".to_string(),
            FirstRun::TakesSeconds(seconds) => format!("sleep {seconds}"),
            FirstRun::WritesLate => "sh -c \"sleep 1; touch '$dir/late.txt'\"".to_string(),
        };
        format!(
            "prompt=$(cat | tr '\\n' ' ')\nprintf '%s\\n' \"$PWD|$*|$prompt\" >> \"$dir/log\"\n\
             head -n 1 \"$dir/turn.jsonl\"\n\
             case \"$*\" in *--session*) ;; *) {first} ;; esac\n\
             tail -n +2 \"$dir/turn.jsonl\"\n"
        )
    };
    #[cfg(windows)]
    let body = {
        let first = match first {
            FirstRun::Answers => String::new(),
            FirstRun::TakesSeconds(seconds) => format!("Start-Sleep {seconds}"),
            FirstRun::WritesLate => {
                "Start-Sleep 4; [IO.File]::WriteAllText(\"$dir\\late.txt\", 'late')".to_string()
            }
        };
        format!(
            "$prompt = $in.ReadToEnd() -replace '\\r?\\n', ' '\n\
             Log \"$($PWD.Path)|$($args -join ' ')|$prompt\"\n\
             $turn = [IO.File]::ReadAllLines(\"$dir\\turn.jsonl\")\n\
             Say $turn[0]\n\
             if ($args -notcontains '--session') {{ {first} }}\n\
             Say $turn[1..($turn.Length - 1)]\n"
        )
    };
    launcher("opencode", dir, &body)
}

/// Answers one turn per line, as the real CLI does, and never closes on its own.
pub(crate) fn antigravity(dir: &Path) -> Launcher {
    std::fs::write(dir.join("1.jsonl"), antigravity_turn("first", 10)).expect("first");
    std::fs::write(dir.join("2.jsonl"), antigravity_turn("second", 25)).expect("second");
    #[cfg(unix)]
    let body = "n=0\nwhile read -r line; do n=$((n+1)); \
                printf '%s\\n' \"$*|$line\" >> \"$dir/log\"; cat \"$dir/$n.jsonl\"; done\n";
    #[cfg(windows)]
    let body = "$n = 0\nwhile ($null -ne ($line = $in.ReadLine())) { $n++; \
                Log \"$($args -join ' ')|$line\"; Say ([IO.File]::ReadAllLines(\"$dir\\$n.jsonl\")) }\n";
    launcher("antigravity", dir, body)
}

/// Opens a conversation and never answers its first turn. Started again on that conversation, it
/// answers. What it leaves running keeps its error output open after it is stopped.
pub(crate) fn antigravity_stuck_at_first(dir: &Path) -> Launcher {
    std::fs::write(dir.join("turn.jsonl"), antigravity_turn("second try", 10)).expect("turn");
    #[cfg(unix)]
    let body = "read -r line; printf '%s\\n' \"$*|$line\" >> \"$dir/log\"\n\
                case \"$*\" in *--conversation*) cat \"$dir/turn.jsonl\" ;;\n\
                *) sleep 2 >/dev/null </dev/null & head -n 1 \"$dir/turn.jsonl\" ;; esac\n\
                while read -r line; do :; done\n";
    #[cfg(windows)]
    let body = "$line = $in.ReadLine(); Log \"$($args -join ' ')|$line\"\n\
                $turn = [IO.File]::ReadAllLines(\"$dir\\turn.jsonl\")\n\
                if ($args -contains '--conversation') { Say $turn } else { Say $turn[0] }\n\
                while ($null -ne $in.ReadLine()) { }\n";
    launcher("antigravity", dir, body)
}

/// Says why on its error output and leaves with code 3.
pub(crate) fn refuses(kind: &str, dir: &Path, reason: &str) -> Launcher {
    #[cfg(unix)]
    let body = format!("echo '{reason}' >&2\nexit 3\n");
    #[cfg(windows)]
    let body = format!("[Console]::Error.WriteLine('{reason}')\nexit 3\n");
    launcher(kind, dir, &body)
}
