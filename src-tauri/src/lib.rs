mod agent_voice;
mod agents;
mod browser;
mod chat;
mod git;
mod integrations;
mod jev;
mod mcp;
pub mod orchestrator;
pub mod orchestrator_core;
mod plugins;
mod process;
mod projects;
mod pty;
mod remote;
mod sessions;
mod system;
mod usage;
mod voice_engine;
mod voice_hud;
mod voice_providers;
mod voice_servers;

use crate::pty::{PtySession, PtySessions};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};

/// What the opacity setting does to the main window's extended style. A layered window is composed
/// by DWM through an extra copy with per-window alpha, which also covers the WebView2 surface, so it
/// costs on every frame even at full opacity. The style is therefore only added below 100 %, and
/// taken off again only when this setting was what added it.
#[cfg_attr(not(windows), allow(dead_code))]
#[derive(Debug, PartialEq, Eq)]
enum LayeredChange {
    /// Make the window layered (if it is not yet) and set this alpha.
    Translucent(u8),
    /// Full opacity after a translucent setting: drop the layered style.
    Restore,
    /// Full opacity and the setting never made the window layered: leave it alone.
    Untouched,
}

#[cfg_attr(not(windows), allow(dead_code))]
fn layered_change(opacity: f64, made_layered: bool) -> LayeredChange {
    let alpha = (opacity.clamp(0.6, 1.0) * 255.0).round() as u8;
    match (alpha, made_layered) {
        (u8::MAX, true) => LayeredChange::Restore,
        (u8::MAX, false) => LayeredChange::Untouched,
        (alpha, _) => LayeredChange::Translucent(alpha),
    }
}

#[cfg(windows)]
static OPACITY_MADE_LAYERED: std::sync::atomic::AtomicBool =
    std::sync::atomic::AtomicBool::new(false);

#[cfg(windows)]
#[tauri::command]
fn set_window_opacity(window: tauri::WebviewWindow, opacity: f64) -> Result<(), String> {
    use std::sync::atomic::Ordering;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        GetWindowLongW, SetLayeredWindowAttributes, SetWindowLongW, SetWindowPos, GWL_EXSTYLE,
        LWA_ALPHA, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_NOZORDER,
        WS_EX_LAYERED,
    };

    let hwnd = window.hwnd().map_err(|error| error.to_string())?.0;
    let made_layered = OPACITY_MADE_LAYERED.load(Ordering::SeqCst);

    unsafe {
        let style = GetWindowLongW(hwnd, GWL_EXSTYLE);
        match layered_change(opacity, made_layered) {
            LayeredChange::Untouched => {}
            LayeredChange::Restore => {
                SetWindowLongW(hwnd, GWL_EXSTYLE, style & !(WS_EX_LAYERED as i32));
                // Windows asks for a frame refresh after the style is removed, or the last
                // translucent frame can linger until the next repaint.
                SetWindowPos(
                    hwnd,
                    std::ptr::null_mut(),
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
                OPACITY_MADE_LAYERED.store(false, Ordering::SeqCst);
            }
            LayeredChange::Translucent(alpha) => {
                SetWindowLongW(hwnd, GWL_EXSTYLE, style | WS_EX_LAYERED as i32);
                OPACITY_MADE_LAYERED.store(true, Ordering::SeqCst);
                if SetLayeredWindowAttributes(hwnd, 0, alpha, LWA_ALPHA) == 0 {
                    return Err(std::io::Error::last_os_error().to_string());
                }
            }
        }
    }
    Ok(())
}

#[cfg(not(windows))]
#[tauri::command]
fn set_window_opacity(_window: tauri::WebviewWindow, _opacity: f64) -> Result<(), String> {
    Err("Window opacity is currently supported on Windows only".into())
}

