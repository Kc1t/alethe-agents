use std::sync::Mutex;

use serde::Serialize;
use tauri::ipc::Channel;
use tauri::{AppHandle, State, Url};
use tauri_plugin_updater::{Update, UpdaterBuilder, UpdaterExt};

const RELEASES_DOWNLOAD_URL: &str = "https://github.com/Kc1t/alethe-agents/releases/download";

#[derive(Default)]
pub struct PendingRelease(Mutex<Option<(Update, Vec<u8>)>>);

#[derive(Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all_fields = "camelCase")]
pub enum ReleaseDownloadEvent {
    Started {
        #[serde(skip_serializing_if = "Option::is_none")]
        content_length: Option<u64>,
    },
    Progress {
        chunk_length: usize,
    },
    Finished,
}

fn is_release_version(version: &str) -> bool {
    let parts: Vec<&str> = version.split('.').collect();
    parts.len() == 3
        && parts.iter().all(|part| {
            !part.is_empty() && part.len() <= 5 && part.bytes().all(|byte| byte.is_ascii_digit())
        })
}

fn release_manifest_url(version: &str) -> Result<Url, String> {
    if !is_release_version(version) {
        return Err("invalid_release_version".to_string());
    }
    Url::parse(&format!("{RELEASES_DOWNLOAD_URL}/v{version}/latest.json"))
        .map_err(|error| error.to_string())
}

fn with_exit_hook(builder: UpdaterBuilder, app: &AppHandle) -> UpdaterBuilder {
    let app = app.clone();
    builder.on_before_exit(move || crate::system::app_exit::before_update_exit(&app))
}

// A failed update otherwise leaves no trace outside the dialog that reported it
fn log_failure(stage: &str, error: String) -> String {
    let _ = crate::system::logging::record_app_event(
        "app.update_failed".to_string(),
        failure_message(stage, &error),
    );
    error
}

fn failure_message(stage: &str, error: &str) -> String {
    format!("stage={stage} error={error}")
}

#[tauri::command]
pub async fn download_update(
    app: AppHandle,
    pending: State<'_, PendingRelease>,
    on_event: Channel<ReleaseDownloadEvent>,
) -> Result<(), String> {
    fetch_update(app, &pending, on_event)
        .await
        .map_err(|error| log_failure("download", error))
}

async fn fetch_update(
    app: AppHandle,
    pending: &PendingRelease,
    on_event: Channel<ReleaseDownloadEvent>,
) -> Result<(), String> {
    let update = with_exit_hook(app.updater_builder(), &app)
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "no_update_available".to_string())?;
    download_into(update, pending, on_event).await
}

#[tauri::command]
pub async fn download_release(
    app: AppHandle,
    pending: State<'_, PendingRelease>,
    version: String,
    on_event: Channel<ReleaseDownloadEvent>,
) -> Result<(), String> {
    fetch_release(app, &pending, version, on_event)
        .await
        .map_err(|error| log_failure("download_release", error))
}

async fn fetch_release(
    app: AppHandle,
    pending: &PendingRelease,
    version: String,
    on_event: Channel<ReleaseDownloadEvent>,
) -> Result<(), String> {
    let endpoint = release_manifest_url(&version)?;
    let wanted = version.clone();
    let builder = app
        .updater_builder()
        .endpoints(vec![endpoint])
        .map_err(|error| error.to_string())?
        .version_comparator(move |current, release| {
            release.version != current && release.version.to_string() == wanted
        });
    let update = with_exit_hook(builder, &app)
        .build()
        .map_err(|error| error.to_string())?
        .check()
        .await
        .map_err(|error| error.to_string())?
        .ok_or_else(|| "release_not_installable".to_string())?;
    download_into(update, pending, on_event).await
}

async fn download_into(
    update: Update,
    pending: &PendingRelease,
    on_event: Channel<ReleaseDownloadEvent>,
) -> Result<(), String> {
    let progress = on_event.clone();
    let mut started = false;
    let bytes = update
        .download(
            move |chunk_length, content_length| {
                if !started {
                    started = true;
                    let _ = progress.send(ReleaseDownloadEvent::Started { content_length });
                }
                let _ = progress.send(ReleaseDownloadEvent::Progress { chunk_length });
            },
            move || {
                let _ = on_event.send(ReleaseDownloadEvent::Finished);
            },
        )
        .await
        .map_err(|error| error.to_string())?;

    *pending
        .0
        .lock()
        .map_err(|_| "release_state_poisoned".to_string())? = Some((update, bytes));
    Ok(())
}

#[tauri::command]
pub fn install_downloaded_release(
    app: AppHandle,
    pending: State<'_, PendingRelease>,
) -> Result<(), String> {
    let (update, bytes) = pending
        .0
        .lock()
        .map_err(|_| "release_state_poisoned".to_string())
        .and_then(|mut slot| {
            slot.take()
                .ok_or_else(|| "no_release_downloaded".to_string())
        })
        .map_err(|error| log_failure("install", error))?;
    update
        .install(bytes)
        .map_err(|error| log_failure("install", error.to_string()))?;
    #[cfg(target_os = "linux")]
    crate::system::running_copy::sync_with_package(&app)
        .map_err(|error| log_failure("install", error))?;
    #[cfg(not(target_os = "linux"))]
    let _ = app;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{failure_message, is_release_version, release_manifest_url, ReleaseDownloadEvent};

    #[test]
    fn a_failed_update_is_logged_with_its_stage() {
        assert_eq!(
            failure_message("install", "no_release_downloaded"),
            "stage=install error=no_release_downloaded"
        );
    }

    #[test]
    fn only_plain_release_versions_build_a_manifest_url() {
        assert_eq!(
            release_manifest_url("1.6.0").unwrap().as_str(),
            "https://github.com/Kc1t/alethe-agents/releases/download/v1.6.0/latest.json"
        );
        for version in [
            "",
            "1.6",
            "1.6.0.1",
            "v1.6.0",
            "1.6.0-beta",
            "1.6.0/../x",
            "1..0",
            "1.6.0?x=1",
            "123456.0.0",
        ] {
            assert!(!is_release_version(version), "{version}");
            assert!(release_manifest_url(version).is_err(), "{version}");
        }
    }

    #[test]
    fn download_events_match_the_updater_plugin_shape() {
        let started = ReleaseDownloadEvent::Started {
            content_length: Some(42),
        };
        let unknown = ReleaseDownloadEvent::Started {
            content_length: None,
        };
        let progress = ReleaseDownloadEvent::Progress { chunk_length: 7 };
        assert_eq!(
            serde_json::to_value(started).unwrap(),
            serde_json::json!({ "event": "Started", "data": { "contentLength": 42 } })
        );
        assert_eq!(
            serde_json::to_value(unknown).unwrap(),
            serde_json::json!({ "event": "Started", "data": {} })
        );
        assert_eq!(
            serde_json::to_value(progress).unwrap(),
            serde_json::json!({ "event": "Progress", "data": { "chunkLength": 7 } })
        );
        assert_eq!(
            serde_json::to_value(ReleaseDownloadEvent::Finished).unwrap(),
            serde_json::json!({ "event": "Finished" })
        );
    }
}
