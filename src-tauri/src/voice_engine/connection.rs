//! One running voice engine process and the protocol spoken with it: calls out, replies and
//! events back, and the engine's own requests for keys and servers answered here.

use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use alethe_voice_common::protocol::{
    Frame, HostRequest, Reply, ServerWithKey, ENGINE_CLOSING, PROTOCOL_VERSION,
};
use serde_json::value::RawValue;
use serde_json::Value;
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::oneshot;

/// How long a fresh engine may take to say hello.
const HELLO_TIMEOUT: Duration = Duration::from_secs(20);

/// Why a call did not get an answer from the engine.
#[derive(Debug, PartialEq, Eq)]
pub enum CallError {
    /// The engine was shutting down by itself and never ran the call: start a new one and retry.
    Closing,
    /// The engine went away while the call was out; it may or may not have run.
    Lost,
    /// The engine ran the call and it failed.
    Failed(String),
}

pub struct Connection {
    stdin: tokio::sync::Mutex<ChildStdin>,
    pending: Mutex<HashMap<u64, oneshot::Sender<Reply>>>,
    next_id: AtomicU64,
    alive: AtomicBool,
    child: Mutex<Option<Child>>,
}

impl Connection {
    /// Starts `binary` and waits for its hello. Replies, events and host calls are handled from
    /// then on by a reader task that lives as long as the process.
    pub async fn spawn(
        app: &AppHandle,
        binary: &Path,
        data_dir: &Path,
    ) -> Result<Arc<Self>, String> {
        let mut command = crate::process::child_env::command(binary);
        #[cfg(unix)]
        crate::process::child_env::scrub_command(&mut command);
        command
            .arg("--data-dir")
            .arg(data_dir)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let mut command = tokio::process::Command::from(command);
        command.kill_on_drop(true);
        let mut child = command
            .spawn()
            .map_err(|error| format!("voice_engine_start: {error}"))?;
        let stdin = child.stdin.take().ok_or("voice_engine_start: no stdin")?;
        let stdout = child.stdout.take().ok_or("voice_engine_start: no stdout")?;
        if let Some(stderr) = child.stderr.take() {
            spawn_stderr_log(app.clone(), stderr);
        }
        let mut lines = BufReader::new(stdout).lines();
        let hello = tokio::time::timeout(HELLO_TIMEOUT, lines.next_line())
            .await
            .map_err(|_| "voice_engine_start: no hello".to_string())?
            .map_err(|error| format!("voice_engine_start: {error}"))?
            .ok_or("voice_engine_start: the engine exited")?;
        check_hello(&hello)?;
        let connection = Arc::new(Self {
            stdin: tokio::sync::Mutex::new(stdin),
            pending: Mutex::new(HashMap::new()),
            next_id: AtomicU64::new(1),
            alive: AtomicBool::new(true),
            child: Mutex::new(Some(child)),
        });
        let reader = Arc::clone(&connection);
        let handle = app.clone();
        tauri::async_runtime::spawn(async move {
            while let Ok(Some(line)) = lines.next_line().await {
                reader.handle_line(&handle, &line).await;
            }
            reader.close();
        });
        Ok(connection)
    }

    pub fn is_alive(&self) -> bool {
        self.alive.load(Ordering::SeqCst)
    }