#[cfg(any(debug_assertions, desktop))]
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let args: Vec<String> = std::env::args().collect();
    let action = agents::cli_launch::parse_cli_action(&args);
    if let Some(exit) = agents::cli_launch::cli_immediate_exit(action) {
        agents::cli_launch::attach_parent_console();
        agents::cli_launch::write_cli_exit(&exit);
        std::process::exit(exit.code);
    }

    // Work around known Wayland/DMABUF WebKitGTK rendering bugs ("Error 71") on Linux:
    // https://v2.tauri.app/develop/debug/linux-graphics/
    #[cfg(target_os = "linux")]
    std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");

    process::child_env::prepare_process_environment();
    system::logging::install_panic_hook();

    // Built once and handed to `build()` below: `generate_context!` embeds the
    // whole frontend bundle, so expanding it twice would duplicate it.
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();

    if action == agents::cli_launch::CliAction::Update {
        agents::cli_launch::attach_parent_console();
        let exit = agents::cli_launch::run_cli_update(context);
        agents::cli_launch::write_cli_exit(&exit);
        std::process::exit(exit.code);
    }

    // `tauri-plugin-single-instance` exits the second process with status 0 and
    // prints nothing, so a stale owner looks exactly like a broken install.
    // Report what is about to happen while this process can still write to the
    // terminal that started it. See single_instance_probe.rs.
    #[cfg(target_os = "linux")]
    {
        use system::single_instance_probe::ProbeOutcome;

        // The identifier comes from the same context the plugin reads, so
        // `--config tauri.dev.json` and release builds probe the name that is
        // actually registered.
        match system::single_instance_probe::probe(&context.config().identifier) {
            ProbeOutcome::HandoffAccepted { pid } => {
                let owner = match pid {
                    Some(pid) => format!("pid {pid}"),
                    None => "another process".to_string(),
                };
                eprintln!(
                    "[single-instance] Alethe is already running ({owner}); focusing its window."
                );
            }
            ProbeOutcome::StaleOwner { pid } => {
                let owner = match pid {
                    Some(pid) => format!("Process {pid}"),
                    None => "A process".to_string(),
                };
                eprintln!(
                    "[single-instance] {owner} holds the D-Bus name but did not answer within \
                     1s, so no window will open. End the stuck instance \
                     (`busctl --user list | grep alethe`) and try again."
                );
                std::process::exit(1);
            }
            ProbeOutcome::NameFree | ProbeOutcome::Inconclusive => {}
        }
    }

    pty::install_kill_on_close_guard();
    let sessions: PtySessions = Arc::new(Mutex::new(HashMap::<String, PtySession>::new()));
    let browser_session_state = browser::session::BrowserSessionState::default();
    let browser_pane_state = browser::pane::BrowserPaneState::default();
    let codex_app_server_state = agents::codex_app_server::CodexAppServerState::default();
    let sessions_for_resources = Arc::clone(&sessions);
    let resource_supervisor = Arc::new(process::resources::ResourceSupervisor::default());
    let resource_supervisor_for_setup = Arc::clone(&resource_supervisor);

    let mut builder = tauri::Builder::default()
        .manage(sessions.clone())
        .manage(browser_session_state)
        .manage(browser_pane_state)
        .manage(codex_app_server_state)
        .manage(chat::ChatState::default())
        .manage(remote::hub())
        .manage(resource_supervisor)
        .manage(system::filesystem::FileWatchers::default())
        .manage(integrations::discord::DiscordPresence::new())
        .manage(projects::planning::PlanningWatchers::default())
        .manage(agents::cli_launch::PendingOpen::default())
        .manage(orchestrator::OrchestratorState::default())
        .manage(integrations::router9::Router9Process::default())
        .manage(agents::ai_memory::AiMemoryProcess::default())
        .manage(voice_engine::VoiceEngine::default())
        .manage(system::release_install::PendingRelease::default())
        .manage(voice_hud::StateStore::default())
        .manage(voice_hud::ShortcutState::default())
        .manage(voice_hud::HudWindowState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(
            tauri_plugin_global_shortcut::Builder::new()
                .with_handler(voice_hud::on_shortcut)
                .build(),
        )
        .register_uri_scheme_protocol("alethe-plugin", |ctx, request| {
            plugins::assets::serve(ctx.app_handle(), &request)
        });

    #[cfg(desktop)]
    {
        builder = system::desktop_window::with_desktop_plugins(builder);
    }

    builder
        .setup(move |app| {
            #[cfg(debug_assertions)]
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.set_title("(DEV) Alethe");
            }

            #[cfg(target_os = "linux")]
            if let Some(window) = app.get_webview_window("main") {
                match image::load_from_memory(include_bytes!("../icons/128x128.png")) {
                    Ok(decoded) => {
                        let rgba = decoded.to_rgba8();
                        let (width, height) = rgba.dimensions();
                        let icon = tauri::image::Image::new_owned(rgba.into_raw(), width, height);
                        if let Err(error) = window.set_icon(icon) {
                            eprintln!("[icon] could not set the window icon: {error}");
                        }
                    }
                    Err(error) => eprintln!("[icon] could not decode the embedded icon: {error}"),
                }
                // Required for getUserMedia / voice dictation on WebKitGTK.
                browser::webview_media::prepare_main_window(&window);
            }

            #[cfg(not(target_os = "linux"))]
            if let Some(window) = app.get_webview_window("main") {
                browser::webview_media::prepare_main_window(&window);
            }
            system::logging::set_logs_dir(app.handle());
            if let Ok(dir) = system::paths::profile_data_dir(app.handle()) {
                process::tree::set_roots_file_dir(dir);
            }
            process::crash_watch::start(app.handle().clone());
            let startup_app = app.handle().clone();
            let _ = std::thread::Builder::new()
                .name("alethe-startup-housekeeping".to_string())
                .spawn(move || {
                    process::crash_watch::check_previous_session();
                    pty::cleanup_orphan_scrollback(&startup_app);
                    chat::store::sweep_old_attachments(&startup_app);
                    process::tree::start_orphan_sweeper();
                    // Keep the terminal launcher available after installation.
                    #[cfg(not(debug_assertions))]
                    let _ = agents::cli_shim::cli_shim_install();
                    agents::opencode_bridge::ensure_installed();
                });
            // `alethe <path>` launched while the app was closed: capture the target now.
            agents::cli_launch::capture_cold_start(app.handle());
            system::event_bus::set_app_handle(app.handle().clone());

            process::resources::start(
                app.handle().clone(),
                Arc::clone(&sessions_for_resources),
                Arc::clone(&resource_supervisor_for_setup),
            );

            agents::events::start_listener(app.handle().clone());

            sessions::watcher::start_watcher(app.handle().clone());

            // Multi-Agent & Telemetry Event Loops
            system::telemetry::start_telemetry_watcher(app.handle().clone());
            projects::planning::start_planning_autocommit_loop();
            process::scheduler::start_scheduler_event_loop();
            process::supervisor::start_supervisor_event_loop();

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            agents::events::agent_hooks_settings_path,
            agents::events::codex_hooks_config_write,
            agents::events::codex_mcp_config_write,
            agents::events::agent_hooks_endpoint,
            agents::events::agent_hooks_token,
            agents::events::canvas_mirror::set_agent_canvas_mirror,
            agents::events::canvas_mirror::agent_canvas_mirror,
            agents::events::agent_permission_decide,
            agents::events::voice_set_targets,
            agents::folder_trust::codex_trusts_folder,
            agents::folder_trust::trusted_folder_choice,
            agents::events::agent_voice_hooked_ptys,
            voice_hud::voice_hud_show,
            voice_hud::voice_hud_hide,
            voice_hud::voice_hud_publish,
            voice_hud::voice_hud_snapshot,
            voice_hud::voice_hud_action,
            voice_hud::voice_hud_moved,
            voice_hud::voice_shortcut_set,
            orchestrator::orchestrator_mcp_config_path,
            orchestrator::orchestrator_jobs,
            orchestrator::orchestrator_set_concurrency,
            orchestrator::orchestrator_apply_settings,
            orchestrator::orchestrator_codex_models,
            orchestrator::orchestrator_playbooks,
            orchestrator::orchestrator_save_playbooks,
            orchestrator::orchestrator_reset_playbooks,
            orchestrator::orchestrator_set_playbooks,
            orchestrator::orchestrator_set_agent_fitness,
            orchestrator::orchestrator_set_rule_sets,
            orchestrator::orchestrator_default_rule_sets,
            orchestrator::orchestrator_message,
            orchestrator::orchestrator_restart,
            orchestrator::open_orchestration_window,
            orchestrator::orchestrator_answer,
            orchestrator::orchestrator_job_diff,
            orchestrator::orchestrator_job_activity,
            orchestrator::orchestrator_cancel_job,
            orchestrator::orchestrator_clear_finished,
            orchestrator::orchestrator_shell_output,
            orchestrator::orchestrator_shell_stop,
            orchestrator::orchestrator_shell_restart,
            orchestrator::orchestrator_shell_remove,
            browser::session::browser_session_start,
            browser::session::browser_session_stop,
            browser::session::browser_session_status,
            browser::session::playwright_mcp_config_path,
            browser::pane::browser_pane_open,
            browser::pane::browser_pane_close,
            browser::pane::browser_pane_navigate,
            browser::pane::browser_pane_reload,
            browser::pane::browser_pane_history,
            browser::pane::browser_pane_resize,
            browser::pane::browser_pane_set_streaming,
            browser::pane::browser_pane_mouse,
            browser::pane::browser_pane_key,
            browser::pane::browser_pane_observe,
            browser::pane::browser_pane_targets,
            browser::pane::browser_pane_watch,
            browser::pane::browser_pane_close_target,
            agents::codex_app_server::codex_app_server_start,
            agents::codex_app_server::codex_app_server_send,
            agents::codex_app_server::codex_app_server_stop,
            chat::chat_start,
            chat::chat_send,
            chat::chat_write,
            chat::chat_attachment_info,
            chat::chat_read_image,
            chat::chat_save_attachment,
            chat::chat_claude_models,
            chat::chat_claude_catalog,
            chat::chat_list_files,
            chat::chat_interrupt,
            chat::chat_stop,
            chat::chat_scratch_dir,
            chat::store::chat_store_load,
            chat::store::chat_store_save,
            chat::chat_session_history,
            chat::chat_shell_run,
            chat::chat_shell_cancel,
            usage::activity_stats::record_activity_samples,
            usage::activity_stats::get_activity_summary,
            usage::activity_stats::clear_activity_stats,
            agents::library::list_installed_agents,
            agents::library::install_agent,
            agents::library::uninstall_agent,
            agents::economy::set_economy_agents,
            agents::economy::economy_agents_enabled,
            agents::custom_icons::import_custom_agent_icon,
            agents::custom_icons::custom_agent_icon_data_url,
            agents::custom_icons::remove_custom_agent_icon,
            system::filesystem::list_directory,
            system::filesystem::browse_directory,
            system::filesystem::home_directory,
            system::filesystem::read_text_file,
            system::filesystem::write_text_file,
            system::filesystem::find_relative_path,
            system::filesystem::write_project_marker,
            system::filesystem::read_project_marker,
            system::filesystem::rename_filesystem_entry,
            system::filesystem::delete_filesystem_entry,
            system::filesystem::ensure_todo_template,
            system::filesystem::watch_file,
            system::filesystem::unwatch_file,
            pty::gate::pty_exists,
            pty::spawn_pty,
            pty::attach_pty,
            pty::clear_pty_scrollback,
            pty::restart_pty,
            pty::write_pty,
            remote::remote_control_connected_devices,
            remote::remote_control_info,
            remote::remote_control_open_pairing,
            remote::remote_control_close_pairing,
            remote::remote_control_revoke,
            remote::remote_control_revoke_device,
            remote::remote_control_set_max_devices,
            remote::remote_control_set_session_expiry,
            remote::remote_control_set_read_only,
            remote::remote_control_set_shell_input,
            remote::remote_control_set_enabled,
            remote::remote_control_tailscale_status,
            remote::remote_control_set_reach_mode,
            remote::computers::linked_computers_list,
            remote::computers::linked_computers_status,
            remote::computers::linked_computers_connect,
            remote::computers::linked_computers_remove,
            remote::computers::linked_computers_set_allowed,
            remote::computers::linked_computers_set_active,
            remote::computers::link_desk,
            remote::computers::link_desk_set_open,
            remote::computers::link_desk_ask,
            remote::computers::link_desk_confirm,
            remote::computers::link_desk_cancel,
            remote::computers::link_desk_answer,
            orchestrator::workspace_host::workspace_control_reply,
            pty::resize_pty,
            pty::kill_pty,
            pty::kill_ptys,
            pty::suspend_pty,
            pty::get_pty_cwd,
            pty::gate::set_pty_read_state,
            pty::gate::set_pty_visible,
            pty::gate::resume_pty_output,
            pty::output::connect_pty_output,
            pty::output::disconnect_pty_output,
            pty::set_pty_priority,
            pty::list_pty_processes,
            process::resource_manager::get_resource_metrics,
            process::tree::get_pty_tree_info,
            process::tree::kill_pty_tree_cmd,
            process::leftovers::list_leftover_processes,
            process::leftovers::kill_leftover_process,
            projects::load_projects,
            projects::save_projects,
            projects::backup_corrupt_projects,
            projects::clone_github_repo,
            agents::cli_resolver::discover_provider_models,
            projects::profiles::list_profiles,
            projects::profiles::list_profile_summaries,
            projects::profiles::get_active_profile,
            projects::profiles::set_active_profile,
            projects::profiles::create_profile,
            projects::profiles::rename_profile,
            projects::profiles::delete_profile,
            agents::cli_resolver::find_cli_launcher,
            agents::cli_resolver::refresh_cli_launcher,
            system::wsl::list_wsl_distros,
            system::wsl::find_wsl_cli,
            system::wsl::wsl_distro_home,
            system::wsl::set_wsl_integration_enabled,
            agents::cli_resolver::probe_install_toolchain,
            agents::cli_resolver::agent_cli_version,
            agents::cli_launch::cli_take_pending_open,
            agents::cli_shim::cli_shim_status,
            agents::cli_shim::cli_shim_install,
            agents::cli_shim::cli_shim_uninstall,
            projects::backup::export_backup,
            projects::backup::export_profile_backup,
            projects::backup::import_backup,
            system::release_install::download_update,
            system::release_install::download_release,
            system::release_install::install_downloaded_release,
            git::github_sync::github_sync_status,
            git::github_sync::github_sync_set_token,
            git::github_sync::github_sync_logout,
            git::github_sync::github_sync_push,
            git::github_sync::github_sync_pull,
            projects::cloud_sync::cloud_sync_status,
            projects::cloud_sync::cloud_sync_device_start,
            projects::cloud_sync::cloud_sync_device_finish,
            projects::cloud_sync::cloud_sync_logout,
            projects::cloud_sync::cloud_sync_me,
            projects::cloud_sync::cloud_sync_manifest,
            projects::cloud_sync::cloud_sync_get,
            projects::cloud_sync::cloud_sync_put,
            projects::cloud_sync::cloud_sync_revisions,
            projects::cloud_sync::cloud_sync_revision,
            projects::cloud_sync::cloud_sync_devices,
            projects::cloud_sync::cloud_sync_revoke_device,
            projects::cloud_sync::cloud_sync_delete_account,
            projects::cloud_sync::cloud_sync_export_account,
            projects::cloud_sync::cloud_billing_checkout,
            projects::cloud_sync::cloud_billing_portal,
            projects::cloud_sync::cloud_billing_refresh,
            projects::cloud_sync::cloud_sync_state_read,
            projects::cloud_sync::cloud_sync_machine,
            projects::cloud_sync::cloud_sync_state_write,
            git::github_pr::github_pr_find,
            git::github_pr::github_pr_merge,
            git::github_pr::github_pr_list_mine,
            git::control::git_init,
            git::control::git_status,
            git::control::git_diff,
            git::control::git_stage,
            git::control::git_unstage,
            git::control::git_discard,
            git::control::git_commit,
            git::control::git_push,
            git::control::git_pull,
            git::control::git_list_branches,
            git::control::discover::git_discover_repositories,
            git::control::commit_suggest::git_suggest_commit_message,
            git::control::branch_switch::git_switch_branch,
            git::control::git_diff_summary,
            git::control::git_log_graph,
            git::control::git_show_commit_files,
            git::control::git_show_commit_message,
            git::control::git_create_branch_from_commit,
            git::control::git_cherry_pick_commit,
            git::control::git_revert_commit,
            git::control::git_reset_to_commit,
            git::control::git_incoming_outgoing,
            git::control::git_remote_origin,
            system::diagnostics::open_data_folder,
            system::diagnostics::open_spawn_log,
            system::diagnostics::open_in_file_explorer,
            system::diagnostics::open_in_vscode,
            system::diagnostics::open_in_browser,
            system::diagnostics::read_clipboard_text,
            system::diagnostics::write_clipboard_text,
            system::diagnostics::read_clipboard_payload,
            system::diagnostics::reset_app_data,
            system::diagnostics::wipe_all_app_data,
            system::diagnostics::open_logs_folder,
            system::diagnostics::export_logs,
            system::logging::record_frontend_error,
            system::logging::record_app_event,
            integrations::discord::set_discord_presence,
            integrations::discord::clear_discord_presence,
            system::stats::get_memory_stats,
            process::resources::get_runtime_snapshot,
            process::resources::set_resource_policy,
            process::resources::update_pty_runtime_meta,
            integrations::spotify::spotify_login,
            integrations::spotify::spotify_logout,
            integrations::spotify::spotify_status,
            integrations::spotify::spotify_get_current,
            sessions::claude::snapshot_claude_sessions,
            sessions::claude::claude_session_exists,
            sessions::claude::list_claude_sessions,
            sessions::claude::get_claude_session_title,
            sessions::claude::get_claude_activity,
            sessions::claude::get_multi_agent_activity,
            sessions::codex::snapshot_codex_sessions,
            sessions::codex::get_codex_session_title,
            agents::handoff::prepare_agent_handoff,
            agents::handoff::materialize_agent_handoff,
            agents::handoff::complete_agent_handoff,
            agents::handoff::prune_agent_handoffs,
            agents::handoff::agent_transcript_snapshot,
            sessions::antigravity::snapshot_antigravity_sessions,
            sessions::cursor::create_cursor_chat,
            usage::claude::get_claude_usage,
            usage::codex::get_codex_usage,
            usage::codex::consume_codex_reset_credit,
            usage::antigravity::get_antigravity_usage,
            usage::kimi::get_kimi_usage,
            usage::openrouter::get_openrouter_usage,
            usage::openrouter::openrouter_set_management_key,
            usage::openrouter::openrouter_delete_management_key,
            usage::agent_cost::get_session_cost,
            usage::agent_cost::get_transcript_cost,
            usage::agent_cost::get_model_pricing,
            usage::agent_cost::get_opencode_usage_summary,
            process::crash_watch::get_last_crash_report,
            process::crash_watch::get_job_guard_status,
            set_window_opacity,
            jev::jev_decide,
            agent_voice::agent_voice_key_status,
            agent_voice::agent_voice_set_key,
            agent_voice::agent_voice_tts,
            voice_engine::commands::speech_list_models,
            voice_engine::commands::speech_list_input_devices,
            voice_engine::commands::speech_model_states,
            voice_engine::commands::speech_download_model,
            voice_engine::commands::speech_pause_download,
            voice_engine::commands::speech_cancel_download,
            voice_engine::commands::speech_delete_model,
            voice_engine::commands::speech_start_capture,
            voice_engine::commands::speech_capture_level,
            voice_engine::commands::speech_vad_status,
            voice_engine::commands::speech_prepare_vad,
            voice_engine::commands::speech_stop_capture,
            voice_engine::commands::speech_prepare,
            voice_engine::commands::speech_stop_and_transcribe,
            voice_engine::commands::speech_transcribe_partial,
            voice_engine::commands::speech_transcribe,
            voice_engine::commands::speech_hub_search,
            voice_engine::commands::speech_hub_resolve,
            voice_engine::commands::tts_speak,
            voice_engine::commands::tts_prefetch,
            voice_engine::commands::tts_stop,
            voice_engine::commands::tts_pause,
            voice_engine::commands::tts_resume,
            voice_engine::commands::tts_set_muted,
            voice_engine::commands::tts_voices,
            voice_providers::keys::voice_provider_key_status,
            voice_providers::keys::voice_provider_set_key,
            voice_providers::keys::voice_provider_delete_key,
            voice_providers::keys::voice_provider_test,
            voice_providers::commands::voice_provider_catalog,
            voice_providers::commands::voice_openrouter_models,
            voice_servers::commands::voice_servers_list,
            voice_servers::commands::voice_servers_save,
            voice_servers::commands::voice_servers_delete,
            voice_engine::commands::voice_servers_test,
            quit_app,
            git::worktrees::worktree_provision,
            git::worktrees::worktree_list,
            git::worktrees::worktree_remove,
            git::worktrees::worktree_cleanup,
            git::worktrees::worktree_fetch_branch,
            git::worktrees::worktree_lock,
            git::worktrees::worktree_unlock,
            git::worktrees::worktree_commit_pending,
            git::worktrees::worktree_pending_changes,
            git::worktrees::worktree_commit_worktree,
            git::merge_analyzer::merge_analyze,
            git::conflict_resolution::merge_prepare,
            git::conflict_resolution::merge_validate,
            git::conflict_resolution::merge_finalize,
            git::conflict_resolution::merge_abort,
            git::conflict_resolution::merge_preflight_abort,
            git::conflict_resolution::merge_rebase_onto_target,
            git::conflict_resolution::merge_force_cleanup,
            system::event_bus::publish_event,
            system::telemetry::get_telemetry_metrics,
            system::telemetry::get_telemetry_traces,
            system::validation::run_validation,
            projects::planning::start_gsd_watcher,
            projects::planning::stop_gsd_watcher,
            projects::planning::planning_audit_record,
            projects::planning::planning_audit_history,
            projects::planning::set_planning_autocommit,
            projects::planning::get_planning_autocommit,
            projects::planning::list_project_plans,
            projects::planning_gate::read_planning_status,
            projects::planning_gate::read_gsd_child_session,
            projects::planning_gate::read_gsd_child_state,
            projects::planning_gate::read_gsd_child_busy,
            projects::planning_gate::read_gsd_child_error,
            projects::planning_gate::read_gsd_procedure,
            agents::opencode_gsd_plugin::gsd_opencode_plugin_write,
            process::scheduler::get_scheduler_tasks,
            process::scheduler::trigger_scheduler_tick,
            process::scheduler::cancel_task,
            projects::detector::detect_project_stack,
            projects::contract_check::contract_check,
            process::health_probe::health_probe,
            projects::graphify::graphify_ensure_graph,
            projects::graphify::graphify_detect,
            projects::graphify::graphify_mcp_config_path,
            projects::graphify::graphify_opencode_config_write,
            projects::graphify::graphify_codex_config_write,
            projects::graphify::graphify_read_graph,
            projects::graphify::graphify_snapshot,
            projects::graphify::graphify_list_snapshots,
            projects::graphify::graphify_diff_snapshot,
            projects::graphify::graphify_rollback,
            projects::graphify::graphify_prune_snapshots,
            agents::ai_memory::ai_memory_detect,
            agents::ai_memory::ai_memory_mcp_config_path,
            agents::ai_memory::ai_memory_opencode_config_write,
            agents::ai_memory::ai_memory_codex_config_write,
            integrations::router9_remote::router9_remote_key_status,
            integrations::router9_remote::router9_set_remote_key,
            agents::ai_memory::ai_memory_install,
            agents::ai_memory::ai_memory_start,
            agents::ai_memory::ai_memory_stop,
            agents::ai_memory::ai_memory_counts,
            integrations::router9::router9_status,
            integrations::router9::router9_install_command,
            integrations::router9::router9_uninstall_command,
            integrations::router9::router9_start,
            integrations::router9::router9_stop,
            plugins::plugins_list,
            plugins::plugins_disabled,
            plugins::plugins_enabled,
            plugins::plugins_dir,
            plugins::plugin_install,
            plugins::plugin_import_dir,
            plugins::plugin_uninstall,
            plugins::plugin_set_enabled,
            plugins::catalog::plugin_catalog,
            plugins::catalog::plugin_catalog_open,
            plugins::catalog::plugin_install_from_catalog,
            plugins::plugin_storage_read,
            plugins::plugin_storage_write,
            mcp::store::mcp_scan,
            mcp::store::mcp_config_paths,
            mcp::store::mcp_capabilities,
            mcp::store::mcp_upsert,
            mcp::store::mcp_remove,
            mcp::store::mcp_set_enabled,
            mcp::store::mcp_reveal_env,
            mcp::store::mcp_sync,
            mcp::catalog::mcp_registry_search,
            mcp::health::mcp_health_check,
            plugins::skills::skills_scan,
            plugins::skills::skills_detail,
            plugins::skills::skills_uninstall,
            plugins::skills::skills_catalog,
            plugins::skills::skills_install_bundled,
            plugins::skills::skills_remove_bundled,
            sessions::opencode::snapshot_opencode_sessions,
            sessions::opencode::opencode_export_session,
        ])
        .build(context)
        .expect("error while building alethe")
        .run(move |_app_handle, event| {
            // The hidden voice HUD must not keep the process alive once the main window closes.
            if let tauri::RunEvent::WindowEvent {
                label,
                event: window_event,
                ..
            } = &event
            {
                if exits_with_window(label, window_event)
                    && !EXIT_REQUESTED.load(std::sync::atomic::Ordering::SeqCst)
                {
                    _app_handle.exit(0);
                }
            }

            // Tear down on ExitRequested: on Windows `Exit` can arrive late and leave shells alive.
            if let tauri::RunEvent::ExitRequested { .. } = event {
                EXIT_REQUESTED.store(true, std::sync::atomic::Ordering::SeqCst);
                system::app_exit::tear_down(_app_handle);
            }

            if let tauri::RunEvent::Exit = event {
                agents::events::cleanup_settings_files();
                process::crash_watch::mark_clean_exit();
            }
        });
}

