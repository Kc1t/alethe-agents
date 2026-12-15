use std::io::{Read, Write};
use std::process::{Child, Command, ExitStatus, Output, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

use super::ClipboardPayload;
use crate::process::child_env::command;

/// How long a clipboard tool may run before it is given up on. Writing and reading take
/// milliseconds; a tool that has not answered by then is stuck (a compositor that never hands it
/// the selection, a clipboard owner that never sends its data) and would hold the caller forever.
const CLIPBOARD_TOOL_TIMEOUT: Duration = Duration::from_secs(3);
/// How often a running clipboard tool is checked for having exited.
const CLIPBOARD_TOOL_POLL: Duration = Duration::from_millis(10);

/// Waits for `child` up to [`CLIPBOARD_TOOL_TIMEOUT`], killing it when it runs past it.
fn wait_or_kill(child: &mut Child, tool: &str) -> Result<ExitStatus, String> {
    let deadline = Instant::now() + CLIPBOARD_TOOL_TIMEOUT;
    loop {
        if let Some(status) = child.try_wait().map_err(|e| e.to_string())? {
            return Ok(status);
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!(
                "{tool} did not answer within {}s",
                CLIPBOARD_TOOL_TIMEOUT.as_secs()
            ));
        }
        thread::sleep(CLIPBOARD_TOOL_POLL);
    }
}

/// `Command::output` with [`CLIPBOARD_TOOL_TIMEOUT`]: a stuck tool is killed instead of blocking.
/// Stdout is read on its own thread, so a large payload cannot fill the pipe and stall the tool.
fn output_with_timeout(mut command: Command, tool: &str) -> Result<Output, String> {
    let mut child = command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("failed to run {tool}: {e}"))?;
    let mut stdout = child
        .stdout
        .take()
        .ok_or_else(|| format!("{tool} stdout unavailable"))?;
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = stdout.read_to_end(&mut bytes);
        let _ = sender.send(bytes);
    });
    let status = wait_or_kill(&mut child, tool)?;
    // The tool has exited, so its end of the pipe is closed and the reader finishes; the bound
    // only covers a grandchild that kept the pipe open, which must not hang the caller either.
    let stdout = receiver
        .recv_timeout(CLIPBOARD_TOOL_TIMEOUT)
        .map_err(|_| format!("{tool} output was never closed"))?;
    Ok(Output {
        status,
        stdout,
        stderr: Vec::new(),
    })
}

fn wayland() -> bool {
    std::env::var_os("WAYLAND_DISPLAY").is_some()
}

/// `qdbus` ships as `qdbus6` (or `qdbus-qt6`) on Plasma 6, and as `qdbus` before it.
fn qdbus() -> Option<&'static str> {
    ["qdbus6", "qdbus-qt6", "qdbus"]
        .into_iter()
        .find(|name| which::which(name).is_ok())
}

/// Klipper, KDE Plasma's clipboard manager, answers over D-Bus with no extra package. Listing
/// its interface is enough to know it is there, without reading the clipboard to find out.
fn klipper_available() -> bool {
    qdbus().is_some_and(|qdbus| {
        let mut probe = command(qdbus);
        probe.args(["org.kde.klipper", "/klipper"]);
        output_with_timeout(probe, qdbus).is_ok_and(|output| output.status.success())
    })
}

fn klipper_read_text() -> Result<String, String> {
    let qdbus = qdbus().ok_or_else(missing_tool_error)?;
    let mut read = command(qdbus);
    read.args(["org.kde.klipper", "/klipper", "getClipboardContents"]);
    let output = output_with_timeout(read, qdbus)?;
    if !output.status.success() {
        return Err(format!(
            "{qdbus} getClipboardContents failed (exit {})",
            output.status.code().unwrap_or(-1)
        ));
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn klipper_write_text(text: &str) -> Result<(), String> {
    let qdbus = qdbus().ok_or_else(missing_tool_error)?;
    // One argument, straight to qdbus: no shell reads the text, and it never touches the disk,
    // where a temporary file in a shared folder could be read by another user.
    let mut write = command(qdbus);
    write.args(["org.kde.klipper", "/klipper", "setClipboardContents", text]);
    let output = output_with_timeout(write, qdbus)?;
    if !output.status.success() {
        return Err(format!(
            "{qdbus} setClipboardContents failed (exit {})",
            output.status.code().unwrap_or(-1)
        ));
    }
    Ok(())
}

/// The session's own tool first: `wl-paste` on Wayland, and `xclip` on X11, which XWayland
/// also serves. Klipper carries only text, so it is used only when neither is installed;
/// preferring it would lose image and file paste on a KDE desktop that has the tools.
fn paste_tool() -> Option<&'static str> {
    let native: &[&'static str] = if wayland() {
        &["wl-paste", "xclip"]
    } else {
        &["xclip"]
    };
    native
        .iter()
        .copied()
        .find(|tool| which::which(tool).is_ok())
        .or_else(|| klipper_available().then_some("klipper"))
}

fn copy_tool() -> Option<&'static str> {
    let native: &[&'static str] = if wayland() {
        &["wl-copy", "xclip"]
    } else {
        &["xclip"]
    };
    native
        .iter()
        .copied()
        .find(|tool| which::which(tool).is_ok())
        .or_else(|| klipper_available().then_some("klipper"))
}

