//! Plugins for the desktop main window: a single running instance, and the window opening where
//! the user left it.

use tauri::{Builder, Wry};
use tauri_plugin_window_state::StateFlags;

/// The one window whose geometry is remembered. The voice HUD places itself near the cursor and
/// the board windows open fresh, so neither is restored.
const REMEMBERED_WINDOW: &str = "main";

pub fn with_desktop_plugins(builder: Builder<Wry>) -> Builder<Wry> {
    // The single-instance crate is only a dependency on Windows and Linux (Cargo.toml): macOS
    // already keeps one instance per app bundle.
    #[cfg(any(target_os = "windows", target_os = "linux"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
        crate::agents::cli_launch::handle_second_instance(app, argv, cwd);
    }));
    #[cfg(target_os = "linux")]
    let builder = builder.plugin(super::webview_rendering::plugin());
    builder.plugin(
        tauri_plugin_window_state::Builder::new()
            .with_state_flags(remembered_state())
            .with_filter(is_remembered)
            .build(),
    )
}

/// Size, position and maximized only: visibility and decorations stay under the app's control.
fn remembered_state() -> StateFlags {
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

fn is_remembered(label: &str) -> bool {
    label == REMEMBERED_WINDOW
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_main_window_is_remembered() {
        assert!(is_remembered("main"));
        assert!(!is_remembered(crate::voice_hud::HUD_LABEL));
        assert!(!is_remembered("orchestration-1"));
    }

    #[test]
    fn visibility_is_not_restored() {
        assert!(!remembered_state().contains(StateFlags::VISIBLE));
        assert!(!remembered_state().contains(StateFlags::DECORATIONS));
    }
}
