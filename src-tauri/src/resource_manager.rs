use crate::event_bus;
use crate::stats::MemoryStats;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

// ── Memory Thresholds (MB of free RAM) ──────────────────────────────────
const MEM_OK_RESET: f64 = 2.5 * 1024.0;
const MEM_LOW_THRESHOLD: f64 = 2.0 * 1024.0;
const MEM_MEDIUM_RESET: f64 = 1.5 * 1024.0;
const MEM_MEDIUM_THRESHOLD: f64 = 1.0 * 1024.0;
const MEM_HIGH_RESET: f64 = 1024.0;
const MEM_HIGH_THRESHOLD: f64 = 512.0;
const MEM_CRITICAL_RESET: f64 = 512.0;
const MEM_CRITICAL_THRESHOLD: f64 = 256.0;

// ── Cooldowns (seconds) ─────────────────────────────────────────────────
const COOLDOWN_LOW_SECS: u64 = 15;
const COOLDOWN_MEDIUM_SECS: u64 = 30;
const COOLDOWN_HIGH_SECS: u64 = 60;
const COOLDOWN_CRITICAL_SECS: u64 = 60;
const COOLDOWN_OK_SECS: u64 = 10;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize)]
pub enum MemoryPressureLevel {
    Ok,
    Low,
    Medium,
    High,
    Critical,
}

#[derive(Clone, Serialize)]
pub struct ResourceMetrics {
    pub memory_pressure: MemoryPressureLevel,
    pub system_available_mb: f64,
    pub system_total_mb: f64,
    pub app_mb: f64,
    pub webview_mb: f64,
    pub ptys_mb: f64,
    pub process_count: usize,
    pub policy_trigger_count: u64,
}

// ── Global State ─────────────────────────────────────────────────────────
struct PressureState {
    pressure: MemoryPressureLevel,
    cooldowns: HashMap<MemoryPressureLevel, Instant>,
    trigger_count: u64,
}

impl PressureState {
    fn new() -> Self {
        Self {
            pressure: MemoryPressureLevel::Ok,
            cooldowns: HashMap::new(),
            trigger_count: 0,
        }
    }

    fn apply_sample(&mut self, available_mb: f64, now: Instant) -> Option<MemoryPressureLevel> {
        let next = next_pressure(self.pressure, available_mb);
        if next == self.pressure {
            return None;
        }
        let cooled_down = self
            .cooldowns
            .get(&next)
            .map_or(true, |until| now >= *until);
        if !cooled_down {
            return None;
        }
        self.pressure = next;
        self.trigger_count += 1;
        self.cooldowns.insert(next, now + cooldown_for(next));
        Some(next)
    }

    fn metrics(&self, mem: &MemoryStats) -> ResourceMetrics {
        ResourceMetrics {
            memory_pressure: self.pressure,
            system_available_mb: mem.system_available_mb,
            system_total_mb: mem.system_total_mb,
            app_mb: mem.app_mb,
            webview_mb: mem.webview_mb,
            ptys_mb: mem.ptys_mb,
            process_count: mem.process_count,
            policy_trigger_count: self.trigger_count,
        }
    }
}

static PRESSURE_STATE: OnceLock<Mutex<PressureState>> = OnceLock::new();

fn state() -> &'static Mutex<PressureState> {
    PRESSURE_STATE.get_or_init(|| Mutex::new(PressureState::new()))
}

// ── Policy Engine ────────────────────────────────────────────────────────

fn evaluate_memory_pressure(available_mb: f64) -> MemoryPressureLevel {
    if available_mb < MEM_CRITICAL_THRESHOLD {
        MemoryPressureLevel::Critical
    } else if available_mb < MEM_HIGH_THRESHOLD {
        MemoryPressureLevel::High
    } else if available_mb < MEM_MEDIUM_THRESHOLD {
        MemoryPressureLevel::Medium
    } else if available_mb < MEM_LOW_THRESHOLD {
        MemoryPressureLevel::Low
    } else {
        MemoryPressureLevel::Ok
    }
}

fn hysteresis_reset(current: MemoryPressureLevel, available_mb: f64) -> MemoryPressureLevel {
    match current {
        MemoryPressureLevel::Critical if available_mb >= MEM_CRITICAL_RESET => {
            MemoryPressureLevel::High
        }
        MemoryPressureLevel::High if available_mb >= MEM_HIGH_RESET => MemoryPressureLevel::Medium,
        MemoryPressureLevel::Medium if available_mb >= MEM_MEDIUM_RESET => MemoryPressureLevel::Low,
        MemoryPressureLevel::Low if available_mb >= MEM_OK_RESET => MemoryPressureLevel::Ok,
        _ => current,
    }
}

fn cooldown_for(level: MemoryPressureLevel) -> Duration {
    match level {
        MemoryPressureLevel::Critical => Duration::from_secs(COOLDOWN_CRITICAL_SECS),
        MemoryPressureLevel::High => Duration::from_secs(COOLDOWN_HIGH_SECS),
        MemoryPressureLevel::Medium => Duration::from_secs(COOLDOWN_MEDIUM_SECS),
        MemoryPressureLevel::Low => Duration::from_secs(COOLDOWN_LOW_SECS),
        MemoryPressureLevel::Ok => Duration::from_secs(COOLDOWN_OK_SECS),
    }
}

