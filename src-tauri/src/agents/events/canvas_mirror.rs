//! The main window's subagent canvas, mirrored to detached orchestration boards. A board has its
//! own, empty store and only sees hook events from the moment it opens, so it shows the main
//! window's last published snapshot instead (#247).

use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, Runtime};

/// Every detached board window's label starts with this (`capabilities/orchestration-window.json`).
pub const ORCHESTRATION_WINDOW_PREFIX: &str = "orchestration-";

static CANVAS_MIRROR: Mutex<Option<String>> = Mutex::new(None);
const CANVAS_MIRROR_EVENT: &str = "agent-canvas://mirror";

fn is_board_label(label: &str) -> bool {
    label.starts_with(ORCHESTRATION_WINDOW_PREFIX)
}

fn board_open<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.webview_windows()
        .keys()
        .any(|label| is_board_label(label))
}

/// Stores and broadcasts a snapshot, or frees the stored one when given none (no board is left to
/// show it). Returns whether a detached board is open, so the main window stops publishing once the
/// last one has closed.
#[tauri::command]
pub fn set_agent_canvas_mirror(app: AppHandle, snapshot: Option<String>) -> bool {
    if let Ok(mut slot) = CANVAS_MIRROR.lock() {
        slot.clone_from(&snapshot);
    }
    if let Some(snapshot) = snapshot {
        let _ = app.emit(CANVAS_MIRROR_EVENT, snapshot);
    }
    board_open(&app)
}

#[tauri::command]
pub fn agent_canvas_mirror() -> Option<String> {
    CANVAS_MIRROR.lock().ok().and_then(|slot| slot.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_detached_board_windows_count_as_boards() {
        assert!(is_board_label("orchestration-term_1"));
        assert!(!is_board_label("main"));
        assert!(!is_board_label("settings-orchestration-1"));
    }
}
