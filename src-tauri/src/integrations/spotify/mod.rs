// Spotify integration — OAuth Authorization Code flow and currently-playing polling.
// Client secrets and OAuth tokens are profile-scoped in the operating system credential store.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::AppHandle;

use crate::system::secure_store::{OsSecretStore, SecretKind, SecretStore};

mod client_secret;
mod oauth_callback;
pub(crate) use client_secret::{
    migrate_client_secret_content, migrate_client_secret_value, sanitize_client_secret_content,
};
use oauth_callback::wait_for_oauth_callback;
mod token_store;
use token_store::*;
pub(crate) use token_store::{delete_profile_secrets, migrate_profile_plaintext_files};

const REDIRECT_URI: &str = "http://127.0.0.1:8888/callback";
const SCOPES: &str =
    "user-read-currently-playing user-read-playback-state user-read-recently-played";
const AUTHORIZE_URL: &str = "https://accounts.spotify.com/authorize";
const TOKEN_URL: &str = "https://accounts.spotify.com/api/token";
const NOW_PLAYING_URL: &str = "https://api.spotify.com/v1/me/player/currently-playing";
const RECENTLY_PLAYED_URL: &str = "https://api.spotify.com/v1/me/player/recently-played?limit=1";

fn http_client() -> &'static reqwest::Client {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    CLIENT.get_or_init(reqwest::Client::new)
}

static LOGIN_IN_PROGRESS: AtomicBool = AtomicBool::new(false);

struct LoginGuard;
impl Drop for LoginGuard {
    fn drop(&mut self) {
        LOGIN_IN_PROGRESS.store(false, Ordering::SeqCst);
    }
}

#[derive(Clone, Debug)]
struct SpotifyCredentials {
    client_id: String,
    client_secret: String,
}

fn active_profile_id(app: &AppHandle) -> Result<String, String> {
    Ok(crate::projects::profiles::ensure_profiles_index(app)?.active_profile_id)
}

