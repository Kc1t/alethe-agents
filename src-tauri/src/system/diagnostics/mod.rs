use crate::process::child_env::command;
use std::fs;
use std::path::PathBuf;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::AppHandle;

use crate::agents::cli_resolver::find_vscode_launcher;
use crate::system::paths::{app_data_dir, spawn_log_path};
mod reaper;

fn existing_path_from_user_input(path: &str) -> Result<PathBuf, String> {
    let trimmed = path.trim();
    if trimmed.is_empty() {
        return Err("empty path".to_string());
    }
    let target = PathBuf::from(trimmed);
    if !target.exists() {
        return Err(format!("path nao existe: {trimmed}"));
    }
    Ok(target)
}

#[tauri::command]
pub fn open_in_file_explorer(path: String) -> Result<(), String> {
    let target = existing_path_from_user_input(&path)?;

    #[cfg(target_os = "windows")]
    let result = if target.is_file() {
        command("explorer")
            .arg("/select,")
            .arg(target.as_os_str())
            .spawn()
    } else {
        command("explorer").arg(target.as_os_str()).spawn()
    };

    #[cfg(unix)]
    let result = {
        let dir = match target.parent() {
            Some(parent) if target.is_file() => parent.to_path_buf(),
            _ => target.clone(),
        };
        crate::process::child_env::scrub_command(command("xdg-open").arg(dir.as_os_str())).spawn()
    };

    result.map(reaper::reap).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_in_vscode(path: String) -> Result<(), String> {
    let target = existing_path_from_user_input(&path)?;
    let launcher = find_vscode_launcher().ok_or_else(|| {
        "VS Code not found (searched PATH, LOCALAPPDATA, ProgramFiles)".to_string()
    })?;
    let is_cmd = launcher
        .extension()
        .and_then(|s| s.to_str())
        .map(|s| s.eq_ignore_ascii_case("cmd"))
        .unwrap_or(false);

    let result = if is_cmd {
        let mut command = command("cmd");
        command
            .arg("/C")
            .arg(launcher.as_os_str())
            .arg(target.as_os_str());
        command.spawn()
    } else {
        let mut command = command(launcher.as_os_str());
        command.arg(target.as_os_str());
        command.spawn()
    };
    result.map(reaper::reap).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn open_in_browser(target: String) -> Result<(), String> {
    let trimmed = target.trim();
    if trimmed.is_empty() {
        return Err("empty target".to_string());
    }

    let open_target = if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
        trimmed.to_string()
    } else {
        existing_path_from_user_input(trimmed)?
            .canonicalize()
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .to_string()
    };

    #[cfg(target_os = "windows")]
    let result = command("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(open_target)
        .spawn();

    #[cfg(unix)]
    let result =
        crate::process::child_env::scrub_command(command("xdg-open").arg(open_target)).spawn();

    result.map(reaper::reap).map_err(|e| e.to_string())
}

/// Off the main thread: on Linux it waits on wl-copy or xclip, and a tool that never answers
/// would otherwise freeze the whole window.
#[tauri::command(async)]
pub fn write_clipboard_text(text: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        windows_clipboard::write_text(&text)
    }

    #[cfg(unix)]
    {
        unix_clipboard::write_text(&text)
    }
}

#[tauri::command(async)]
pub fn read_clipboard_text() -> Result<String, String> {
    #[cfg(target_os = "windows")]
    {
        windows_clipboard::read_text()
    }

    #[cfg(unix)]
    {
        unix_clipboard::read_text()
    }
}

/// Unified clipboard payload: text, file paths (CF_HDROP on Windows, text/uri-list
/// on Linux) or a raw image (registered CF_DIB/PNG on Windows, image/png on Linux)
/// already written to a temporary PNG.
#[derive(serde::Serialize)]
#[serde(tag = "kind", rename_all = "snake_case")]
pub enum ClipboardPayload {
    Text { text: String },
    Paths { paths: Vec<String> },
    Image { path: String },
    Empty,
}

#[tauri::command(async)]
pub fn read_clipboard_payload() -> Result<ClipboardPayload, String> {
    #[cfg(target_os = "windows")]
    {
        windows_clipboard::read_payload()
    }

    #[cfg(unix)]
    {
        unix_clipboard::read_payload()
    }
}

#[cfg(target_os = "windows")]
mod windows_clipboard;

/// Clipboard backend for Linux/BSD through command-line tools.
/// On Linux the clipboard can be accessed through external tools (`wl-paste`/
/// `wl-copy` on Wayland, `xclip` on X11) or — on KDE — through the Klipper
/// D-Bus service via `qdbus`.  When none of these is available the commands
/// return a clear error instead of panicking.
#[cfg(unix)]
mod unix_clipboard;

pub fn append_spawn_log(app: &AppHandle, message: &str) -> Result<(), String> {
    use std::io::Write;
    let path = spawn_log_path(app)?;
    // Rotated to spawn.log.1 at MAX_LOG_BYTES, so a long-lived profile's log stays bounded.
    let mut file =
        crate::system::logging::open_capped(&path, crate::system::logging::MAX_LOG_BYTES)
            .map_err(|error| error.to_string())?;
    writeln!(file, "[{}] {message}", timestamp_ms()).map_err(|error| error.to_string())
}

pub fn timestamp_ms() -> String {
    match SystemTime::now().duration_since(UNIX_EPOCH) {
        Ok(duration) => format!("{}.{:03}", duration.as_secs(), duration.subsec_millis()),
        Err(_) => "0.000".to_string(),
    }
}

#[tauri::command]
pub fn open_data_folder(app: AppHandle) -> Result<(), String> {
    let path = app_data_dir(&app)?;
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;

    #[cfg(target_os = "windows")]
    let result = command("explorer").arg(&path).spawn();
    #[cfg(unix)]
    let result = crate::process::child_env::scrub_command(command("xdg-open").arg(&path)).spawn();

    result.map(reaper::reap).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn open_spawn_log(app: AppHandle) -> Result<(), String> {
    let path = spawn_log_path(&app)?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|error| error.to_string())?;
    }
    if !path.exists() {
        fs::write(&path, "").map_err(|error| error.to_string())?;
    }

    #[cfg(target_os = "windows")]
    let result = command("notepad").arg(&path).spawn();
    #[cfg(unix)]
    let result = crate::process::child_env::scrub_command(command("xdg-open").arg(&path)).spawn();

    result.map(reaper::reap).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn reset_app_data(app: AppHandle) -> Result<(), String> {
    let dir = app_data_dir(&app)?;
    if !dir.exists() {
        return Ok(());
    }
    if let Ok(entries) = fs::read_dir(&dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            let _ = if path.is_dir() {
                fs::remove_dir_all(&path)
            } else {
                fs::remove_file(&path)
            };
        }
    }
    Ok(())
}

