//! The voice engine: speech-to-text, text-to-speech, voice activity detection and model downloads
//! run in a separate program (alethe-voice-engine), installed the first time a voice plugin needs
//! it. The app keeps the commands the webview always called and forwards them to the engine,
//! which leaves on its own after a while without use and is started again on the next call.

pub mod commands;
mod connection;
pub mod install;

use std::sync::Arc;
use std::time::{Duration, Instant};

use serde_json::value::RawValue;
use serde_json::Value;
use tauri::AppHandle;

use self::connection::{CallError, Connection};

/// After a failed install or start, calls fail fast with the same reason for this long, so a plugin
/// that polls (the capture level, every 90 ms) does not start a download on every call.
const RETRY_AFTER_FAILURE: Duration = Duration::from_secs(60);

#[derive(Default)]
pub struct VoiceEngine {
    current: tokio::sync::Mutex<Slot>,
}

#[derive(Default)]
struct Slot {
    connection: Option<Arc<Connection>>,
    failed: Option<(Instant, String)>,
}

impl VoiceEngine {
    /// Runs `method` in the engine, starting (and on first use installing) it when needed.
    pub async fn call(
        &self,
        app: &AppHandle,
        method: &str,
        params: Value,
    ) -> Result<Box<RawValue>, String> {
        // The engine may be shutting down by itself just as the call arrives; it then answers
        // without running it, and a fresh engine gets it.
        for _ in 0..2 {
            let connection = self.connection(app).await?;
            match connection.call(method, params.clone()).await {
                Ok(raw) => return Ok(raw),
                Err(CallError::Failed(error)) => return Err(error),
                Err(CallError::Closing) => self.forget(&connection).await,
                Err(CallError::Lost) => {
                    self.forget(&connection).await;
                    return Err("voice_engine_stopped".to_string());
                }
            }
        }
        Err("voice_engine_stopped".to_string())
    }

    /// The running engine, or a new one.
    async fn connection(&self, app: &AppHandle) -> Result<Arc<Connection>, String> {
        let mut slot = self.current.lock().await;
        if let Some(connection) = slot.connection.as_ref().filter(|c| c.is_alive()) {
            return Ok(Arc::clone(connection));
        }
        if let Some((at, error)) = &slot.failed {
            if at.elapsed() < RETRY_AFTER_FAILURE {
                return Err(error.clone());
            }
        }
        match start(app).await {
            Ok(connection) => {
                slot.failed = None;
                slot.connection = Some(Arc::clone(&connection));
                Ok(connection)
            }
            Err(error) => {
                slot.failed = Some((Instant::now(), error.clone()));
                Err(error)
            }
        }
    }

    async fn forget(&self, connection: &Arc<Connection>) {
        let mut slot = self.current.lock().await;
        if slot
            .connection
            .as_ref()
            .is_some_and(|c| Arc::ptr_eq(c, connection))
        {
            slot.connection = None;
        }
    }

    /// Ends the engine, if it runs (app exit).
    pub fn shutdown(&self) {
        if let Ok(mut slot) = self.current.try_lock() {
            if let Some(connection) = slot.connection.take() {
                connection.shutdown();
            }
        }
    }
}

async fn start(app: &AppHandle) -> Result<Arc<Connection>, String> {
    let binary = install::ensure(app).await?;
    let data_dir = crate::system::paths::app_data_dir(app)?;
    Connection::spawn(app, &binary, &data_dir).await
}
