//! The sample project the first launch opens: a folder with a page the agent rewrites and the
//! welcome text its terminal prints.

use std::fs;
use std::path::Path;

use serde::Serialize;

const DEMO_DIR: [&str; 2] = ["Alethe", "demo"];
const PAGE_FILE: &str = "start-here.md";
const WELCOME_FILE: &str = "welcome.txt";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DemoProject {
    pub dir: String,
    pub page: String,
}

/// Creates `~/Alethe/demo`, or returns the one already there with whatever is in it.
#[tauri::command]
pub fn create_demo_project(page: String, welcome: String) -> Result<DemoProject, String> {
    let home = dirs_next::home_dir().ok_or("home folder unavailable")?;
    create_in(&home, &page, &welcome)
}

fn create_in(home: &Path, page: &str, welcome: &str) -> Result<DemoProject, String> {
    let dir = DEMO_DIR
        .iter()
        .fold(home.to_path_buf(), |path, part| path.join(part));
    fs::create_dir_all(&dir).map_err(|error| error.to_string())?;
    let page_path = dir.join(PAGE_FILE);
    write_when_missing(&page_path, page)?;
    write_when_missing(&dir.join(WELCOME_FILE), &terminal_text(welcome))?;
    Ok(DemoProject {
        dir: dir.to_string_lossy().into_owned(),
        page: page_path.to_string_lossy().into_owned(),
    })
}

/// Windows PowerShell reads a file without a byte order mark in the ANSI code page, which breaks
/// accents.
fn terminal_text(text: &str) -> String {
    if cfg!(windows) {
        format!("\u{feff}{text}")
    } else {
        text.to_string()
    }
}

fn write_when_missing(path: &Path, content: &str) -> Result<(), String> {
    if path.exists() {
        return Ok(());
    }
    fs::write(path, content).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_the_folder_once_and_keeps_what_changed_in_it() {
        let home = std::env::temp_dir().join(format!("alethe-demo-{}", nanoid::nanoid!(8)));
        fs::create_dir_all(&home).unwrap();

        let demo = create_in(&home, "# page", "welcome").unwrap();
        assert_eq!(Path::new(&demo.dir), home.join("Alethe").join("demo"));
        assert_eq!(fs::read_to_string(&demo.page).unwrap(), "# page");
        assert!(
            fs::read_to_string(Path::new(&demo.dir).join(WELCOME_FILE))
                .unwrap()
                .ends_with("welcome")
        );

        fs::write(&demo.page, "written by the agent").unwrap();
        let again = create_in(&home, "# page", "welcome").unwrap();
        assert_eq!(
            fs::read_to_string(&again.page).unwrap(),
            "written by the agent"
        );
        let _ = fs::remove_dir_all(home);
    }
}