/// Set once the app is exiting, so a window destroyed during the exit does not ask again.
static EXIT_REQUESTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The app has no use without its main window.
fn exits_with_window(label: &str, event: &tauri::WindowEvent) -> bool {
    label == "main" && matches!(event, tauri::WindowEvent::Destroyed)
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle, sessions: tauri::State<'_, PtySessions>) {
    // The teardown below waits a few seconds at most for process trees to die; hidden first, the
    // window does not sit frozen on screen meanwhile (#275).
    for window in app.webview_windows().values() {
        let _ = window.hide();
    }
    // The Windows job object remains the hard guarantee that descendants die with the app. The
    // best-effort explicit teardown runs in the background so a slow process tree cannot block exit.
    let started = std::time::Instant::now();
    let sessions = pty::kill_all_sessions_background(sessions.inner());
    let _ = system::logging::record_app_event(
        "app.quit".to_string(),
        format!(
            "sessions={sessions} teardown_ms={}",
            started.elapsed().as_millis()
        ),
    );
    process::crash_watch::mark_clean_exit();
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn full_opacity_leaves_the_window_unlayered() {
        assert_eq!(layered_change(1.0, false), LayeredChange::Untouched);
        assert_eq!(layered_change(1.4, false), LayeredChange::Untouched);
        assert_eq!(layered_change(0.999, false), LayeredChange::Untouched);
    }

    #[test]
    fn going_back_to_full_opacity_drops_the_layered_style() {
        assert_eq!(layered_change(1.0, true), LayeredChange::Restore);
    }

    #[test]
    fn translucency_is_clamped_like_before() {
        assert_eq!(layered_change(0.8, false), LayeredChange::Translucent(204));
        assert_eq!(layered_change(0.2, true), LayeredChange::Translucent(153));
    }

    #[test]
    fn only_destroying_the_main_window_exits() {
        assert!(exits_with_window("main", &tauri::WindowEvent::Destroyed));
        assert!(!exits_with_window(
            "voice-hud",
            &tauri::WindowEvent::Destroyed
        ));
        assert!(!exits_with_window(
            "orchestration-x",
            &tauri::WindowEvent::Destroyed
        ));
        assert!(!exits_with_window(
            "main",
            &tauri::WindowEvent::Focused(false)
        ));
    }

    #[test]
    fn rebuilt_path_is_non_empty_on_windows() {
        if !cfg!(windows) {
            return;
        }
        assert!(!agents::cli_resolver::build_rebuilt_path().is_empty());
    }

    /// Guards #275: the teardown waits for process trees to die, and a window still on screen
    /// during that wait looks frozen. It has to be hidden first, and the wait has to be logged.
    #[test]
    fn quitting_hides_the_window_before_waiting_on_the_teardown() {
        let source = include_str!("lib.rs");
        let body = source
            .split("fn quit_app(")
            .nth(1)
            .expect("quit_app exists");
        let body = &body[..body.find("\n}").expect("quit_app ends")];
        let hide = body.find(".hide()").expect("quit_app hides the windows");
        let teardown = body
            .find("kill_all_sessions_background")
            .expect("quit_app tears the terminals down");
        assert!(
            hide < teardown,
            "the windows must be hidden before the wait"
        );
        assert!(
            body.contains("\"app.quit\""),
            "the teardown time goes to app-events.log"
        );
    }
}
