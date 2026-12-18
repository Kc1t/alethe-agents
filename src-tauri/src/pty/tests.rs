use super::lifecycle::{
    exit_reason, watcher_should_close, TEARDOWN_KILLED, TEARDOWN_NORMAL, TEARDOWN_SUSPENDED,
};
use super::scrollback_store::{
    compact_scrollback, lossy_from_char_boundary, read_file_tail, reset_scrollback_buffer,
    scrollback_tmp_path, ScrollbackFiles, MAX_OPEN_SCROLLBACKS,
};
use super::session::{apply_pty_size, resume_hidden_output, set_output_visible, HIDDEN_OUTPUT_CAP};
use super::stream::{
    activity_emit_due, env_preview, pty_stream_is_busy, push_activity_tail, PTY_BATCH_WINDOW,
};
#[cfg(not(windows))]
use super::teardown::process_group_target;
use super::*;
use portable_pty::{native_pty_system, PtySize};
use std::collections::VecDeque;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Every file the PTY module's code was split across, for the checks that scan all of it.
const PTY_SOURCES: &str = concat!(
    include_str!("mod.rs"),
    include_str!("commands/io.rs"),
    include_str!("commands/lifecycle.rs"),
    include_str!("commands/mod.rs"),
    include_str!("commands/process.rs"),
    include_str!("commands/spawn.rs"),
    include_str!("commands/spawn_steps.rs"),
    include_str!("lifecycle.rs"),
    include_str!("scrollback_store.rs"),
    include_str!("session.rs"),
    include_str!("shutdown.rs"),
    include_str!("spawn_guard.rs"),
    include_str!("spawn_memory.rs"),
    include_str!("stream.rs"),
    include_str!("teardown.rs"),
);

#[test]
fn env_preview_truncates_on_char_boundaries() {
    let path = format!("{}é\\José\\bin", "a".repeat(239));
    let preview = env_preview(&path, 240);
    assert_eq!(preview.chars().count(), 240);
    assert!(path.starts_with(&preview));
    assert_eq!(env_preview("ção", 240), "ção");
}

fn output_gate() -> (AtomicBool, Mutex<HiddenOutput>) {
    (AtomicBool::new(true), Mutex::new(HiddenOutput::default()))
}

fn record(hidden: &Mutex<HiddenOutput>, text: &str) {
    hidden.lock().unwrap().record(text);
}

#[test]
fn resume_returns_exactly_what_was_missed_while_hidden() {
    let (visible, hidden) = output_gate();
    set_output_visible(&visible, &hidden, false, None);
    record(&hidden, "one ");
    record(&hidden, "two");
    assert_eq!(
        resume_hidden_output(&visible, &hidden, None).as_deref(),
        Some("one two")
    );
    assert!(visible.load(Ordering::SeqCst));
    assert_eq!(resume_hidden_output(&visible, &hidden, None), None);
}

#[test]
fn resume_gives_up_when_another_path_showed_the_pane_first() {
    let (visible, hidden) = output_gate();
    set_output_visible(&visible, &hidden, false, None);
    record(&hidden, "missed");
    set_output_visible(&visible, &hidden, true, None);
    assert_eq!(resume_hidden_output(&visible, &hidden, None), None);
}

#[test]
fn resume_gives_up_when_the_backlog_overflowed() {
    let (visible, hidden) = output_gate();
    set_output_visible(&visible, &hidden, false, None);
    record(&hidden, &"x".repeat(HIDDEN_OUTPUT_CAP));
    record(&hidden, "y");
    assert_eq!(hidden.lock().unwrap().text.capacity(), 0);
    assert_eq!(resume_hidden_output(&visible, &hidden, None), None);
}

#[test]
fn hiding_again_starts_a_fresh_backlog() {
    let (visible, hidden) = output_gate();
    set_output_visible(&visible, &hidden, false, None);
    record(&hidden, "old");
    set_output_visible(&visible, &hidden, true, None);
    set_output_visible(&visible, &hidden, false, None);
    record(&hidden, "new");
    assert_eq!(
        resume_hidden_output(&visible, &hidden, None).as_deref(),
        Some("new")
    );
}

