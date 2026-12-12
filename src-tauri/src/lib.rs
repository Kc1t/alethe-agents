mod activity_stats;
mod agent_cost;
mod agent_events;
mod agent_library;
mod agent_voice;
mod ai_memory;
mod ai_memory_hooks;
mod antigravity_sessions;
mod antigravity_usage;
mod audio_out;
mod backup;
mod browser_pane;
mod browser_session;
mod cdp;
mod chat;
mod chat_history;
mod child_env;
mod claude_sessions;
mod claude_usage;
mod cli_launch;
mod cli_resolver;
mod cli_shim;
mod cloud_sync;
mod codex_app_server;
mod codex_sessions;
mod codex_usage;
mod conflict_resolution;
mod contract_check;
mod crash_watch;
mod cursor_sessions;
mod custom_agent_icons;
mod diagnostics;
mod discord_presence;
mod economy_agents;
mod event_bus;
mod filesystem;
mod git_control;
mod github_pr;
mod github_sync;
mod graphify;
mod handoff;
mod health_probe;
mod jev;
mod kimi_usage;
mod leftover_processes;
mod logging;
mod mcp_agents;
mod mcp_catalog;
mod mcp_health;
mod mcp_model;
mod mcp_store;
mod merge_analyzer;
mod opencode_bridge;
mod opencode_gsd_plugin;
mod opencode_sessions;
mod openrouter_usage;
pub mod orchestrator;
pub mod orchestrator_core;
mod orchestrator_setup;
mod orchestrator_shell_host;
mod paths;
mod planning;
mod planning_gate;
mod plugin_assets;
mod plugin_catalog;
mod plugin_package;
mod plugins;
mod process_tree;
mod profiles;
mod project_detector;
mod projects;
mod provider_common;
mod pty;
mod pty_gate;
mod pty_output;
mod pty_scrollback;
mod pty_wait;
mod release_install;
mod remote;
mod resource_manager;
mod resources;
mod router9;
mod router9_remote;
mod scheduler;
mod secure_store;
mod session_watcher;
// The handoff it reports goes over D-Bus, which only the Linux build links (zbus).
#[cfg(target_os = "linux")]
mod single_instance_probe;
mod skills;
mod speech;
mod speech_capture;
mod speech_cloud;
mod speech_download;
mod speech_hub;
mod speech_layout;
mod speech_vad;
mod spotify;
mod stats;
mod supervisor;
mod telemetry;
mod tts;
mod tts_local;
mod validation;
mod voice_hud;
mod voice_providers;
mod voice_servers;
mod webview_media;
mod worktrees;
mod wsl;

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
    let action = cli_launch::parse_cli_action(&args);
    if let Some(exit) = cli_launch::cli_immediate_exit(action) {
        cli_launch::attach_parent_console();
        cli_launch::write_cli_exit(&exit);
        std::process::exit(exit.code);
    }

    // Work around known Wayland/DMABUF WebKitGTK rendering bugs ("Error 71") on Linux:
    // https://v2.tauri.app/develop/debug/linux-graphics/
    #[cfg(target_os = "linux")]
    std::env::set_var("WEBKIT_DISABLE_DMABUF_RENDERER", "1");

    let _ = dotenvy::dotenv();
    // `npm run app` injects EDITOR=vi and GIT_EDITOR=true into the environment; strip those
    // exact npm defaults so child shells do not inherit unintended vi-mode settings.
    if std::env::var_os("npm_lifecycle_event").is_some() {
        if std::env::var("EDITOR").as_deref() == Ok("vi") {
            std::env::remove_var("EDITOR");
        }
        if std::env::var("GIT_EDITOR").as_deref() == Ok("true") {
            std::env::remove_var("GIT_EDITOR");
        }
    }

    logging::install_panic_hook();

    // Built once and handed to `build()` below: `generate_context!` embeds the
    // whole frontend bundle, so expanding it twice would duplicate it.
    let context: tauri::Context<tauri::Wry> = tauri::generate_context!();

    if action == cli_launch::CliAction::Update {
        cli_launch::attach_parent_console();
        let exit = cli_launch::run_cli_update(context);
        cli_launch::write_cli_exit(&exit);
        std::process::exit(exit.code);
    }

    // `tauri-plugin-single-instance` exits the second process with status 0 and
    // prints nothing, so a stale owner looks exactly like a broken install.
    // Report what is about to happen while this process can still write to the
    // terminal that started it. See single_instance_probe.rs.
    #[cfg(target_os = "linux")]
    {
        use single_instance_probe::ProbeOutcome;

        // The identifier comes from the same context the plugin reads, so
        // `--config tauri.dev.json` and release builds probe the name that is
        // actually registered.
        match single_instance_probe::probe(&context.config().identifier) {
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
    let browser_session_state = browser_session::BrowserSessionState::default();
    let browser_pane_state = browser_pane::BrowserPaneState::default();
    let codex_app_server_state = codex_app_server::CodexAppServerState::default();
    let sessions_for_exit = Arc::clone(&sessions);
    let sessions_for_resources = Arc::clone(&sessions);
    let resource_supervisor = Arc::new(resources::ResourceSupervisor::default());
    let resource_supervisor_for_setup = Arc::clone(&resource_supervisor);

    let mut builder = tauri::Builder::default()
        .manage(sessions.clone())
        .manage(browser_session_state)
        .manage(browser_pane_state)
        .manage(codex_app_server_state)
        .manage(chat::ChatState::default())
        .manage(remote::hub())
        .manage(resource_supervisor)
        .manage(filesystem::FileWatchers::default())
        .manage(discord_presence::DiscordPresence::new())
        .manage(planning::PlanningWatchers::default())
        .manage(cli_launch::PendingOpen::default())
        .manage(orchestrator::OrchestratorState::default())
        .manage(router9::Router9Process::default())
        .manage(ai_memory::AiMemoryProcess::default())
        .manage(speech::SpeechState::default())
        .manage(release_install::PendingRelease::default())
        .manage(speech_hub::HubState::default())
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
            plugin_assets::serve(ctx.app_handle(), &request)
        });

    #[cfg(desktop)]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            cli_launch::handle_second_instance(app, argv, cwd);
        }));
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
                webview_media::prepare_main_window(&window);
            }

            #[cfg(not(target_os = "linux"))]
            if let Some(window) = app.get_webview_window("main") {
                webview_media::prepare_main_window(&window);
            }
            logging::set_logs_dir(app.handle());
            if let Ok(dir) = paths::profile_data_dir(app.handle()) {
                process_tree::set_roots_file_dir(dir);
            }
            let startup_app = app.handle().clone();
            let _ = std::thread::Builder::new()
                .name("alethe-startup-housekeeping".to_string())
                .spawn(move || {
                    pty::cleanup_orphan_scrollback(&startup_app);
                    let _ = process_tree::sweep_orphans_from_previous_session();
                    process_tree::start_orphan_sweeper();
                    // Keep the terminal launcher available after installation.
                    #[cfg(not(debug_assertions))]
                    let _ = cli_shim::cli_shim_install();
                    opencode_bridge::ensure_installed();
                });
            // `alethe <path>` launched while the app was closed: capture the target now.
            cli_launch::capture_cold_start(app.handle());
            event_bus::set_app_handle(app.handle().clone());

            crash_watch::start(app.handle().clone());
            resources::start(
                app.handle().clone(),
                Arc::clone(&sessions_for_resources),
                Arc::clone(&resource_supervisor_for_setup),
            );

            agent_events::start_listener(app.handle().clone());

            session_watcher::start_watcher(app.handle().clone());

            // Multi-Agent & Telemetry Event Loops
            telemetry::start_telemetry_watcher(app.handle().clone());
            planning::start_planning_autocommit_loop();
            scheduler::start_scheduler_event_loop();
            supervisor::start_supervisor_event_loop();

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            agent_events::agent_hooks_settings_path,
            agent_events::codex_hooks_config_write,
            agent_events::codex_mcp_config_write,
            agent_events::agent_hooks_endpoint,
            agent_events::agent_hooks_token,
            agent_events::canvas_mirror::set_agent_canvas_mirror,
            agent_events::canvas_mirror::agent_canvas_mirror,
            agent_events::agent_permission_decide,
            agent_events::voice_set_targets,
            agent_events::agent_voice_hooked_ptys,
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
            browser_session::browser_session_start,
            browser_session::browser_session_stop,
            browser_session::browser_session_status,
            browser_session::playwright_mcp_config_path,
            browser_pane::browser_pane_open,
            browser_pane::browser_pane_close,
            browser_pane::browser_pane_navigate,
            browser_pane::browser_pane_reload,
            browser_pane::browser_pane_history,
            browser_pane::browser_pane_resize,
            browser_pane::browser_pane_set_streaming,
            browser_pane::browser_pane_mouse,
            browser_pane::browser_pane_key,
            browser_pane::browser_pane_observe,
            browser_pane::browser_pane_targets,
            browser_pane::browser_pane_watch,
            browser_pane::browser_pane_close_target,
            codex_app_server::codex_app_server_start,
            codex_app_server::codex_app_server_send,
            codex_app_server::codex_app_server_stop,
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
            activity_stats::record_activity_samples,
            activity_stats::get_activity_summary,
            activity_stats::clear_activity_stats,
            agent_library::list_installed_agents,
            agent_library::install_agent,
            agent_library::uninstall_agent,
            economy_agents::set_economy_agents,
            economy_agents::economy_agents_enabled,
            custom_agent_icons::import_custom_agent_icon,
            custom_agent_icons::custom_agent_icon_data_url,
            custom_agent_icons::remove_custom_agent_icon,
            filesystem::list_directory,
            filesystem::browse_directory,
            filesystem::home_directory,
            filesystem::read_text_file,
            filesystem::write_text_file,
            filesystem::find_relative_path,
            filesystem::write_project_marker,
            filesystem::read_project_marker,
            filesystem::rename_filesystem_entry,
            filesystem::delete_filesystem_entry,
            filesystem::ensure_todo_template,
            filesystem::watch_file,
            filesystem::unwatch_file,
            pty_gate::pty_exists,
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
            pty::resize_pty,
            pty::kill_pty,
            pty::kill_ptys,
            pty::suspend_pty,
            pty::get_pty_cwd,
            pty_gate::set_pty_read_state,
            pty_gate::set_pty_visible,
            pty_gate::resume_pty_output,
            pty_output::connect_pty_output,
            pty_output::disconnect_pty_output,
            pty::set_pty_priority,
            pty::list_pty_processes,
            resource_manager::get_resource_metrics,
            process_tree::get_pty_tree_info,
            process_tree::kill_pty_tree_cmd,
            leftover_processes::list_leftover_processes,
            leftover_processes::kill_leftover_process,
            projects::load_projects,
            projects::save_projects,
            projects::backup_corrupt_projects,
            projects::clone_github_repo,
            cli_resolver::discover_provider_models,
            profiles::list_profiles,
            profiles::list_profile_summaries,
            profiles::get_active_profile,
            profiles::set_active_profile,
            profiles::create_profile,
            profiles::rename_profile,
            profiles::delete_profile,
            cli_resolver::find_cli_launcher,
            cli_resolver::refresh_cli_launcher,
            wsl::list_wsl_distros,
            wsl::find_wsl_cli,
            wsl::wsl_distro_home,
            wsl::set_wsl_integration_enabled,
            cli_resolver::probe_install_toolchain,
            cli_resolver::agent_cli_version,
            cli_launch::cli_take_pending_open,
            cli_shim::cli_shim_status,
            cli_shim::cli_shim_install,
            cli_shim::cli_shim_uninstall,
            backup::export_backup,
            backup::export_profile_backup,
            backup::import_backup,
            release_install::download_release,
            release_install::install_downloaded_release,
            github_sync::github_sync_status,
            github_sync::github_sync_set_token,
            github_sync::github_sync_logout,
            github_sync::github_sync_push,
            github_sync::github_sync_pull,
            cloud_sync::cloud_sync_status,
            cloud_sync::cloud_sync_device_start,
            cloud_sync::cloud_sync_device_finish,
            cloud_sync::cloud_sync_logout,
            cloud_sync::cloud_sync_me,
            cloud_sync::cloud_sync_manifest,
            cloud_sync::cloud_sync_get,
            cloud_sync::cloud_sync_put,
            cloud_sync::cloud_sync_revisions,
            cloud_sync::cloud_sync_revision,
            cloud_sync::cloud_sync_devices,
            cloud_sync::cloud_sync_revoke_device,
            cloud_sync::cloud_sync_delete_account,
            cloud_sync::cloud_sync_export_account,
            cloud_sync::cloud_billing_checkout,
            cloud_sync::cloud_billing_portal,
            cloud_sync::cloud_billing_refresh,
            cloud_sync::cloud_sync_state_read,
            cloud_sync::cloud_sync_machine,
            cloud_sync::cloud_sync_state_write,
            github_pr::github_pr_find,
            github_pr::github_pr_merge,
            github_pr::github_pr_list_mine,
            git_control::git_init,
            git_control::git_status,
            git_control::git_diff,
            git_control::git_stage,
            git_control::git_unstage,
            git_control::git_discard,
            git_control::git_commit,
            git_control::git_push,
            git_control::git_pull,
            git_control::git_list_branches,
            git_control::git_diff_summary,
            git_control::git_log_graph,
            git_control::git_show_commit_files,
            git_control::git_show_commit_message,
            git_control::git_create_branch_from_commit,
            git_control::git_cherry_pick_commit,
            git_control::git_revert_commit,
            git_control::git_reset_to_commit,
            git_control::git_incoming_outgoing,
            git_control::git_remote_origin,
            diagnostics::open_data_folder,
            diagnostics::open_spawn_log,
            diagnostics::open_in_file_explorer,
            diagnostics::open_in_vscode,
            diagnostics::open_in_browser,
            diagnostics::read_clipboard_text,
            diagnostics::write_clipboard_text,
            diagnostics::read_clipboard_payload,
            diagnostics::reset_app_data,
            diagnostics::wipe_all_app_data,
            diagnostics::open_logs_folder,
            diagnostics::export_logs,
            logging::record_frontend_error,
            logging::record_app_event,
            discord_presence::set_discord_presence,
            discord_presence::clear_discord_presence,
            stats::get_memory_stats,
            resources::get_runtime_snapshot,
            resources::set_resource_policy,
            resources::update_pty_runtime_meta,
            spotify::spotify_login,
            spotify::spotify_logout,
            spotify::spotify_status,
            spotify::spotify_get_current,
            claude_sessions::snapshot_claude_sessions,
            claude_sessions::claude_session_exists,
            claude_sessions::list_claude_sessions,
            claude_sessions::get_claude_session_title,
            claude_sessions::get_claude_activity,
            claude_sessions::get_multi_agent_activity,
            codex_sessions::snapshot_codex_sessions,
            codex_sessions::get_codex_session_title,
            handoff::prepare_agent_handoff,
            handoff::materialize_agent_handoff,
            handoff::complete_agent_handoff,
            handoff::prune_agent_handoffs,
            handoff::agent_transcript_snapshot,
            antigravity_sessions::snapshot_antigravity_sessions,
            cursor_sessions::create_cursor_chat,
            claude_usage::get_claude_usage,
            codex_usage::get_codex_usage,
            codex_usage::consume_codex_reset_credit,
            antigravity_usage::get_antigravity_usage,
            kimi_usage::get_kimi_usage,
            openrouter_usage::get_openrouter_usage,
            openrouter_usage::openrouter_set_management_key,
            openrouter_usage::openrouter_delete_management_key,
            agent_cost::get_session_cost,
            agent_cost::get_transcript_cost,
            agent_cost::get_model_pricing,
            agent_cost::get_opencode_usage_summary,
            crash_watch::get_last_crash_report,
            crash_watch::get_job_guard_status,
            set_window_opacity,
            jev::jev_decide,
            agent_voice::agent_voice_key_status,
            agent_voice::agent_voice_set_key,
            agent_voice::agent_voice_tts,
            speech::speech_list_models,
            speech::speech_list_input_devices,
            speech::speech_model_states,
            speech::speech_download_model,
            speech::speech_pause_download,
            speech::speech_cancel_download,
            speech::speech_delete_model,
            speech::speech_start_capture,
            speech::speech_capture_level,
            speech::speech_vad_status,
            speech::speech_prepare_vad,
            speech::speech_stop_capture,
            speech::speech_prepare,
            speech::speech_stop_and_transcribe,
            speech::speech_transcribe_partial,
            speech::speech_transcribe,
            speech_hub::speech_hub_search,
            speech_hub::speech_hub_resolve,
            tts::tts_speak,
            tts::tts_prefetch,
            tts::tts_stop,
            tts::tts_pause,
            tts::tts_resume,
            tts::tts_set_muted,
            tts::tts_voices,
            voice_providers::keys::voice_provider_key_status,
            voice_providers::keys::voice_provider_set_key,
            voice_providers::keys::voice_provider_delete_key,
            voice_providers::keys::voice_provider_test,
            voice_providers::catalog::voice_provider_catalog,
            voice_providers::openrouter::voice_openrouter_models,
            voice_servers::commands::voice_servers_list,
            voice_servers::commands::voice_servers_save,
            voice_servers::commands::voice_servers_delete,
            voice_servers::commands::voice_servers_test,
            quit_app,
            worktrees::worktree_provision,
            worktrees::worktree_list,
            worktrees::worktree_remove,
            worktrees::worktree_cleanup,
            worktrees::worktree_fetch_branch,
            worktrees::worktree_lock,
            worktrees::worktree_unlock,
            worktrees::worktree_commit_pending,
            worktrees::worktree_pending_changes,
            worktrees::worktree_commit_worktree,
            merge_analyzer::merge_analyze,
            conflict_resolution::merge_prepare,
            conflict_resolution::merge_validate,
            conflict_resolution::merge_finalize,
            conflict_resolution::merge_abort,
            conflict_resolution::merge_preflight_abort,
            conflict_resolution::merge_rebase_onto_target,
            conflict_resolution::merge_force_cleanup,
            event_bus::publish_event,
            telemetry::get_telemetry_metrics,
            telemetry::get_telemetry_traces,
            validation::run_validation,
            planning::start_gsd_watcher,
            planning::stop_gsd_watcher,
            planning::planning_audit_record,
            planning::planning_audit_history,
            planning::set_planning_autocommit,
            planning::get_planning_autocommit,
            planning::list_project_plans,
            planning_gate::read_planning_status,
            planning_gate::read_gsd_child_session,
            planning_gate::read_gsd_child_state,
            planning_gate::read_gsd_child_busy,
            planning_gate::read_gsd_child_error,
            planning_gate::read_gsd_procedure,
            opencode_gsd_plugin::gsd_opencode_plugin_write,
            scheduler::get_scheduler_tasks,
            scheduler::trigger_scheduler_tick,
            scheduler::cancel_task,
            project_detector::detect_project_stack,
            contract_check::contract_check,
            health_probe::health_probe,
            graphify::graphify_ensure_graph,
            graphify::graphify_detect,
            graphify::graphify_mcp_config_path,
            graphify::graphify_opencode_config_write,
            graphify::graphify_codex_config_write,
            graphify::graphify_read_graph,
            graphify::graphify_snapshot,
            graphify::graphify_list_snapshots,
            graphify::graphify_diff_snapshot,
            graphify::graphify_rollback,
            graphify::graphify_prune_snapshots,
            ai_memory::ai_memory_detect,
            ai_memory::ai_memory_mcp_config_path,
            ai_memory::ai_memory_opencode_config_write,
            ai_memory::ai_memory_codex_config_write,
            router9_remote::router9_remote_key_status,
            router9_remote::router9_set_remote_key,
            ai_memory::ai_memory_install,
            ai_memory::ai_memory_start,
            ai_memory::ai_memory_stop,
            ai_memory::ai_memory_counts,
            router9::router9_status,
            router9::router9_install_command,
            router9::router9_uninstall_command,
            router9::router9_start,
            router9::router9_stop,
            plugins::plugins_list,
            plugins::plugins_disabled,
            plugins::plugins_dir,
            plugins::plugin_install,
            plugins::plugin_import_dir,
            plugins::plugin_uninstall,
            plugins::plugin_set_enabled,
            plugin_catalog::plugin_catalog,
            plugin_catalog::plugin_catalog_open,
            plugin_catalog::plugin_install_from_catalog,
            plugins::plugin_storage_read,
            plugins::plugin_storage_write,
            mcp_store::mcp_scan,
            mcp_store::mcp_config_paths,
            mcp_store::mcp_capabilities,
            mcp_store::mcp_upsert,
            mcp_store::mcp_remove,
            mcp_store::mcp_set_enabled,
            mcp_store::mcp_reveal_env,
            mcp_store::mcp_sync,
            mcp_catalog::mcp_registry_search,
            mcp_health::mcp_health_check,
            skills::skills_scan,
            skills::skills_detail,
            skills::skills_uninstall,
            skills::skills_catalog,
            skills::skills_install_bundled,
            skills::skills_remove_bundled,
            opencode_sessions::snapshot_opencode_sessions,
            opencode_sessions::opencode_export_session,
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
                agent_events::release_all_permissions(_app_handle);
                agent_events::cleanup_settings_files();
                activity_stats::flush_pending();
                pty::kill_all_sessions_background(&sessions_for_exit);
                chat::stop_all(&_app_handle.state::<chat::ChatState>());
                browser_session::kill_running_session(
                    &_app_handle.state::<browser_session::BrowserSessionState>(),
                );
                router9::stop_managed(&_app_handle.state::<router9::Router9Process>());
                ai_memory::stop_managed(&_app_handle.state::<ai_memory::AiMemoryProcess>());
            }

            if let tauri::RunEvent::Exit = event {
                agent_events::cleanup_settings_files();
                crash_watch::mark_clean_exit();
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
    let _ = logging::record_app_event(
        "app.quit".to_string(),
        format!(
            "sessions={sessions} teardown_ms={}",
            started.elapsed().as_millis()
        ),
    );
    crash_watch::mark_clean_exit();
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
        assert!(!cli_resolver::build_rebuilt_path().is_empty());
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