    /// Sends `method` with the webview's `params` and waits for the engine's answer.
    pub async fn call(&self, method: &str, params: Value) -> Result<Box<RawValue>, CallError> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let (sender, receiver) = oneshot::channel();
        self.pending().insert(id, sender);
        let frame = Frame::Call {
            id,
            method: method.to_string(),
            params,
        };
        if self.send(&frame).await.is_err() {
            self.pending().remove(&id);
            return Err(CallError::Lost);
        }
        let reply = receiver.await.map_err(|_| CallError::Lost)?;
        match reply.into_result() {
            Ok(raw) => Ok(raw),
            Err(error) if error == ENGINE_CLOSING => Err(CallError::Closing),
            Err(error) => Err(CallError::Failed(error)),
        }
    }

    /// Ends the process now (app exit, or a newer engine replacing this one).
    pub fn shutdown(&self) {
        self.close();
        if let Some(mut child) = self.child.lock().unwrap_or_else(|e| e.into_inner()).take() {
            let _ = child.start_kill();
        }
    }

    fn close(&self) {
        self.alive.store(false, Ordering::SeqCst);
        // Dropping the senders wakes every waiting call with `Lost`.
        self.pending().clear();
    }

    fn pending(&self) -> std::sync::MutexGuard<'_, HashMap<u64, oneshot::Sender<Reply>>> {
        self.pending.lock().unwrap_or_else(|e| e.into_inner())
    }

    async fn send(&self, frame: &Frame) -> Result<(), String> {
        let mut line = serde_json::to_string(frame).map_err(|error| error.to_string())?;
        line.push('\n');
        let mut stdin = self.stdin.lock().await;
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|error| error.to_string())?;
        stdin.flush().await.map_err(|error| error.to_string())
    }

    async fn handle_line(self: &Arc<Self>, app: &AppHandle, line: &str) {
        let frame = match serde_json::from_str::<Frame>(line) {
            Ok(frame) => frame,
            Err(_) => return,
        };
        match frame {
            Frame::Reply(reply) => {
                if let Some(sender) = self.pending().remove(&reply.id) {
                    let _ = sender.send(reply);
                }
            }
            Frame::Event { event, payload } => {
                let _ = app.emit(&event, payload);
            }
            Frame::HostCall { id, request } => {
                let connection = Arc::clone(self);
                let app = app.clone();
                tauri::async_runtime::spawn(async move {
                    let Some(reply) = answer_host(&app, id, request).await else {
                        return;
                    };
                    let _ = connection.send(&Frame::HostReply(reply)).await;
                });
            }
            Frame::Hello { .. } | Frame::Call { .. } | Frame::HostReply(_) => {}
        }
    }
}

fn check_hello(line: &str) -> Result<(), String> {
    match serde_json::from_str::<Frame>(line) {
        Ok(Frame::Hello { protocol, .. }) if protocol == PROTOCOL_VERSION => Ok(()),
        Ok(Frame::Hello { protocol, .. }) => Err(format!(
            "voice_engine_protocol: engine speaks {protocol}, app speaks {PROTOCOL_VERSION}"
        )),
        _ => Err("voice_engine_start: unexpected first line".to_string()),
    }
}

/// The app's answer to one of the engine's requests. A log line gets none.
async fn answer_host(app: &AppHandle, id: u64, request: HostRequest) -> Option<Reply> {
    match request {
        HostRequest::Log { line } => {
            let _ =
                crate::system::diagnostics::append_spawn_log(app, &format!("voice-engine: {line}"));
            None
        }
        HostRequest::ProviderKey { provider } => Some(Reply::from_result(
            id,
            crate::voice_providers::keys::read_key_async(app, provider).await,
        )),
        HostRequest::VoiceServer { id: server_id } => Some(Reply::from_result(
            id,
            server_with_key(app, &server_id).await,
        )),
    }
}

async fn server_with_key(app: &AppHandle, id: &str) -> Result<Option<ServerWithKey>, String> {
    let Some(server) = crate::voice_servers::find_active(app, id) else {
        return Ok(None);
    };
    let key = crate::voice_servers::server_key(app, &server)
        .await
        .map_err(|kind| kind.to_string())?;
    Ok(Some(ServerWithKey { server, key }))
}

/// Keeps the engine's stderr (model loading notes, crashes) in `voice-engine.log` beside the
/// app's other logs, replaced at each start so it never grows without bound.
fn spawn_stderr_log(app: AppHandle, stderr: tokio::process::ChildStderr) {
    tauri::async_runtime::spawn(async move {
        let path = crate::system::paths::app_data_dir(&app)
            .map(|dir| dir.join("logs").join("voice-engine.log"))
            .ok();
        let mut file = match &path {
            Some(path) => {
                if let Some(parent) = path.parent() {
                    let _ = tokio::fs::create_dir_all(parent).await;
                }
                tokio::fs::File::create(path).await.ok()
            }
            None => None,
        };
        let mut lines = BufReader::new(stderr).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(file) = file.as_mut() {
                let _ = file.write_all(format!("{line}\n").as_bytes()).await;
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hello_must_match_the_protocol() {
        let ok = format!(r#"{{"hello":{{"protocol":{PROTOCOL_VERSION},"version":"0.1.0"}}}}"#);
        assert!(check_hello(&ok).is_ok());
        let newer = format!(
            r#"{{"hello":{{"protocol":{},"version":"9.0.0"}}}}"#,
            PROTOCOL_VERSION + 1
        );
        assert!(check_hello(&newer)
            .unwrap_err()
            .starts_with("voice_engine_protocol"));
        assert!(check_hello("not json").is_err());
        assert!(check_hello(r#"{"reply":{"id":1,"ok":1}}"#).is_err());
    }
}