fn missing_tool_error() -> String {
    if wayland() {
        "No clipboard tool found — install `wl-clipboard` (provides wl-paste/wl-copy) \
             or ensure Klipper is running (KDE Plasma default)"
            .to_string()
    } else {
        "No clipboard tool found — install `xclip`, or run Klipper (KDE Plasma default)".to_string()
    }
}

/// Lists the MIME types available in the clipboard (equivalent to
/// `IsClipboardFormatAvailable` but discovering everything at once).
fn list_types() -> Vec<String> {
    let Some(tool) = paste_tool() else {
        return Vec::new();
    };
    if tool == "klipper" {
        // Klipper is text-only — report a single text/plain type.
        return vec!["text/plain".to_string()];
    }
    let list = if tool == "wl-paste" {
        let mut list = command("wl-paste");
        list.arg("--list-types");
        list
    } else {
        let mut list = command("xclip");
        list.args(["-selection", "clipboard", "-t", "TARGETS", "-o"]);
        list
    };
    output_with_timeout(list, tool)
        .ok()
        .filter(|o| o.status.success())
        .map(|o| {
            String::from_utf8_lossy(&o.stdout)
                .lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn read_type(mime: &str) -> Result<Vec<u8>, String> {
    let Some(tool) = paste_tool() else {
        return Err(missing_tool_error());
    };
    if tool == "klipper" {
        // Klipper only exposes text/plain through D-Bus.
        if mime == "text/plain" || mime.starts_with("text/plain") {
            return klipper_read_text().map(|s| s.into_bytes());
        }
        return Err(
            "Image/file clipboard content requires `wl-clipboard` (Wayland) \
                 or `xclip` (X11) — Klipper only supports text"
                .to_string(),
        );
    }
    let read = if tool == "wl-paste" {
        let mut read = command("wl-paste");
        read.args(["--type", mime, "--no-newline"]);
        read
    } else {
        let mut read = command("xclip");
        read.args(["-selection", "clipboard", "-t", mime, "-o"]);
        read
    };
    let output = output_with_timeout(read, tool)?;
    if !output.status.success() {
        return Err(format!("Failed to read clipboard ({mime})"));
    }
    Ok(output.stdout)
}

/// `text/uri-list` is the MIME type file managers (Nautilus, Dolphin,
/// Thunar, …) use when files are copied: a list of `file://` URIs
/// separated by newlines, with optional `#` comments.
/// GNOME/Nautilus sometimes only exposes `x-special/gnome-copied-files`
/// (same format, with an extra "copy"/"cut" line at the top).
fn parse_uri_list(raw: &str) -> Vec<String> {
    raw.lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !line.starts_with('#'))
        .filter_map(|line| line.strip_prefix("file://"))
        .map(|encoded| {
            urlencoding::decode(encoded)
                .map(|decoded| decoded.into_owned())
                .unwrap_or_else(|_| encoded.to_string())
        })
        .collect()
}

fn save_png_to_temp(bytes: &[u8]) -> Result<String, String> {
    let path =
        std::env::temp_dir().join(format!("alethe-clipboard-img-{}.png", nanoid::nanoid!(8)));
    std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}

pub fn read_payload() -> Result<ClipboardPayload, String> {
    let types = list_types();
    if types.is_empty() {
        return Ok(ClipboardPayload::Empty);
    }

    // Same priority order as the Windows backend: files > images > text.
    let uri_mime = ["text/uri-list", "x-special/gnome-copied-files"]
        .into_iter()
        .find(|mime| types.iter().any(|t| t == mime));
    if let Some(mime) = uri_mime {
        let raw = String::from_utf8_lossy(&read_type(mime)?).into_owned();
        let paths = parse_uri_list(&raw);
        if !paths.is_empty() {
            return Ok(ClipboardPayload::Paths { paths });
        }
    }

    // image/png covers the vast majority of real-world cases (screenshots,
    // "copy image" in browsers).  Raw formats like image/bmp or
    // image/jpeg are intentionally not re-encoded here to avoid requiring
    // extra `image` crate features for this path.
    if types.iter().any(|t| t == "image/png") {
        let bytes = read_type("image/png")?;
        if !bytes.is_empty() {
            return save_png_to_temp(&bytes).map(|path| ClipboardPayload::Image { path });
        }
    }

    if types.iter().any(|t| t.starts_with("text/plain")) {
        let text = String::from_utf8_lossy(&read_type("text/plain")?).into_owned();
        if !text.is_empty() {
            return Ok(ClipboardPayload::Text { text });
        }
    }

    Ok(ClipboardPayload::Empty)
}

pub fn read_text() -> Result<String, String> {
    if !list_types().iter().any(|t| t.starts_with("text/plain")) {
        return Ok(String::new());
    }
    read_type("text/plain").map(|bytes| String::from_utf8_lossy(&bytes).into_owned())
}

pub fn write_text(text: &str) -> Result<(), String> {
    let Some(tool) = copy_tool() else {
        return Err(missing_tool_error());
    };

    if tool == "klipper" {
        return klipper_write_text(text);
    }

    let mut command = if tool == "wl-copy" {
        command("wl-copy")
    } else {
        let mut cmd = command("xclip");
        cmd.args(["-selection", "clipboard"]);
        cmd
    };

    // wl-copy and xclip fork a process that keeps serving the selection after they return. It
    // gets no stdout or stderr of ours, so it holds none of the app's pipes open for its lifetime.
    let mut child = command
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "clipboard stdin unavailable".to_string())?;
    // A stuck tool stops reading, and a large selection would then block the write itself; on
    // its own thread the write cannot outlive the wait below, which kills the tool and so ends it.
    let text = text.to_owned();
    let writer = thread::spawn(move || stdin.write_all(text.as_bytes()));

    let status = wait_or_kill(&mut child, tool)?;
    match writer.join() {
        Ok(Ok(())) => {}
        Ok(Err(error)) => return Err(error.to_string()),
        Err(_) => return Err("clipboard writer panicked".to_string()),
    }
    if !status.success() {
        return Err(format!("{tool} returned error"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Past the timeout, with room for a slow CI machine to notice and kill.
    const TIMEOUT_SLACK: Duration = Duration::from_secs(2);

    #[test]
    fn a_tool_that_never_answers_is_killed_at_the_timeout() {
        let mut child = Command::new("sleep").arg("30").spawn().unwrap();
        let started = Instant::now();
        assert!(wait_or_kill(&mut child, "sleep").is_err());
        assert!(started.elapsed() < CLIPBOARD_TOOL_TIMEOUT + TIMEOUT_SLACK);
        assert!(child.try_wait().unwrap().is_some());
    }

    #[test]
    fn output_with_timeout_returns_what_the_tool_printed() {
        let mut printf = Command::new("printf");
        printf.arg("hello");
        let output = output_with_timeout(printf, "printf").unwrap();
        assert!(output.status.success());
        assert_eq!(output.stdout, b"hello");
    }

    #[test]
    fn a_forked_process_holding_the_pipe_does_not_hang_the_reader() {
        // Like wl-copy: the tool returns at once and leaves a process behind that keeps its stdout.
        let mut forks = Command::new("sh");
        forks.args(["-c", "sleep 6 & echo ok"]);
        let started = Instant::now();
        assert!(output_with_timeout(forks, "sh").is_err());
        assert!(started.elapsed() < CLIPBOARD_TOOL_TIMEOUT * 2 + TIMEOUT_SLACK);
    }

    #[test]
    fn parse_uri_list_decodes_percent_encoded_paths() {
        let raw = "file:///home/user/My%20Screenshot.png\nfile:///tmp/plain.png\n";
        assert_eq!(
            parse_uri_list(raw),
            vec![
                "/home/user/My Screenshot.png".to_string(),
                "/tmp/plain.png".to_string()
            ]
        );
    }

    #[test]
    fn parse_uri_list_skips_comments_and_non_file_lines() {
        let raw = "# copy\nfile:///a/b.txt\nhttp://example.com/not-a-file\n";
        assert_eq!(parse_uri_list(raw), vec!["/a/b.txt".to_string()]);
    }

    #[test]
    fn parse_uri_list_handles_empty_input() {
        assert!(parse_uri_list("").is_empty());
    }
}