fn resolve_credentials(
    profile_id: &str,
    client_id: Option<String>,
    client_secret: Option<String>,
    store: &impl SecretStore,
) -> Result<SpotifyCredentials, String> {
    let client_id = client_id
        .filter(|value| !value.trim().is_empty())
        .or_else(|| std::env::var("SPOTIFY_CLIENT_ID").ok())
        .unwrap_or_default()
        .trim()
        .to_string();
    let supplied_secret = client_secret.filter(|value| !value.trim().is_empty());
    let stored_secret = if supplied_secret.is_none() {
        store
            .get(profile_id, SecretKind::SpotifyClientSecret)
            .map_err(|error| error.to_string())?
            .filter(|value| !value.trim().is_empty())
    } else {
        None
    };
    let client_secret = supplied_secret
        .or(stored_secret)
        .or_else(|| std::env::var("SPOTIFY_CLIENT_SECRET").ok())
        .unwrap_or_default()
        .trim()
        .to_string();
    if client_id.is_empty() || client_secret.is_empty() {
        return Err(
            "spotify credentials not configured — set Client ID/Secret in Preferences".to_string(),
        );
    }
    Ok(SpotifyCredentials {
        client_id,
        client_secret,
    })
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn rand_state() -> String {
    nanoid::nanoid!(24)
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    /// segundos
    expires_in: u64,

    refresh_token: Option<String>,
}

async fn exchange_code(
    code: &str,
    credentials: &SpotifyCredentials,
) -> Result<TokenResponse, String> {
    let basic = base64::engine::general_purpose::STANDARD.encode(format!(
        "{}:{}",
        credentials.client_id, credentials.client_secret
    ));
    let resp = http_client()
        .post(TOKEN_URL)
        .header("Authorization", format!("Basic {}", basic))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(format!(
            "grant_type=authorization_code&code={}&redirect_uri={}&client_id={}",
            urlencoding::encode(code),
            urlencoding::encode(REDIRECT_URI),
            urlencoding::encode(&credentials.client_id),
        ))
        .send()
        .await
        .map_err(|e| format!("token request: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("token exchange failed ({})", resp.status()));
    }
    resp.json::<TokenResponse>()
        .await
        .map_err(|e| format!("token parse: {e}"))
}

async fn refresh_token(
    refresh_token: &str,
    credentials: &SpotifyCredentials,
) -> Result<TokenResponse, String> {
    let basic = base64::engine::general_purpose::STANDARD.encode(format!(
        "{}:{}",
        credentials.client_id, credentials.client_secret
    ));
    let resp = http_client()
        .post(TOKEN_URL)
        .header("Authorization", format!("Basic {}", basic))
        .header("Content-Type", "application/x-www-form-urlencoded")
        .body(format!(
            "grant_type=refresh_token&refresh_token={}&client_id={}",
            urlencoding::encode(refresh_token),
            urlencoding::encode(&credentials.client_id),
        ))
        .send()
        .await
        .map_err(|e| format!("refresh request: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!("refresh failed ({})", resp.status()));
    }
    resp.json::<TokenResponse>()
        .await
        .map_err(|e| format!("refresh parse: {e}"))
}

fn rotated_refresh_token(previous: String, replacement: Option<String>) -> String {
    replacement
        .filter(|value| !value.trim().is_empty())
        .unwrap_or(previous)
}

async fn ensure_fresh_access_token(
    app: &AppHandle,
    credentials: &SpotifyCredentials,
) -> Result<String, String> {
    let tokens = load_tokens(app)?.ok_or_else(|| "not connected".to_string())?;
    if tokens.expires_at > now_secs() + 30 {
        return Ok(tokens.access_token);
    }
    let refreshed = refresh_token(&tokens.refresh_token, credentials).await?;
    let new_tokens = StoredTokens {
        access_token: refreshed.access_token.clone(),
        refresh_token: rotated_refresh_token(tokens.refresh_token, refreshed.refresh_token),
        expires_at: now_secs() + refreshed.expires_in,
    };
    save_tokens(app, &new_tokens, None)?;
    Ok(new_tokens.access_token)
}

/* ----------------- commands ----------------- */

#[tauri::command]
pub async fn spotify_login(
    app: AppHandle,
    client_id: Option<String>,
    client_secret: Option<String>,
) -> Result<(), String> {
    let profile_id = active_profile_id(&app)?;
    let credentials = resolve_credentials(&profile_id, client_id, client_secret, &OsSecretStore)?;

    if LOGIN_IN_PROGRESS
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Err("login already in progress".to_string());
    }
    let _guard = LoginGuard;

    let state = rand_state();
    let auth_url = format!(
        "{AUTHORIZE_URL}?response_type=code&client_id={}&scope={}&redirect_uri={}&state={}",
        urlencoding::encode(&credentials.client_id),
        urlencoding::encode(SCOPES),
        urlencoding::encode(REDIRECT_URI),
        urlencoding::encode(&state),
    );

    // cmd's `start` would read the URL's `&` as command separators.
    #[cfg(target_os = "windows")]
    {
        crate::process::child_env::command("rundll32")
            .args(["url.dll,FileProtocolHandler", &auth_url])
            .spawn()
            .map_err(|e| format!("open browser: {e}"))?;
    }
    #[cfg(target_os = "linux")]
    {
        crate::process::child_env::scrub_command(
            crate::process::child_env::command("xdg-open").arg(&auth_url),
        )
        .spawn()
        .map_err(|e| format!("open browser: {e}"))?;
    }

    let expected_state = state.clone();
    let code =
        tauri::async_runtime::spawn_blocking(move || wait_for_oauth_callback(&expected_state))
            .await
            .map_err(|e| format!("blocking task: {e}"))??;

    let token_resp = exchange_code(&code, &credentials).await?;
    let tokens = StoredTokens {
        access_token: token_resp.access_token,
        refresh_token: token_resp
            .refresh_token
            .ok_or_else(|| "spotify did not return a refresh token".to_string())?,
        expires_at: now_secs() + token_resp.expires_in,
    };
    save_tokens(&app, &tokens, Some(&credentials.client_secret))?;
    Ok(())
}

#[tauri::command]
pub fn spotify_logout(app: AppHandle) -> Result<(), String> {
    delete_tokens(&app)
}

#[tauri::command(async)]
pub fn spotify_status(app: AppHandle) -> Result<bool, String> {
    Ok(load_tokens(&app)?.is_some())
}

#[derive(Serialize, Default)]
pub struct NowPlaying {
    pub playing: bool,
    pub track: String,
    pub artist: String,
    pub album: String,
    pub cover_url: Option<String>,
    pub duration_ms: u64,
    pub progress_ms: u64,
    pub track_url: Option<String>,
}

fn parse_track(item: &serde_json::Value, playing: bool, progress_ms: u64) -> Option<NowPlaying> {
    if item.is_null() {
        return None;
    }
    let track = item.get("name")?.as_str()?.to_string();
    let artist = item
        .get("artists")
        .and_then(|value| value.as_array())
        .map(|artists| {
            artists
                .iter()
                .filter_map(|artist| artist.get("name").and_then(|name| name.as_str()))
                .collect::<Vec<_>>()
                .join(", ")
        })
        .unwrap_or_default();
    let album = item
        .get("album")
        .and_then(|value| value.get("name"))
        .and_then(|value| value.as_str())
        .unwrap_or("")
        .to_string();
    let cover_url = item
        .get("album")
        .and_then(|value| value.get("images"))
        .and_then(|value| value.as_array())
        .and_then(|images| images.last())
        .and_then(|image| image.get("url"))
        .and_then(|value| value.as_str())
        .map(String::from);
    let track_url = item
        .get("external_urls")
        .and_then(|value| value.get("spotify"))
        .and_then(|value| value.as_str())
        .map(String::from);
    let duration_ms = item
        .get("duration_ms")
        .and_then(|value| value.as_u64())
        .unwrap_or(0);

    Some(NowPlaying {
        playing,
        track,
        artist,
        album,
        cover_url,
        duration_ms,
        progress_ms,
        track_url,
    })
}

async fn fetch_recently_played(access: &str) -> Result<Option<NowPlaying>, String> {
    let response = http_client()
        .get(RECENTLY_PLAYED_URL)
        .header("Authorization", format!("Bearer {access}"))
        .send()
        .await
        .map_err(|error| format!("recently played request: {error}"))?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("recently played failed ({status})"));
    }
    let json: serde_json::Value = response.json().await.map_err(|error| error.to_string())?;
    let track = json
        .get("items")
        .and_then(|value| value.as_array())
        .and_then(|items| items.first())
        .and_then(|item| item.get("track"));
    Ok(track.and_then(|item| parse_track(item, false, 0)))
}

