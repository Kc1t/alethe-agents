# Performance audit — terminals and agents

Read-only audit (2026-12) of the PTY backend, the xterm frontend, and the agent monitoring layer,
looking at behavior with 10–30 concurrent agents. Nothing here is implemented yet. Items marked
**verified** were re-checked against the code; the rest come from the audit passes and should be
re-confirmed before changing them.

## Already done well (do not redo)

- PTY output is coalesced into 16 ms / 64 KB batches before `pty://data` (`pty.rs:670`).
- The frontend writes through a rAF queue with a 16 KB/frame budget, `isInputPending` yield and a
  512 KB backlog cap (`useXtermSession.ts:496-550`).
- Hidden PTYs switch to throttled `pty://activity` and replay on show (`set_pty_visible`,
  `resumePtyOutput`).
- WebGL is capped at 8 contexts and released on hide (`terminalWebgl.ts`).
- Debounced ResizeObserver that skips no-op fits; memory-budgeted scrollback; clean listener
  teardown (no leaks found).
- `orchestrator_activity::Hub` batches with a condvar; `agent_cost` tails transcripts from a saved
  offset; `startVisibleInterval` pauses pollers when hidden; `cli_resolver` caches launchers.

## Batch 1 — small, local, high value

1. **Scrollback path recomputed on every flush** (**verified**). `push_scrollback`
   (`pty.rs:1693`) calls `scrollback_path` → `paths::profile_data_dir` →
   `profiles::ensure_profiles_index`, which reads and parses the profiles JSON and runs several
   `create_dir_all` ~4×/s per streaming PTY, inside a tokio task. The writer thread also runs
   `create_dir_all` before every append (`pty.rs:1627`). Fix: resolve the path once at spawn (and
   on profile switch), store it in `ScrollbackBuffer`, create the directory once.
2. **Fixed 16 ms latency on every echo** (**verified**). After the first chunk the batch loop
   always waits for the full 16 ms window, then sleeps 2 ms (`pty.rs:670-716`). Fix: drain with
   `try_recv`, emit immediately when the queue is empty, use the 16 ms window only while the stream
   is busy; drop the 2 ms sleep.
3. **`recordIo` triggers app-wide store updates** (**verified**). `terminalsStore.recordIo`
   (`terminalsStore.ts:115`) copies `byPtyId` on each throttled output event (~120/s with 30 PTYs),
   re-running every `useTerminalsStore` selector and the `activityTracker` sync. `lastIoAt` is only
   read imperatively via `getState()` (`useXtermSession.ts:1884,2056`,
   `useResourceSupervisor.ts:74,92`). Fix: keep `lastIoAt` in a non-reactive module `Map` (e.g.
   `ptyIoClock.ts`).
4. **Two completion monitors per agent PTY; registry collision** (**verified**).
   `activityTracker.ts:93` and `useXtermSession.ts` each create an `AgentCompletionMonitor` and
   their own data/activity listeners, so the five-regex `stripTerminalControls` runs twice per
   chunk. `monitors.set(options.ptyId, this)` (`agentCompletionMonitor.ts:41`) lets one overwrite
   the other, so `recordAgentInput` reaches only one of them (bug). Fix: one shared monitor per
   PTY; while already `working`, store `lastOutputAt` and re-check from a single timer instead of
   resetting a timer per chunk.
5. **UTF-8 panic in `health_probe`** (**verified**, correctness). `append_capped`
   (`health_probe.rs:163`) does `guard.drain(0..excess)` on a `String`; it panics when `excess`
   lands inside a multi-byte character. Fix: advance to the next char boundary as `push_reply` does.

## Batch 2 — high impact, moderate scope

6. **Full orchestrator snapshot per Codex token** (**verified**). `item/agentMessage/delta`
   (`orchestrator_core.rs:3089`) falls through to `notify` (`:2427`), which builds
   `inner.snapshot()` for every job under the core lock and sends it to the webview; the feed store,
   `useWorkersOnScreen` and the orchestrator UI then re-run. Fix: `notify` marks dirty and signals a
   dispatcher that builds and sends at most one snapshot every ~150–250 ms (same pattern as
   `orchestrator_activity::Hub`); later, per-job deltas.
7. **WebGL slots go to invisible panes and are never handed on** (**verified**).
   `ptyVisibility.ts:30-40` reports kept-alive background panes as visible, so they take WebGL slots
   while on-screen panes fall back to the DOM renderer. `terminalWebgl.ts:30` returns early at the
   cap and never grants a freed slot to a waiting pane; context loss is never retried. Fix: separate
   "streaming" from "on screen"; keep a queue of terminals waiting for a slot; retry once after
   context loss; delay release by 2–5 s to avoid shader/atlas rebuilds on quick tab switches.

## Batch 3 — sessions, scrollback, locks

