use tauri::{AppHandle, Manager};

use crate::pty::PtySessions;
use crate::{
    agents::ai_memory, agents::events, browser::session, chat, integrations::router9,
    process::crash_watch, pty, system::logging, usage::activity_stats,
};

pub fn tear_down(app: &AppHandle) {
    // First, so phones hear the app is quitting before its terminals close.
    crate::remote::v2::shutdown();
    events::release_all_permissions(app);
    events::cleanup_settings_files();
    activity_stats::flush_pending();
    pty::kill_all_sessions_background(&app.state::<PtySessions>());
    chat::stop_all(&app.state::<chat::ChatState>());
    session::kill_running_session(&app.state::<session::BrowserSessionState>());
    router9::stop_managed(&app.state::<router9::Router9Process>());
    ai_memory::stop_managed(&app.state::<ai_memory::AiMemoryProcess>());
    app.state::<crate::voice_engine::VoiceEngine>().shutdown();
}

// The updater calls std::process::exit right after starting the installer, so no RunEvent fires
pub fn before_update_exit(app: &AppHandle) {
    let _ = logging::record_app_event("app.update_install".to_string(), String::new());
    tear_down(app);
    let_new_children_leave_job();
    crash_watch::mark_clean_exit();
    app.cleanup_before_exit();
}

// Without this the installer joins the kill-on-close job and dies as soon as the app exits
#[cfg(windows)]
fn let_new_children_leave_job() {
    use std::mem::{size_of, zeroed};
    use windows_sys::Win32::Foundation::HANDLE;
    use windows_sys::Win32::System::JobObjects::{
        JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
        JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK,
    };

    let Some(&job) = pty::PTY_JOB_HANDLE.get() else {
        return;
    };
    let applied = unsafe {
        let mut info: JOBOBJECT_EXTENDED_LIMIT_INFORMATION = zeroed();
        info.BasicLimitInformation.LimitFlags =
            JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK;
        SetInformationJobObject(
            job as HANDLE,
            JobObjectExtendedLimitInformation,
            (&info as *const JOBOBJECT_EXTENDED_LIMIT_INFORMATION).cast(),
            size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
        ) != 0
    };
    if !applied {
        eprintln!("[update] SetInformationJobObject failed; the installer may close with the app");
    }
}

#[cfg(not(windows))]
fn let_new_children_leave_job() {}
