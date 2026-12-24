use crate::agents::provider_common::run_blocking;
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::projects::profiles::profile_data_dir_for_id;
use crate::system::paths::{activity_stats_file_path, app_data_dir};

const MANIFEST_NAME: &str = "alethe-backup.json";
const MANIFEST_FORMAT: u32 = 1;
const IMAGE_FIELDS: &[&str] = &["iconUrl", "profileImageUrl"];
const MAX_EMBEDDED_IMAGE_BYTES: usize = 4 * 1024 * 1024;
const IMAGE_TIMEOUT: Duration = Duration::from_secs(15);
const IMAGE_USER_AGENT: &str = "Mozilla/5.0 (compatible; Alethe backup)";

#[derive(Debug, Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct BackupExtras {
    local_storage: BTreeMap<String, String>,
    include_agent_sessions: bool,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackupReport {
    skipped: Vec<String>,
    embedded_images: usize,
    image_links_kept: Vec<String>,
    agent_sessions: usize,
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportReport {
    local_storage: BTreeMap<String, String>,
    profile_name: Option<String>,
    #[serde(flatten)]
    agent_sessions: sessions::ImportedSessions,
}

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackupManifest {
    format: u32,
    app_version: String,
    created_at_ms: u64,
    #[serde(default)]
    profile_name: Option<String>,
    #[serde(default)]
    local_storage: BTreeMap<String, String>,
    #[serde(default)]
    skipped: Vec<String>,
}

#[derive(Debug, Default)]
struct EmbeddedImages {
    by_url: HashMap<String, String>,
    failed: Vec<String>,
}

#[derive(Debug, Default)]
struct ExportContext {
    app_version: String,
    created_at_ms: u64,
    profile_name: Option<String>,
    local_storage: BTreeMap<String, String>,
    images: EmbeddedImages,
    sessions: sessions::SessionRoots,
}

#[tauri::command]
pub async fn export_backup(
    app: AppHandle,
    target_path: String,
    extras: Option<BackupExtras>,
) -> Result<BackupReport, String> {
    let dir = app_data_dir(&app)?;
    let index = crate::projects::profiles::ensure_profiles_index(&app)?;
    let profile_name = profile_name_of(&index, &index.active_profile_id);
    export_profile_dir(
        &app,
        dir,
        target_path,
        profile_name,
        extras.unwrap_or_default(),
    )
    .await
}

#[tauri::command]
pub async fn export_profile_backup(
    app: AppHandle,
    profile_id: String,
    target_path: String,
    extras: Option<BackupExtras>,
) -> Result<BackupReport, String> {
    let dir = profile_data_dir_for_id(&app, &profile_id)?;
    let index = crate::projects::profiles::ensure_profiles_index(&app)?;
    let profile_name = profile_name_of(&index, &profile_id);
    export_profile_dir(
        &app,
        dir,
        target_path,
        profile_name,
        extras.unwrap_or_default(),
    )
    .await
}

fn profile_name_of(
    index: &crate::projects::profiles::ProfilesIndex,
    profile_id: &str,
) -> Option<String> {
    index
        .profiles
        .iter()
        .find(|profile| profile.id == profile_id)
        .map(|profile| profile.name.clone())
}

async fn export_profile_dir(
    app: &AppHandle,
    dir: PathBuf,
    target_path: String,
    profile_name: Option<String>,
    extras: BackupExtras,
) -> Result<BackupReport, String> {
    let urls = fs::read_to_string(dir.join("projects.json"))
        .ok()
        .and_then(|content| serde_json::from_str::<Value>(&content).ok())
        .map(|value| remote_image_urls(&value))
        .unwrap_or_default();
    let context = ExportContext {
        app_version: app.package_info().version.to_string(),
        created_at_ms: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|elapsed| elapsed.as_millis() as u64)
            .unwrap_or_default(),
        profile_name,
        local_storage: extras.local_storage,
        images: download_images(urls).await,
        sessions: sessions::SessionRoots::for_export(extras.include_agent_sessions),
    };
    run_blocking("export_backup", move || {
        export_backup_from_dir(dir, target_path, context)
    })
    .await
}

fn remote_image_urls(value: &Value) -> BTreeSet<String> {
    let mut urls = BTreeSet::new();
    collect_remote_image_urls(value, &mut urls);
    urls
}