8. **Codex sessions tree walked without cache** (`codex_sessions.rs:129`,
   `find_codex_session_file` `:157`, `agent_cost.rs:299`): every launch validation and every 6 s
   title poll walks all of `~/.codex/sessions` and parses each first line (large `session_meta`)
   into a `Value`. Fix: process-wide index path → `(id, cwd, source, started_at)` fed by
   `session_watcher`; typed parsing; look up by filename suffix.
9. **OpenCode discovery spawns the CLI forever** (`useXtermSession.ts:1690-1720`):
   `opencode session list` every 15 s for the pane's life, even when hidden;
   `GsdSyncActivityView` runs `opencode export` every 5 s. Fix: read `opencode.db` directly or use
   the bridge status push; cap attempts; `startVisibleInterval`.
10. **Claude title reads the whole transcript** (`claude_sessions.rs:462`); `list_claude_sessions`
    re-parses every transcript on each open. Fix: early-exit title scan; cache metadata by
    `(path, len, mtime)` and extend incrementally from an offset.
11. **Hidden PTYs emit up to 256 KB per activity event** (`pty.rs:592-602`); the frontend only
    needs the tail. Fix: send the last 4–8 KB plus a byte count, trimmed at emit time.
12. **`attach_pty` copies up to 512 KB under the global sessions lock** (`pty.rs:990-1004`),
    blocking `write_pty` for every pane during restore; the disk fallback reads up to 8 MB to
    return a tail. Fix: clone the scrollback `Arc`, release the lock, copy via `as_slices()`; seek
    to the tail on disk.
13. **Scrollback writer**: one global thread, unbounded queue, reopen per append, non-atomic
    in-place 8 MB compaction (`pty.rs:1598-1646`). Fix: one open `File` per PTY, tmp → rename
    compaction, merge queued appends, bounded channel.

## Batch 4 — larger refactor

14. **Raw-bytes channel for PTY output** (`pty.rs:587`). Output goes through `app.emit` as a JSON
    string, so every ESC becomes `\u001b` and TUI output grows ~1.5–3×. Fix: pass a
    `tauri::ipc::Channel` to `spawn_pty`/`attach_pty`, send raw bytes, `term.write(Uint8Array)`;
    removes the Rust UTF-8 carry logic. Touches `src/lib/tauri/pty.ts` and `useXtermSession.ts`.

## Other findings (medium / low)

- `touchTerminalUsage` rewrites `projects` on every pointer-down in a pane, re-rendering
  `WorkspaceView` and scheduling a `projects.json` save; skip when already most-recent or < 30 s.
- `ptyVisibility` adds 2 store subscriptions per caller and recomputes on any `uiStore` change;
  use one module-level subscription with slice checks.
- `clampHorizontalScroll` runs 3 `querySelector`s and DOM writes per flush and reads `scrollWidth`
  per keystroke (`useXtermSession.ts:458`); cache elements or move to CSS.
- One rAF + 250 ms watchdog timer per terminal; a shared scheduler with a global per-frame budget
  would scale better.
- Codex resume-error regex runs for the whole session (`useXtermSession.ts:1772`); stop after
  ~15 s.
- Per-pane drag-drop and `agent-hook` listeners; one module-level dispatcher each.
- Resource sampler refreshes all processes every 5 s and measures PTY processes twice
  (`resources.rs`); cache per pid per cycle.
- Hook events (`agent_events.rs:1445`): up to 1 MB bodies parsed to `Value`, re-emitted whole and
  logged synchronously; parse typed, strip `tool_response`, buffered log writer.
- `agent_cost` parses every appended line; pre-filter on `"usage"` / `"token_count"`. More than 256
  transcripts trigger `tallies.clear()` (`agent_cost.rs:160`) and full re-reads; use LRU eviction.
- `agentCanvasStore` never prunes nodes; `nodeCostStore` polls finished nodes every 4 s.
- Activity heatmap re-parses grown transcripts from byte 0 (`claude_sessions.rs:566`).
- `opencode db path` CLI is run on every call (`agent_cost.rs:21`); cache in a `OnceLock`.
- `activity_stats` file fully read/rewritten every 30 s; keep in memory, debounce writes.
- `session_watcher` keeps every historical Codex path in memory; seed from recent days only.
- `process_tree` spawns a thread per PTY register/unregister; use one debounced worker.
- One-shot PTYs poll every 250 ms on Unix because `wait_for_process_exit` is a no-op there.
- Simple PTY commands (`set_pty_visible`, `update_pty_runtime_meta`, …) run on the main thread;
  mark them `#[tauri::command(async)]` and log after releasing the lock.
- Memory: panes hidden for minutes keep full xterm buffers (8–15 MB each); dispose and rebuild from
  `attachPty` on show.
