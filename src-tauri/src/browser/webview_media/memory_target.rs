//! Lowers WebView2's memory target while the main window is minimized.
//!
//! With the `Low` target WebView2 trims its working set and pages out what the hidden page does
//! not need; nothing changes on screen, and restoring the window sets `Normal` again.

use tauri::WebviewWindow;

#[cfg(windows)]
pub fn lower_when_minimized(window: &WebviewWindow) {
    use std::sync::atomic::{AtomicBool, Ordering};

    let handle = window.clone();
    let minimized = AtomicBool::new(false);
    window.on_window_event(move |event| {
        // Minimizing and restoring both arrive as a resize on Windows.
        if !matches!(event, tauri::WindowEvent::Resized(_)) {
            return;
        }
        let now = handle.is_minimized().unwrap_or(false);
        if minimized.swap(now, Ordering::SeqCst) != now {
            set_memory_target(&handle, now);
        }
    });
}

#[cfg(windows)]
fn set_memory_target(window: &WebviewWindow, low: bool) {
    let result = window.with_webview(move |webview| {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows_core::Interface;

        let level = if low {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
        } else {
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
        };
        // SAFETY: COM calls on the controller tauri hands us, on the thread it calls this from.
        // A WebView2 runtime older than ICoreWebView2_19 fails the cast and keeps its default.
        let applied = unsafe {
            webview
                .controller()
                .CoreWebView2()
                .and_then(|core| core.cast::<ICoreWebView2_19>())
                .and_then(|core| core.SetMemoryUsageTargetLevel(level))
        };
        if let Err(error) = applied {
            eprintln!("[webview] memory target not applied: {error}");
        }
    });
    if let Err(error) = result {
        eprintln!("[webview] memory target not applied: {error}");
    }
}

#[cfg(not(windows))]
pub fn lower_when_minimized(_window: &WebviewWindow) {}