fn collect_remote_image_urls(value: &Value, urls: &mut BTreeSet<String>) {
    match value {
        Value::Object(map) => {
            for (key, child) in map {
                match child {
                    Value::String(url)
                        if IMAGE_FIELDS.contains(&key.as_str()) && is_remote(url) =>
                    {
                        urls.insert(url.clone());
                    }
                    _ => collect_remote_image_urls(child, urls),
                }
            }
        }
        Value::Array(items) => items
            .iter()
            .for_each(|item| collect_remote_image_urls(item, urls)),
        _ => {}
    }
}

fn is_remote(url: &str) -> bool {
    url.starts_with("https://") || url.starts_with("http://")
}

async fn download_images(urls: BTreeSet<String>) -> EmbeddedImages {
    let mut images = EmbeddedImages::default();
    if urls.is_empty() {
        return images;
    }
    let Ok(client) = reqwest::Client::builder()
        .timeout(IMAGE_TIMEOUT)
        .user_agent(IMAGE_USER_AGENT)
        .build()
    else {
        images.failed = urls.into_iter().collect();
        return images;
    };
    for url in urls {
        match fetch_image(&client, &url).await {
            Some(data_url) => {
                images.by_url.insert(url, data_url);
            }
            None => images.failed.push(url),
        }
    }
    images
}

async fn fetch_image(client: &reqwest::Client, url: &str) -> Option<String> {
    let response = client.get(url).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    let mime = response
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(';').next())
        .map(|value| value.trim().to_ascii_lowercase())?;
    if !mime.starts_with("image/")
        || response
            .content_length()
            .is_some_and(|length| length as usize > MAX_EMBEDDED_IMAGE_BYTES)
    {
        return None;
    }
    let bytes = response.bytes().await.ok()?;
    if bytes.is_empty() || bytes.len() > MAX_EMBEDDED_IMAGE_BYTES {
        return None;
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Some(format!("data:{mime};base64,{encoded}"))
}

fn embed_images(value: &mut Value, images: &HashMap<String, String>) -> usize {
    match value {
        Value::Object(map) => map
            .iter_mut()
            .map(|(key, child)| match child {
                Value::String(url) if IMAGE_FIELDS.contains(&key.as_str()) => {
                    match images.get(url.as_str()) {
                        Some(data_url) => {
                            *url = data_url.clone();
                            1
                        }
                        None => 0,
                    }
                }
                _ => embed_images(child, images),
            })
            .sum(),
        Value::Array(items) => items
            .iter_mut()
            .map(|item| embed_images(item, images))
            .sum(),
        _ => 0,
    }
}

fn prepare_projects_for_backup(
    content: &str,
    images: &HashMap<String, String>,
) -> Result<(String, usize), String> {
    let sanitized = crate::integrations::spotify::sanitize_client_secret_content(content)?;
    if images.is_empty() {
        return Ok((sanitized, 0));
    }
    let mut value: Value =
        serde_json::from_str(&sanitized).map_err(|_| "invalid_projects_file".to_string())?;
    let embedded = embed_images(&mut value, images);
    if embedded == 0 {
        return Ok((sanitized, 0));
    }
    let content =
        serde_json::to_string_pretty(&value).map_err(|_| "invalid_projects_file".to_string())?;
    Ok((content, embedded))
}

fn export_backup_from_dir(
    dir: PathBuf,
    target_path: String,
    context: ExportContext,
) -> Result<BackupReport, String> {
    let target = PathBuf::from(target_path);
    let source_root = dir.canonicalize().map_err(|e| e.to_string())?;
    let target_parent = target
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if target_parent.starts_with(&source_root) {
        return Err("backup_inside_profile".to_string());
    }
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let file = fs::File::create(&target).map_err(|e| e.to_string())?;
    let mut zip = ZipWriter::new(file);
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut report = BackupReport {
        image_links_kept: context.images.failed.clone(),
        ..BackupReport::default()
    };

    add_dir_to_zip(
        &mut zip,
        &source_root,
        &source_root,
        opts,
        &context.images.by_url,
        &mut report,
    )?;
    report.agent_sessions =
        context
            .sessions
            .add_to_zip(&mut zip, &source_root, opts, &mut report.skipped)?;

    let manifest = BackupManifest {
        format: MANIFEST_FORMAT,
        app_version: context.app_version,
        created_at_ms: context.created_at_ms,
        profile_name: context.profile_name,
        local_storage: context.local_storage,
        skipped: report.skipped.clone(),
    };
    let manifest = serde_json::to_vec_pretty(&manifest).map_err(|e| e.to_string())?;
    zip.start_file(MANIFEST_NAME, opts)
        .map_err(|e| e.to_string())?;
    zip.write_all(&manifest).map_err(|e| e.to_string())?;

    zip.finish().map_err(|e| e.to_string())?;
    Ok(report)
}

