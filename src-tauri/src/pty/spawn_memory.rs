use serde::Serialize;
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

const SPAWN_MIN_AVAILABLE_MB: f64 = 400.0;
const SPAWN_MEMORY_WAIT_POLL_MS: u64 = 1_000;

const SPAWN_MEMORY_WAIT_MAX_MS: u128 = 45_000;

#[derive(Clone, Serialize)]
pub struct PtySpawnMemoryWaitPayload {
    pub available_mb: f64,
    pub waited_ms: u128,
    pub threshold_mb: f64,
}

fn wait_for_spawnable_memory(app: &AppHandle, id: &str) -> u128 {
    let started = Instant::now();
    loop {
        let available_mb = crate::system::stats::memory_stats_cached().system_available_mb;
        if available_mb >= SPAWN_MIN_AVAILABLE_MB {
            return started.elapsed().as_millis();
        }
        let waited_ms = started.elapsed().as_millis();
        let _ = app.emit(
            &format!("pty://spawn-wait/{id}"),
            PtySpawnMemoryWaitPayload {
                available_mb,
                waited_ms,
                threshold_mb: SPAWN_MIN_AVAILABLE_MB,
            },
        );
        if waited_ms >= SPAWN_MEMORY_WAIT_MAX_MS {
            return waited_ms;
        }
        thread::sleep(Duration::from_millis(SPAWN_MEMORY_WAIT_POLL_MS));
    }
}

pub(super) fn prepare_memory_for_boot(app: &AppHandle, id: &str) -> u128 {
    wait_for_spawnable_memory(app, id)
}