// A forced resize to the size the pty already has must not reach it: on ConPTY every resize
// repaints the viewport (#303). A real size change, or one undoing another viewer's, still does.
#[test]
fn a_same_size_resize_never_reaches_the_pty() {
    let pair = native_pty_system()
        .openpty(PtySize {
            rows: 24,
            cols: 80,
            pixel_width: 0,
            pixel_height: 0,
        })
        .expect("a pty");
    let master = &*pair.master;
    assert!(!apply_pty_size(master, 80, 24).unwrap());
    assert!(apply_pty_size(master, 100, 30).unwrap());
    assert!(!apply_pty_size(master, 100, 30).unwrap());
    let size = master.get_size().unwrap();
    assert_eq!((size.cols, size.rows), (100, 30));
    // A zero dimension is clamped the way the resize always was.
    assert!(apply_pty_size(master, 0, 0).unwrap());
    assert!(!apply_pty_size(master, 1, 1).unwrap());
}

#[cfg(not(windows))]
#[test]
fn process_group_target_never_widens_to_every_process() {
    assert_eq!(process_group_target(1234), Some(-1234));
    assert_eq!(process_group_target(0), None);
    assert_eq!(process_group_target(1), None);
    assert_eq!(process_group_target(u32::MAX), None);
}

// Inline module: the spawn guard in `process/child_env.rs` skips `#[cfg(test)] mod` blocks, and
// this test starts a process directly.
#[cfg(all(test, not(windows)))]
mod direct_spawn {
    use super::*;

    #[cfg(not(windows))]
    #[test]
    fn kill_process_tree_ends_the_whole_group() {
        use std::os::unix::process::{CommandExt, ExitStatusExt};
        // Its own group, like the setsid() portable-pty does for a real shell.
        let mut child = std::process::Command::new("sleep")
            .arg("30")
            .process_group(0)
            .spawn()
            .unwrap();
        kill_process_tree(child.id());
        assert_eq!(child.wait().unwrap().signal(), Some(libc::SIGTERM));
    }
}

/// Guards the invariant that made every terminal stop accepting keystrokes at once:
/// `kill_process_tree` runs `taskkill` and waits for it, and holding the child lock across
/// that stalled the snapshot path, which holds the global session lock that every write needs.
/// Guards the reason agents outlived the app: shutdown spawned a detached thread that killed
/// sessions one after another, and the process exited before it got through them. The next
/// attempt to resume one of those sessions then found the old process still holding it.
#[test]
fn shutdown_waits_for_the_kills_it_started() {
    let source = include_str!("shutdown.rs");
    let body = source
        .split("pub fn kill_all_sessions_background")
        .nth(1)
        .expect("the shutdown path exists");
    let body = &body[..body.len().min(2200)];

    assert!(
        body.contains("recv_timeout"),
        "shutdown must wait for the kills: a detached thread dies with the process"
    );
    assert!(
        !body.contains(
            "for session in drained {
                terminate_session"
        ),
        "kills must not run one after another: each waits on taskkill, so the cost adds up"
    );
}

#[test]
fn a_kill_never_runs_while_the_child_lock_is_held() {
    let source = PTY_SOURCES;
    for (index, _) in source.match_indices("child.lock()") {
        let tail = &source[index..];
        let statement_end = tail.find(';').unwrap_or(tail.len());
        let guard_scope = tail.find('{').unwrap_or(tail.len());
        if statement_end < guard_scope {
            continue;
        }
        let block_end = tail
            .find(
                "
    }",
            )
            .unwrap_or(tail.len().min(600));
        let block = &tail[..block_end.min(600)];
        assert!(
            !block.contains("kill_process_tree("),
            "a child lock is held across kill_process_tree near byte {index};                  read the pid, release the lock, then kill"
        );
    }
}

