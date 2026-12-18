// The activity stats file kept in memory and written back after a quiet period.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::{Duration, SystemTime};

use super::{apply_samples, read_stats, write_stats, ActivitySample, ActivityStatsFile};

/// How long recorded samples wait in memory before the file is written. The window records every
/// 30 s; writing at most once a minute halves the writes, and each write no longer needs a read.
pub(super) const WRITE_DEBOUNCE: Duration = Duration::from_secs(60);
/// Samples kept for re-applying after the file is replaced from outside (a Cloud sync pull or a
/// backup import). Past this, the oldest are dropped; they stay counted unless that happens.
const MAX_PENDING_SAMPLES: usize = 10_000;

/// Length and modification time, to tell when someone else wrote the file.
type FileStamp = Option<(u64, Option<SystemTime>)>;

fn stamp_of(path: &Path) -> FileStamp {
    fs::metadata(path)
        .ok()
        .map(|metadata| (metadata.len(), metadata.modified().ok()))
}

struct CachedStats {
    path: PathBuf,
    /// The file's content with `pending` applied.
    stats: ActivityStatsFile,
    /// Samples recorded since the last write.
    pending: Vec<ActivitySample>,
    /// The file as this store last read or wrote it.
    stamp: FileStamp,
}

impl CachedStats {
    fn load(path: &Path) -> Result<Self, String> {
        Ok(Self {
            path: path.to_path_buf(),
            stats: read_stats(path)?,
            pending: Vec::new(),
            stamp: stamp_of(path),
        })
    }

    /// Picks up a file written by someone else, keeping the samples not yet written.
    fn reload_if_replaced(&mut self) -> Result<(), String> {
        let stamp = stamp_of(&self.path);
        if stamp == self.stamp {
            return Ok(());
        }
        let mut stats = read_stats(&self.path)?;
        apply_samples(&mut stats, &self.pending);
        self.stats = stats;
        self.stamp = stamp;
        Ok(())
    }

    fn write(&mut self) -> Result<(), String> {
        if self.pending.is_empty() {
            return Ok(());
        }
        super::prune_old_days(&mut self.stats);
        write_stats(&self.path, &self.stats)?;
        self.stamp = stamp_of(&self.path);
        self.pending.clear();
        Ok(())
    }
}

/// One profile's activity stats at a time, read once and written after `WRITE_DEBOUNCE`.
#[derive(Default)]
pub(super) struct StatsStore {
    cached: Mutex<Option<CachedStats>>,
    write_scheduled: AtomicBool,
}

impl StatsStore {
    fn lock(&self) -> MutexGuard<'_, Option<CachedStats>> {
        self.cached.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// The stats of `path`, current with the file. Switching to another path (a profile switch)
    /// writes what the previous one still held.
    fn current<'a>(
        slot: &'a mut Option<CachedStats>,
        path: &Path,
    ) -> Result<&'a mut CachedStats, String> {
        if slot.as_ref().is_some_and(|cached| cached.path != path) {
            if let Some(mut previous) = slot.take() {
                previous.write()?;
            }
        }
        match slot {
            Some(cached) => cached.reload_if_replaced()?,
            None => *slot = Some(CachedStats::load(path)?),
        }
        slot.as_mut()
            .ok_or_else(|| "activity stats not loaded".to_string())
    }

    /// Adds samples in memory. Returns true when no write is scheduled yet, so the caller schedules
    /// one.
    pub(super) fn record(&self, path: &Path, samples: &[ActivitySample]) -> Result<bool, String> {
        let mut slot = self.lock();
        let cached = Self::current(&mut slot, path)?;
        apply_samples(&mut cached.stats, samples);
        cached.pending.extend_from_slice(samples);
        if cached.pending.len() > MAX_PENDING_SAMPLES {
            let excess = cached.pending.len() - MAX_PENDING_SAMPLES;
            cached.pending.drain(..excess);
        }
        Ok(!self.write_scheduled.swap(true, Ordering::SeqCst))
    }

    pub(super) fn read<T>(
        &self,
        path: &Path,
        read: impl FnOnce(&ActivityStatsFile) -> T,
    ) -> Result<T, String> {
        let mut slot = self.lock();
        let cached = Self::current(&mut slot, path)?;
        Ok(read(&cached.stats))
    }

    /// Writes samples still held in memory.
    pub(super) fn flush(&self) -> Result<(), String> {
        let mut slot = self.lock();
        self.write_scheduled.store(false, Ordering::SeqCst);
        match slot.as_mut() {
            Some(cached) => cached.write(),
            None => Ok(()),
        }
    }

    /// Forgets everything held, written or not, before the file is deleted.
    pub(super) fn forget(&self) {
        *self.lock() = None;
    }
}

