use std::fs;
use std::path::{Path, PathBuf};

/// Saves an export to the path picked in the save dialog. Unlike `write_text_file`, which only
/// edits, the file may not exist yet; its folder must.
#[tauri::command]
pub fn export_text_file(path: String, content: String) -> Result<(), String> {
    let file = PathBuf::from(path.trim());
    if !file.parent().is_some_and(Path::is_dir) {
        return Err("folder not found".to_string());
    }
    if file.is_dir() {
        return Err("path is a folder".to_string());
    }
    fs::write(&file, content).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exports_to_a_new_file_and_replaces_an_existing_one() {
        let dir = std::env::temp_dir().join(format!("alethe-export-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("chat.md");
        let path = file.to_string_lossy().into_owned();

        export_text_file(path.clone(), "first".into()).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "first");
        export_text_file(path, "second".into()).unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "second");
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn refuses_a_folder_and_a_file_in_a_missing_folder() {
        let dir = std::env::temp_dir().join(format!("alethe-export-dir-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let export =
            |path: &Path| export_text_file(path.to_string_lossy().into_owned(), "x".into());

        assert!(export(&dir.join("missing").join("chat.md")).is_err());
        assert!(export(&dir).is_err());
        assert!(export(Path::new("  ")).is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