#[tauri::command]
pub async fn spotify_get_current(
    app: AppHandle,
    client_id: Option<String>,
    client_secret: Option<String>,
) -> Result<Option<NowPlaying>, String> {
    let profile_id = active_profile_id(&app)?;
    let credentials =
        match resolve_credentials(&profile_id, client_id, client_secret, &OsSecretStore) {
            Ok(credentials) => credentials,
            Err(error) if error.starts_with("secure_store_") => return Err(error),
            Err(_) => return Ok(None),
        };
    let access = match ensure_fresh_access_token(&app, &credentials).await {
        Ok(t) => t,
        Err(e) if e == "not connected" => return Ok(None),
        Err(e) => return Err(e),
    };
    let resp = http_client()
        .get(NOW_PLAYING_URL)
        .header("Authorization", format!("Bearer {}", access))
        .send()
        .await
        .map_err(|e| format!("now playing request: {e}"))?;

    let status = resp.status();
    if status.as_u16() == 204 {
        return fetch_recently_played(&access).await;
    }
    if !status.is_success() {
        return Err(format!("now playing failed ({status})"));
    }

    let json: serde_json::Value = resp.json().await.map_err(|e| e.to_string())?;
    let playing = json
        .get("is_playing")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let progress_ms = json
        .get("progress_ms")
        .and_then(|v| v.as_u64())
        .unwrap_or(0);
    if let Some(now_playing) = json
        .get("item")
        .and_then(|item| parse_track(item, playing, progress_ms))
    {
        return Ok(Some(now_playing));
    }
    fetch_recently_played(&access).await
}

#[cfg(test)]
mod tests;
