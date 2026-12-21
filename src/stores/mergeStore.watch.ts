/** Ephemeral conflict-agent terminal and the "awaiting review" watch that follows it. */
import { getLocale } from '../lib/i18n'
import {
  type ConflictEnv,
  listenFileChanged,
  listenPtyExit,
  readTextFile,
  unwatchFile,
  watchFile,
} from '../lib/tauri'
import { useMergeStore } from './mergeStore'
import { providerArgs, retryPrompt } from './mergeStore.prompts'
import type { MergeState } from './mergeStore.types'
import { useProjectsStore } from './projectsStore'

/** Closes the old terminal (if any) and opens a new one pointing at the same cwd — there's no "resuming" a dead PTY, only recreating it (see the plan's design decision). */
export function reopenAgentTerminal(
  set: (partial: Partial<MergeState>) => void,
  get: () => MergeState,
  failureContext: string,
) {
  const { projectId, agentTerminalId, env } = get()
  if (!projectId || !env) return
  const store = useProjectsStore.getState()
  const project = store.projects.find((p) => p.id === projectId)
  if (!project) return
  if (agentTerminalId) {
    store.deleteTerminal(projectId, agentTerminalId)
  }
  const provider = project.conflictAgentProvider ?? 'claude'
  const model = project.conflictAgentModel
  const terminal = store.createTerminal(projectId, {
    name: `merge ${env.id.slice(0, 6)}`,
    cwd: env.path,
    firstTab: {
      type: provider,
      cwd: env.path,
      extraArgs: providerArgs(model),
      initialInput: retryPrompt(failureContext, getLocale()),
    },
    ephemeralConflictAgent: true,
    joinOpenTab: true,
  })
  set({ agentTerminalId: terminal.id })
  beginResolvingWatch(env, terminal.id)
}

// --- Automatic "awaiting review" trigger (3 cascading layers) ---
//
// NO layer validates, commits, or integrates anything on its own — they
// only detect that the agent signaled "done" and stop, waiting for manual
// confirmation (Validate/Integrate buttons in the UI, `awaiting_review`
// phase). Explicit user request: the old trigger called merge_finalize
// (validate+commit+integrate all together) on its own as soon as any layer
// fired, with no human confirming whether the agent's resolution made
// sense — confirmed live as reckless (the agent merged incompatible
// content into a single file, without asking, and it was
// committed/integrated automatically).
//   1. watchFile on the ALETHE_RESOLVED marker (fastest, if the agent creates it).
//   2. pty://exit of the agent's terminal (process died — finished or
//      crashed; "Validate" shows which one it was, we don't decide here).
//   3. cheap periodic poll (fallback in case the OS's watchFile misses the
//      marker's creation event — only re-reads the file, never calls the backend).

const POLL_INTERVAL_MS = 7000

let activeWatch: { stop: () => void } | null = null

export function stopResolvingWatch() {
  activeWatch?.stop()
  activeWatch = null
}

export function beginResolvingWatch(env: ConflictEnv, agentTerminalId: string) {
  stopResolvingWatch()
  const markerPath = `${env.path.replace(/[\\/]+$/, '')}/ALETHE_RESOLVED`
  let stopped = false
  let pollTimer: ReturnType<typeof setInterval> | null = null
  let unlistenFile: (() => void) | null = null
  let unlistenExit: (() => void) | null = null

  const signal = () => {
    if (stopped) return
    activeWatch?.stop()
    if (useMergeStore.getState().phase === 'resolving') {
      useMergeStore.setState({ phase: 'awaiting_review' })
    }
  }

  void (async () => {
    try {
      await watchFile(markerPath)
      unlistenFile = await listenFileChanged((path) => {
        if (path === markerPath) signal()
      })
    } catch (err) {
      console.warn('[mergeStore] watchFile unavailable, continuing with only pty-exit/poll:', err)
    }
    try {
      unlistenExit = await listenPtyExit(agentTerminalId, () => signal())
    } catch (err) {
      console.warn('[mergeStore] listenPtyExit failed:', err)
    }
    pollTimer = setInterval(() => {
      readTextFile(markerPath)
        .then(() => signal())
        .catch(() => {
          /* marker doesn't exist yet — nothing to do, just wait for the next tick */
        })
    }, POLL_INTERVAL_MS)

    // Race: if we already left resolving while the async setup was
    // running, tear down right away instead of leaking listeners/timer.
    if (useMergeStore.getState().phase !== 'resolving' || stopped) {
      unlistenFile?.()
      unlistenExit?.()
      if (pollTimer) clearInterval(pollTimer)
      void unwatchFile(markerPath).catch(() => {})
    }
  })()

  activeWatch = {
    stop: () => {
      if (stopped) return
      stopped = true
      if (pollTimer) clearInterval(pollTimer)
      unlistenFile?.()
      unlistenExit?.()
      void unwatchFile(markerPath).catch(() => {})
    },
  }
}
