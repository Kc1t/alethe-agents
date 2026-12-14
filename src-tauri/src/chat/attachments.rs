use std::fs;
use std::path::{Path, PathBuf};

use serde_json::{json, Value};
use tauri::AppHandle;

use super::store;

const IMAGE_LIMIT_BYTES: u64 = 15 * 1024 * 1024;

pub fn image_mime(path: &Path) -> Option<&'static str> {
    match path
        .extension()
        .and_then(|ext| ext.to_str())
        .map(|ext| ext.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("webp") => Some("image/webp"),
        _ => None,
    }
}

#[tauri::command(async)]
pub fn chat_attachment_info(path: String) -> Result<Value, String> {
    let path = PathBuf::from(path);
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    if !metadata.is_file() {
        return Err("not_a_file".into());
    }
    let name = path
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .unwrap_or_default();
    Ok(json!({
        "path": path.to_string_lossy(),
        "name": name,
        "size": metadata.len(),
        "mime": image_mime(&path),
    }))
}

#[tauri::command(async)]
pub fn chat_read_image(path: String) -> Result<Value, String> {
    use base64::Engine;
    let path = PathBuf::from(path);
    let mime = image_mime(&path).ok_or("not_an_image")?;
    let metadata = fs::metadata(&path).map_err(|error| error.to_string())?;
    if metadata.len() > IMAGE_LIMIT_BYTES {
        return Err("image_too_large".into());
    }
    let bytes = fs::read(&path).map_err(|error| error.to_string())?;
    Ok(json!({
        "mime": mime,
        "data": base64::engine::general_purpose::STANDARD.encode(bytes),
    }))
}

#[tauri::command(async)]
pub fn chat_save_attachment(app: AppHandle, name: String, data: String) -> Result<String, String> {
    use base64::Engine;
    let safe: String = name
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                c
            } else {
                '_'
            }
        })
        .collect();
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data.as_bytes())
        .map_err(|error| error.to_string())?;
    let dir = crate::system::paths::app_data_dir(&app)?.join(store::ATTACHMENTS_DIR);
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis())
        .unwrap_or_default();
    let path = dir.join(format!(
        "{stamp}-{}",
        if safe.is_empty() {
            "pasted.png".into()
        } else {
            safe
        }
    ));
    fs::write(&path, bytes).map_err(|error| error.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}