/// The snapshot paths run under the global session lock, so they must never wait on a child.
#[test]
fn telemetry_never_waits_on_a_child_lock() {
    let source = include_str!("commands/process.rs");
    let snapshot = source
        .split("fn list_pty_processes")
        .nth(1)
        .expect("list_pty_processes exists");
    let body = &snapshot[..snapshot.len().min(2000)];
    assert!(
        !body.contains(
            ".child
                        .lock()"
        ),
        "the process snapshot must use try_lock: it holds the lock every keystroke needs"
    );
}

#[test]
fn exit_reason_reports_exited_when_no_teardown_was_requested() {
    assert_eq!(exit_reason(TEARDOWN_NORMAL), "exited");
}

#[test]
fn exit_reason_preserves_every_teardown_flag() {
    assert_eq!(exit_reason(TEARDOWN_KILLED), "killed");
    assert_eq!(exit_reason(TEARDOWN_SUSPENDED), "suspended");
    assert_eq!(exit_reason(TEARDOWN_RESTARTED), "restarted");
}

#[test]
fn the_watcher_never_closes_a_session_whose_child_is_still_running() {
    assert!(!watcher_should_close(false, 0));
    assert!(!watcher_should_close(false, 10_000));
}

/// The child can die with its last lines still buffered, so closing on the spot would
/// truncate an installer's or an agent's final output.
#[test]
fn the_watcher_waits_out_the_drain_grace_before_closing() {
    assert!(!watcher_should_close(true, 0));
    assert!(!watcher_should_close(true, 499));
    assert!(watcher_should_close(true, 500));
    assert!(watcher_should_close(true, 1_500));
}

/// Same invariant the kill path has: the snapshot and keystroke paths queue behind this lock,
/// so the watcher may only peek at the child and must sleep with the guard released.
#[test]
fn the_child_watcher_never_holds_the_child_lock_across_a_wait() {
    let source = include_str!("lifecycle.rs");
    let probe = source
        .split("fn child_has_exited")
        .nth(1)
        .expect("the watcher probe exists");
    let probe = &probe[..probe.find("\n}").unwrap_or(probe.len())];

    assert!(
        probe.contains("try_wait"),
        "the watcher must poll the child, never block on it"
    );
    assert!(
        !probe.contains("child.wait()"),
        "a blocking wait under the child lock stalls every terminal in the app"
    );
    assert!(
        !probe.contains("thread::sleep"),
        "the poll sleep must run outside the child lock"
    );
}

#[test]
fn the_child_watcher_is_scoped_to_wsl_sessions() {
    let source = include_str!("commands/spawn.rs");
    let spawn = source
        .split("let watch_child_exit = wsl_target.is_some();")
        .nth(1)
        .expect("the watcher is gated on the WSL target");
    let body = &spawn[..spawn.len().min(600)];

    assert!(
        body.contains("if watch_child_exit {"),
        "the watcher thread must only be spawned for WSL sessions"
    );
    assert!(
        body.contains("child_has_exited"),
        "the gated block must be the one that polls the child"
    );
}

#[test]
fn a_lone_chunk_is_emitted_without_waiting_for_the_window() {
    assert!(!pty_stream_is_busy(false, None));
    assert!(!pty_stream_is_busy(false, Some(Duration::from_millis(500))));
}

#[test]
fn a_burst_waits_for_the_window() {
    assert!(pty_stream_is_busy(true, None));
    assert!(pty_stream_is_busy(false, Some(Duration::from_millis(3))));
    assert!(!pty_stream_is_busy(false, Some(PTY_BATCH_WINDOW)));
}

#[test]
fn the_batch_loop_does_not_sleep_between_emits() {
    let source = PTY_SOURCES;
    let needle = ["tokio::time::sleep(Duration::from_millis(", "2))"].concat();
    assert!(!source.contains(&needle));
}

