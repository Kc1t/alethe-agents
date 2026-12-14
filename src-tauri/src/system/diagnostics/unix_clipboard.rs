use std::io::Write;
use std::process::Stdio;

use super::ClipboardPayload;
use crate::process::child_env::command;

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
        command(qdbus)
            .args(["org.kde.klipper", "/klipper"])
            .output()
            .is_ok_and(|output| output.status.success())
    })
}

fn klipper_read_text() -> Result<String, String> {
    let qdbus = qdbus().ok_or_else(missing_tool_error)?;
    let output = command(qdbus)
        .args(["org.kde.klipper", "/klipper", "getClipboardContents"])
        .output()
        .map_err(|e| format!("failed to run {qdbus}: {e}"))?;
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
    let output = command(qdbus)
        .args(["org.kde.klipper", "/klipper", "setClipboardContents", text])
        .output()
        .map_err(|e| format!("failed to run {qdbus}: {e}"))?;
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
    let output = if tool == "wl-paste" {
        command("wl-paste").arg("--list-types").output()
    } else {
        command("xclip")
            .args(["-selection", "clipboard", "-t", "TARGETS", "-o"])
            .output()
    };
    output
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
    let output = if tool == "wl-paste" {
        command("wl-paste")
            .args(["--type", mime, "--no-newline"])
            .output()
    } else {
        command("xclip")
            .args(["-selection", "clipboard", "-t", mime, "-o"])
            .output()
    }
    .map_err(|e| e.to_string())?;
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

    let mut child = command
        .stdin(Stdio::piped())
        .spawn()
        .map_err(|e| e.to_string())?;
    child
        .stdin
        .take()
        .ok_or_else(|| "clipboard stdin unavailable".to_string())?
        .write_all(text.as_bytes())
        .map_err(|e| e.to_string())?;

    let status = child.wait().map_err(|e| e.to_string())?;
    if !status.success() {
        return Err(format!("{tool} returned error"));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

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
