//! How tight memory is and which hidden sessions may be parked to relieve it.

use std::collections::HashMap;

use super::{PtyRuntimeMeta, ResourcePolicy, RuntimeSnapshot, META_STALE_MS};
use crate::system::stats::MemoryStats;

/// Whether this cycle is allowed to terminate a session. Manual mode means the app never does it
/// on its own, at any pressure level; the warning is what it offers instead.
pub(super) fn may_suspend(level: &str, policy: &ResourcePolicy) -> bool {
    level == "critical" && policy.mode != "manual"
}

pub(super) fn eligible_candidates(
    snapshot: &RuntimeSnapshot,
    metas: &HashMap<String, PtyRuntimeMeta>,
    policy: &ResourcePolicy,
    now: u64,
) -> Vec<String> {
    let live = snapshot
        .ptys
        .iter()
        .map(|pty| (pty.id.as_str(), pty))
        .collect::<HashMap<_, _>>();
    let mut candidates = metas
        .values()
        .filter_map(|meta| {
            let stats = live.get(meta.id.as_str())?;
            // Parking must not reach an orchestrator shell (spec §12): it has no view of its own to
            // ask before being suspended, and a hard suspend gives its process no chance for a
            // graceful Ctrl+C shutdown the way the board's own stop control does.
            if meta.id.starts_with("orchestrator-shell-") {
                return None;
            }
            if meta.visible
                || meta.focused
                || meta.protected
                || meta.status == "working"
                || now.saturating_sub(meta.reported_at_ms) > META_STALE_MS
                || now.saturating_sub(meta.spawned_at_ms) < policy.spawn_grace_seconds * 1000
            {
                return None;
            }
            let idle_minutes = if meta.kind == "shell" {
                policy.hidden_shell_idle_minutes
            } else {
                policy.hidden_agent_idle_minutes
            };
            if now.saturating_sub(meta.last_io_at_ms) < idle_minutes * 60_000 {
                return None;
            }
            Some((
                meta.id.clone(),
                meta.kind != "shell",
                meta.last_used_at_ms,
                stats.effective_memory_mb,
            ))
        })
        .collect::<Vec<_>>();
    candidates.sort_by(|a, b| {
        a.1.cmp(&b.1)
            .then_with(|| a.2.cmp(&b.2))
            .then_with(|| b.3.total_cmp(&a.3))
    });
    candidates.into_iter().map(|entry| entry.0).collect()
}

pub(super) fn pressure_level(memory: &MemoryStats, previous: &'static str) -> &'static str {
    let total = memory.system_total_mb.max(1.0);
    let available = memory.system_available_mb;
    let critical_at = (total * 0.05).max(512.0);
    let warning_at = (total * 0.10).max(1024.0);

    if available <= critical_at || (previous == "critical" && available <= critical_at * 1.25) {
        "critical"
    } else if available <= warning_at || (previous == "warning" && available <= warning_at * 1.25) {
        "warning"
    } else {
        "normal"
    }
}