#[test]
fn a_missing_scrollback_folder_is_created_on_write() {
    let dir = std::env::temp_dir().join(format!("alethe-scrollback-{}", nanoid::nanoid!()));
    let path = dir.join("nested").join("pty.bin");
    let mut files = ScrollbackFiles::default();
    files.append(&path, b"hello");
    assert_eq!(fs::read(&path).unwrap(), b"hello");
    files.append(&path, b" world");
    assert_eq!(fs::read(&path).unwrap(), b"hello world");
    let _ = fs::remove_dir_all(&dir);
}

fn scrollback_test_dir() -> PathBuf {
    std::env::temp_dir().join(format!("alethe-scrollback-{}", nanoid::nanoid!()))
}

#[test]
fn queued_appends_to_one_file_are_written_in_order_as_one() {
    let dir = scrollback_test_dir();
    let a = dir.join("a.bin");
    let b = dir.join("b.bin");
    let mut files = ScrollbackFiles::default();
    files.apply(vec![
        ScrollbackWrite::Append {
            path: a.clone(),
            bytes: b"1".to_vec(),
        },
        ScrollbackWrite::Append {
            path: b.clone(),
            bytes: b"x".to_vec(),
        },
        ScrollbackWrite::Append {
            path: a.clone(),
            bytes: b"2".to_vec(),
        },
    ]);
    assert_eq!(fs::read(&a).unwrap(), b"12");
    assert_eq!(fs::read(&b).unwrap(), b"x");
    assert_eq!(files.open.len(), 2);
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn an_overwrite_replaces_earlier_appends_and_later_ones_follow_it() {
    let dir = scrollback_test_dir();
    let path = dir.join("pty.bin");
    let mut files = ScrollbackFiles::default();
    let (done_tx, done_rx) = std::sync::mpsc::channel();
    files.apply(vec![
        ScrollbackWrite::Append {
            path: path.clone(),
            bytes: b"stale".to_vec(),
        },
        ScrollbackWrite::Overwrite {
            path: path.clone(),
            bytes: b"full".to_vec(),
        },
        ScrollbackWrite::Append {
            path: path.clone(),
            bytes: b"+new".to_vec(),
        },
        ScrollbackWrite::Barrier(done_tx),
    ]);
    assert!(done_rx.try_recv().is_ok());
    assert_eq!(fs::read(&path).unwrap(), b"full+new");
    assert!(!scrollback_tmp_path(&path).exists());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn a_forgotten_scrollback_drops_its_queued_appends_and_handle() {
    let dir = scrollback_test_dir();
    let path = dir.join("pty.bin");
    let mut files = ScrollbackFiles::default();
    files.append(&path, b"kept");
    files.apply(vec![
        ScrollbackWrite::Append {
            path: path.clone(),
            bytes: b"dropped".to_vec(),
        },
        ScrollbackWrite::Forget { path: path.clone() },
    ]);
    assert!(files.open.is_empty());
    assert_eq!(fs::read(&path).unwrap(), b"kept");
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn compaction_keeps_the_tail_through_a_rename() {
    let dir = scrollback_test_dir();
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("pty.bin");
    let mut big = vec![b'a'; SCROLLBACK_CAP_BYTES];
    big.extend_from_slice(b"tail");
    fs::write(&path, &big).unwrap();
    compact_scrollback(&path);
    let after = fs::read(&path).unwrap();
    assert_eq!(after.len(), SCROLLBACK_CAP_BYTES);
    assert!(after.ends_with(b"tail"));
    assert!(!scrollback_tmp_path(&path).exists());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn the_least_recently_written_scrollback_is_closed_past_the_limit() {
    let dir = scrollback_test_dir();
    let mut files = ScrollbackFiles::default();
    for index in 0..=MAX_OPEN_SCROLLBACKS {
        files.append(&dir.join(format!("{index}.bin")), b"x");
    }
    assert_eq!(files.open.len(), MAX_OPEN_SCROLLBACKS);
    assert!(!files.open.contains_key(&dir.join("0.bin")));
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn scrollback_cap_keeps_long_agent_chats() {
    assert!(SCROLLBACK_CAP_BYTES >= 4 * 1024 * 1024);
}

#[test]
fn clearing_a_full_scrollback_releases_all_buffered_content() {
    let initial = VecDeque::from(vec![b'x'; SCROLLBACK_CAP_BYTES]);
    let mut buffer = ScrollbackBuffer::new(initial);
    buffer.pending = vec![b'y'; 256 * 1024];
    buffer.dirty = true;

    reset_scrollback_buffer(&mut buffer);

    assert!(buffer.data.is_empty());
    assert!(buffer.pending.is_empty());
    assert!(!buffer.dirty);
}

#[test]
fn deque_tail_copies_across_the_ring_seam() {
    // push_front on a ring that starts at slot 0 wraps it, so the bytes sit in two slices.
    let mut data: VecDeque<u8> = VecDeque::new();
    data.extend(b"efgh");
    for byte in b"dcba" {
        data.push_front(*byte);
    }
    assert!(
        !data.as_slices().1.is_empty(),
        "the test needs a wrapped ring"
    );
    assert_eq!(deque_tail(&data, 6), b"cdefgh");
    assert_eq!(deque_tail(&data, 3), b"fgh");
    assert_eq!(deque_tail(&data, 100), b"abcdefgh");
    assert_eq!(deque_tail(&VecDeque::new(), 4), b"");
}

#[test]
fn a_tail_cut_inside_a_character_drops_its_remains() {
    let text = "aãb".as_bytes();
    assert_eq!(lossy_from_char_boundary(&text[2..]), "b");
    assert_eq!(lossy_from_char_boundary(text), "aãb");
}

#[test]
fn file_tail_reads_only_the_end() {
    let dir = std::env::temp_dir().join(format!("alethe-tail-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let path = dir.join("scrollback.bin");
    fs::write(&path, b"0123456789").unwrap();
    assert_eq!(read_file_tail(&path, 4).unwrap(), b"6789");
    assert_eq!(read_file_tail(&path, 64).unwrap(), b"0123456789");
    assert!(read_file_tail(&dir.join("missing.bin"), 4)
        .unwrap()
        .is_empty());
    let _ = fs::remove_dir_all(&dir);
}

#[test]
fn activity_payload_keeps_only_the_recent_tail() {
    let mut pending = String::new();
    push_activity_tail(&mut pending, "abc", 8);
    push_activity_tail(&mut pending, "defgh", 8);
    assert_eq!(pending, "abcdefgh");
    push_activity_tail(&mut pending, "ij", 8);
    assert_eq!(pending, "cdefghij");
    push_activity_tail(&mut pending, "0123456789", 8);
    assert_eq!(pending, "23456789");
}

#[test]
fn activity_payload_is_cut_at_a_character_boundary() {
    let mut pending = String::new();
    // Two bytes per accented letter: the cut never lands inside one.
    push_activity_tail(&mut pending, "ãéí", 4);
    assert_eq!(pending, "éí");
    push_activity_tail(&mut pending, "aé", 4);
    assert_eq!(pending, "aé");
    push_activity_tail(&mut pending, "ãé", 3);
    assert_eq!(pending, "é");
}

#[test]
fn activity_emit_due_fires_immediately_on_first_call() {
    assert!(activity_emit_due(None, PTY_ACTIVITY_EMIT_INTERVAL_MS));
}

#[test]
fn activity_emit_due_throttles_until_interval_elapses() {
    let just_emitted = Instant::now();
    assert!(!activity_emit_due(
        Some(just_emitted),
        PTY_ACTIVITY_EMIT_INTERVAL_MS
    ));

    let stale = Instant::now() - Duration::from_millis(PTY_ACTIVITY_EMIT_INTERVAL_MS as u64 + 1);
    assert!(activity_emit_due(
        Some(stale),
        PTY_ACTIVITY_EMIT_INTERVAL_MS
    ));
}