fn next_pressure(current: MemoryPressureLevel, available_mb: f64) -> MemoryPressureLevel {
    let raw = evaluate_memory_pressure(available_mb);
    if raw > current {
        return raw;
    }
    if raw < current {
        return hysteresis_reset(current, available_mb);
    }
    current
}

fn emit_relief(app: &AppHandle, level: MemoryPressureLevel) {
    match level {
        MemoryPressureLevel::Low => {
            let _ = app.emit("resource://hibernate-idle", "");
        }
        MemoryPressureLevel::Medium => {
            let _ = app.emit("resource://webview-low-memory", "");
        }
        MemoryPressureLevel::High => {
            let _ = app.emit("resource://reduce-pool", "");
        }
        MemoryPressureLevel::Critical => {
            let _ = app.emit("resource://drop-caches", "");
        }
        MemoryPressureLevel::Ok => {}
    }
}

// ── Metrics Publishing ───────────────────────────────────────────────────

fn publish_metrics(app: &AppHandle, metrics: &ResourceMetrics) {
    let payload = serde_json::json!({
        "memory_pressure": metrics.memory_pressure,
        "system_available_mb": metrics.system_available_mb,
        "system_total_mb": metrics.system_total_mb,
        "app_mb": metrics.app_mb,
        "webview_mb": metrics.webview_mb,
        "ptys_mb": metrics.ptys_mb,
        "process_count": metrics.process_count,
        "policy_trigger_count": metrics.policy_trigger_count,
    });
    let _ = app.emit("resource://metrics", &payload);
    event_bus::publish_event_simple(
        "ResourceMetricsUpdated",
        "resource-manager",
        None,
        None,
        payload,
    );
}

pub fn on_sample(app: &AppHandle, mem: &MemoryStats) {
    let (escalated_to, metrics) = {
        let mut s = state().lock().unwrap_or_else(|p| p.into_inner());
        let previous = s.pressure;
        let escalated_to = s
            .apply_sample(mem.system_available_mb, Instant::now())
            .filter(|level| *level > previous);
        (escalated_to, s.metrics(mem))
    };
    if let Some(level) = escalated_to {
        emit_relief(app, level);
    }
    publish_metrics(app, &metrics);
}

// ── Tauri Commands ───────────────────────────────────────────────────────

#[tauri::command]
pub fn get_resource_metrics() -> ResourceMetrics {
    let mem = crate::stats::memory_stats_cached();
    state()
        .lock()
        .unwrap_or_else(|p| p.into_inner())
        .metrics(&mem)
}

#[cfg(test)]
mod tests {
    use super::*;
    use MemoryPressureLevel::*;

    #[test]
    fn falling_memory_escalates_straight_to_the_matching_level() {
        assert_eq!(next_pressure(Ok, 4096.0), Ok);
        assert_eq!(next_pressure(Ok, 1800.0), Low);
        assert_eq!(next_pressure(Ok, 800.0), Medium);
        assert_eq!(next_pressure(Low, 400.0), High);
        assert_eq!(next_pressure(Medium, 100.0), Critical);
    }

    #[test]
    fn recovery_waits_for_the_reset_threshold_and_steps_down_one_level() {
        assert_eq!(next_pressure(Critical, 400.0), Critical);
        assert_eq!(next_pressure(Critical, 600.0), High);
        assert_eq!(next_pressure(High, 900.0), High);
        assert_eq!(next_pressure(High, 4096.0), Medium);
        assert_eq!(next_pressure(Medium, 1400.0), Medium);
        assert_eq!(next_pressure(Medium, 1600.0), Low);
        assert_eq!(next_pressure(Low, 2200.0), Low);
        assert_eq!(next_pressure(Low, 2600.0), Ok);
    }

    #[test]
    fn a_level_change_is_blocked_until_its_cooldown_expires() {
        let start = Instant::now();
        let mut s = PressureState::new();
        assert_eq!(s.apply_sample(1800.0, start), Some(Low));
        assert_eq!(s.apply_sample(4096.0, start), Some(Ok));
        assert_eq!(s.apply_sample(1800.0, start + Duration::from_secs(1)), None);
        assert_eq!(s.pressure, Ok);
        let later = start + Duration::from_secs(COOLDOWN_LOW_SECS);
        assert_eq!(s.apply_sample(1800.0, later), Some(Low));
        assert_eq!(s.trigger_count, 3);
    }

    #[test]
    fn steady_memory_triggers_nothing() {
        let now = Instant::now();
        let mut s = PressureState::new();
        assert_eq!(s.apply_sample(8192.0, now), None);
        assert_eq!(s.apply_sample(800.0, now), Some(Medium));
        assert_eq!(s.apply_sample(800.0, now), None);
        assert_eq!(s.trigger_count, 1);
    }
}