/// Full factory reset: wipes every profile, the profiles registry and logs
/// under the app's local data root, so the next launch behaves like a fresh
/// install. Best-effort — files currently held open by the running app are
/// skipped; the caller should relaunch so nothing keeps them locked.
#[tauri::command]
pub fn wipe_all_app_data(app: AppHandle) -> Result<(), String> {
    use tauri::Manager;
    let root = app
        .path()
        .app_local_data_dir()
        .map_err(|error| error.to_string())?;
    if !root.exists() {
        return Ok(());
    }
    if let Ok(entries) = fs::read_dir(&root) {
        for entry in entries.flatten() {
            let path = entry.path();
            let _ = if path.is_dir() {
                fs::remove_dir_all(&path)
            } else {
                fs::remove_file(&path)
            };
        }
    }
    Ok(())
}

#[tauri::command]
pub fn open_logs_folder(app: AppHandle) -> Result<(), String> {
    let path = crate::system::logging::logs_dir(&app)?;
    fs::create_dir_all(&path).map_err(|error| error.to_string())?;

    #[cfg(target_os = "windows")]
    let result = command("explorer").arg(&path).spawn();
    #[cfg(unix)]
    let result = crate::process::child_env::scrub_command(command("xdg-open").arg(&path)).spawn();

    result.map(reaper::reap).map_err(|error| error.to_string())
}

#[tauri::command(async)]
pub fn export_logs(app: AppHandle, target_path: String) -> Result<(), String> {
    use std::io::Write;
    use zip::write::SimpleFileOptions;
    use zip::{CompressionMethod, ZipWriter};

    let dir = crate::system::logging::logs_dir(&app)?;
    let target = PathBuf::from(target_path);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file = fs::File::create(&target).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);

    if dir.is_dir() {
        for entry in fs::read_dir(&dir).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let path = entry.path();
            if !path.is_file() {
                continue;
            }
            let name = path
                .file_name()
                .ok_or_else(|| "unnamed log".to_string())?
                .to_string_lossy()
                .to_string();
            zip.start_file(name, opts).map_err(|e| e.to_string())?;
            let bytes = fs::read(&path).map_err(|e| e.to_string())?;
            zip.write_all(&bytes).map_err(|e| e.to_string())?;
        }
    }
    zip.finish().map_err(|e| e.to_string())?;
    Ok(())
}