fn is_runtime_backup_path(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root)
        .ok()
        .and_then(|relative| relative.components().next())
        .and_then(|component| component.as_os_str().to_str())
        .is_some_and(|name| name.eq_ignore_ascii_case("EBWebView"))
}

fn is_runtime_archive_entry(name: &str) -> bool {
    name.split(['/', '\\'])
        .next()
        .is_some_and(|component| component.eq_ignore_ascii_case("EBWebView"))
}

fn is_profile_root_file(root: &Path, path: &Path, name: &str) -> bool {
    path.strip_prefix(root)
        .ok()
        .filter(|relative| relative.components().count() == 1)
        .and_then(|relative| relative.file_name())
        .and_then(|file_name| file_name.to_str())
        .is_some_and(|file_name| file_name.eq_ignore_ascii_case(name))
}

const DEVICE_BOUND_ROOTS: &[&str] = &[
    "browser-session",
    "speech-models",
    "tools",
    "cloud_sync.json",
    "sync-state.json",
];

fn is_device_bound(components: &[String]) -> bool {
    match components {
        [first, ..]
            if DEVICE_BOUND_ROOTS
                .iter()
                .any(|root| first.eq_ignore_ascii_case(root)) =>
        {
            true
        }
        [first, second, ..] => {
            first.eq_ignore_ascii_case("mcp") && second.eq_ignore_ascii_case("backups")
        }
        _ => false,
    }
}

fn is_device_bound_path(root: &Path, path: &Path) -> bool {
    path.strip_prefix(root).is_ok_and(|relative| {
        let components: Vec<String> = relative
            .components()
            .map(|component| component.as_os_str().to_string_lossy().into_owned())
            .collect();
        is_device_bound(&components)
    })
}

fn is_device_bound_entry(name: &str) -> bool {
    let components: Vec<String> = name
        .split(['/', '\\'])
        .filter(|component| !component.is_empty())
        .map(str::to_string)
        .collect();
    is_device_bound(&components)
}

fn is_manifest_entry(name: &str) -> bool {
    name.trim_start_matches(['/', '\\'])
        .eq_ignore_ascii_case(MANIFEST_NAME)
}

fn is_excluded_from_backup(root: &Path, path: &Path) -> bool {
    if is_runtime_backup_path(root, path)
        || is_profile_root_file(root, path, "spotify_tokens.json")
        || is_profile_root_file(root, path, MANIFEST_NAME)
        || is_device_bound_path(root, path)
    {
        return true;
    }
    matches!(
        path.extension().and_then(|ext| ext.to_str()),
        Some("tmp") | Some("log")
    )
}