#[cfg(test)]
mod tests {
    use super::StatsStore;
    use crate::usage::activity_stats::{
        read_stats, write_stats, ActivitySample, ActivityStatsFile,
    };
    use std::path::PathBuf;

    fn sample(date: &str, duration_ms: u64) -> ActivitySample {
        ActivitySample {
            date: date.into(),
            duration_ms,
            app_focused: true,
            user_active: true,
            active_project_id: None,
            active_terminal_id: None,
            agents: Vec::new(),
        }
    }

    fn temp_dir() -> PathBuf {
        let dir = std::env::temp_dir().join(format!("alethe-stats-{}", nanoid::nanoid!(8)));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn open_ms(store: &StatsStore, path: &std::path::Path, date: &str) -> u64 {
        store
            .read(path, |stats| {
                stats.days.get(date).map_or(0, |day| day.totals.app_open_ms)
            })
            .unwrap()
    }

    #[test]
    fn samples_stay_in_memory_until_flushed_then_land_in_one_write() {
        let dir = temp_dir();
        let path = dir.join("activity-stats.json");
        let store = StatsStore::default();
        assert!(store.record(&path, &[sample("2026-12-12", 5_000)]).unwrap());
        assert!(!store.record(&path, &[sample("2026-12-12", 3_000)]).unwrap());
        assert!(!path.exists());
        assert_eq!(open_ms(&store, &path, "2026-12-12"), 8_000);

        store.flush().unwrap();
        let written = read_stats(&path).unwrap();
        assert_eq!(written.days["2026-12-12"].totals.app_open_ms, 8_000);
        assert!(store.record(&path, &[sample("2026-12-12", 1_000)]).unwrap());
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_file_replaced_from_outside_is_reloaded_with_the_unwritten_samples() {
        let dir = temp_dir();
        let path = dir.join("activity-stats.json");
        let store = StatsStore::default();
        store.record(&path, &[sample("2026-12-12", 5_000)]).unwrap();
        store.flush().unwrap();
        store.record(&path, &[sample("2026-12-12", 2_000)]).unwrap();

        // A Cloud sync pull writes another device's history over the file.
        let mut pulled = ActivityStatsFile::default();
        pulled
            .days
            .entry("2026-12-11".into())
            .or_default()
            .totals
            .app_open_ms = 9_000;
        write_stats(&path, &pulled).unwrap();

        assert_eq!(open_ms(&store, &path, "2026-12-11"), 9_000);
        assert_eq!(open_ms(&store, &path, "2026-12-12"), 2_000);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn switching_profiles_writes_the_previous_one_first() {
        let dir = temp_dir();
        let first = dir.join("a.json");
        let second = dir.join("b.json");
        let store = StatsStore::default();
        store
            .record(&first, &[sample("2026-12-12", 4_000)])
            .unwrap();
        store
            .record(&second, &[sample("2026-12-12", 1_000)])
            .unwrap();

        assert_eq!(
            read_stats(&first).unwrap().days["2026-12-12"]
                .totals
                .app_open_ms,
            4_000
        );
        assert!(!second.exists());
        store.forget();
        assert!(!second.exists());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