fn archive_name(root: &Path, path: &Path) -> String {
    path.strip_prefix(root)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

fn add_dir_to_zip<W: Write + io::Seek>(
    zip: &mut ZipWriter<W>,
    root: &Path,
    dir: &Path,
    opts: SimpleFileOptions,
    images: &HashMap<String, String>,
    report: &mut BackupReport,
) -> Result<(), String> {
    let entries = match fs::read_dir(dir) {
        Ok(entries) => entries,
        Err(error) if dir != root => {
            report
                .skipped
                .push(format!("{}/ ({error})", archive_name(root, dir)));
            return Ok(());
        }
        Err(error) => return Err(error.to_string()),
    };
    for entry in entries {
        let entry = entry.map_err(|e| e.to_string())?;
        let path = entry.path();
        if is_excluded_from_backup(root, &path) {
            continue;
        }
        let file_type = match entry.file_type() {
            Ok(file_type) => file_type,
            Err(error) => {
                report
                    .skipped
                    .push(format!("{} ({error})", archive_name(root, &path)));
                continue;
            }
        };
        if file_type.is_dir() {
            add_dir_to_zip(zip, root, &path, opts, images, report)?;
            continue;
        }
        if !file_type.is_file() {
            continue;
        }
        let name = archive_name(root, &path);
        let is_projects = is_profile_root_file(root, &path, "projects.json");
        // Windows refuses to read a file another process holds open without sharing it.
        let bytes = match fs::read(&path) {
            Ok(bytes) => bytes,
            Err(error) if !is_projects => {
                report.skipped.push(format!("{name} ({error})"));
                continue;
            }
            Err(error) => return Err(error.to_string()),
        };
        let bytes = if is_projects {
            let content =
                String::from_utf8(bytes).map_err(|_| "backup_projects_not_utf8".to_string())?;
            let (content, embedded) = prepare_projects_for_backup(&content, images)?;
            report.embedded_images += embedded;
            content.into_bytes()
        } else {
            bytes
        };
        zip.start_file(name, opts).map_err(|e| e.to_string())?;
        zip.write_all(&bytes).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn read_manifest<R: Read + io::Seek>(archive: &mut ZipArchive<R>) -> Option<BackupManifest> {
    let mut entry = archive.by_name(MANIFEST_NAME).ok()?;
    let mut content = String::new();
    entry.read_to_string(&mut content).ok()?;
    serde_json::from_str(&content).ok()
}

/// Replaces the active profile's state with the archive, then hands back what lives outside it.
#[tauri::command]
pub async fn import_backup(app: AppHandle, source_path: String) -> Result<ImportReport, String> {
    run_blocking("import_backup", move || {
        import_backup_inner(app, source_path)
    })
    .await
}

fn import_backup_inner(app: AppHandle, source_path: String) -> Result<ImportReport, String> {
    let dir = app_data_dir(&app)?;
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;

    let file = fs::File::open(&source_path).map_err(|e| e.to_string())?;
    let mut archive = ZipArchive::new(file).map_err(|e| e.to_string())?;
    if !archive
        .file_names()
        .filter_map(Result::ok)
        .any(|name| name.replace('\\', "/") == "projects.json")
    {
        return Err("backup_missing_projects".to_string());
    }
    let manifest = read_manifest(&mut archive);
    let mut report = ImportReport::default();

    // State that the backup does not carry must not survive the import.
    let scrollback = dir.join("scrollback");
    if scrollback.exists() {
        fs::remove_dir_all(&scrollback).map_err(|e| e.to_string())?;
    }
    let activity_stats = activity_stats_file_path(&app)?;
    if activity_stats.exists() {
        fs::remove_file(activity_stats).map_err(|e| e.to_string())?;
    }

    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| e.to_string())?;
        let entry_name = entry.name().map_err(|e| e.to_string())?.into_owned();

        if report.agent_sessions.take(&mut entry) {
            continue;
        }

        // Legacy WebView caches stay out, and no path may escape the profile directory.
        if is_runtime_archive_entry(&entry_name)
            || is_device_bound_entry(&entry_name)
            || is_manifest_entry(&entry_name)
            || Path::new(&entry_name).is_absolute()
            || entry_name.contains("..")
        {
            continue;
        }

        let dest = dir.join(&entry_name);
        if entry.is_dir() {
            fs::create_dir_all(&dest).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = dest.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut out = fs::File::create(&dest).map_err(|e| e.to_string())?;
        io::copy(&mut entry, &mut out).map_err(|e| e.to_string())?;
        let _ = read_remaining(&mut entry);
    }

    crate::projects::cloud_sync::reset_sync_state(&dir)?;

    let profile_id = crate::projects::profiles::ensure_profiles_index(&app)?.active_profile_id;
    crate::integrations::spotify::migrate_profile_plaintext_files(
        &dir,
        &profile_id,
        &crate::system::secure_store::OsSecretStore,
    )?;

    if let Some(manifest) = manifest {
        report.local_storage = manifest.local_storage;
        if let Some(name) = manifest.profile_name.filter(|name| !name.trim().is_empty()) {
            // A name another profile already uses keeps the current one.
            if crate::projects::profiles::rename_profile_state(&app, &profile_id, name.clone())
                .is_ok()
            {
                report.profile_name = Some(name);
            }
        }
    }
    Ok(report)
}

fn read_remaining<R: Read>(r: &mut R) -> io::Result<u64> {
    io::copy(r, &mut io::sink())
}

mod sessions;
#[cfg(test)]
mod tests;
