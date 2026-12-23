/**
 * Idle stop of chat agent processes. A chat's agent (plus the MCP servers it starts) holds hundreds
 * of MB, so one that is neither on screen nor doing anything is stopped after a while; the next
 * send resumes it with `--resume`.
 */
import type { OrchestratorSnapshot } from '../lib/tauri'
import type { ChatBlock, ChatConversation } from '../lib/types'
import type { WorkspaceContainer } from '../lib/workspace.types'
import { chatPlannerId } from './chatStore.helpers'
import type { ChatState } from './chatStore.types'

export const IDLE_STOP_MS = 3 * 60_000
/**
 * A process is first seen a little after it starts, and its first tool can be stamped just before
 * that; work this much older than the first sighting still counts as the process's own.
 */
const SEEN_MARGIN_MS = 60_000

export type ChatIdleSlice = Pick<
  ChatState,
  'panes' | 'gridPanes' | 'live' | 'approvals' | 'queued' | 'conversations'
>

/** What the person can see right now inside the app; the OS window state plays no part. */
export type ChatScreen = {
  /** The standalone Chat view is the active view. */
  chatViewActive: boolean
  /** Workspace pane ids rendered on the surface the person is looking at. */
  onScreenPanes: ReadonlySet<string>
}

type ScreenInputs = {
  activeView: string
  containers: readonly Pick<WorkspaceContainer, 'paneIds' | 'collapsed'>[]
  isolatedPaneId: string | null | undefined
  workspaceFlat: boolean
}

/**
 * Mirrors the `onScreen` rule of `computeVisibleFocusedPtyIds` (lib/pty/ptyVisibility.ts) at pane
 * level, since a chat pane has no PTY. `workspace.containers` is the active workspace tab only:
 * panes of background tabs live in snapshots and are left out, as are collapsed containers. Flat
 * mode renders collapsed containers' panes, so collapse is ignored there.
 */
export function screenOf(inputs: ScreenInputs): ChatScreen {
  const onScreenPanes = new Set<string>()
  if (inputs.activeView === 'workspace') {
    for (const container of inputs.containers) {
      if (container.collapsed && !inputs.workspaceFlat) continue
      for (const id of container.paneIds) onScreenPanes.add(id)
    }
    if (inputs.isolatedPaneId) onScreenPanes.add(inputs.isolatedPaneId)
  }
  return { chatViewActive: inputs.activeView === 'chat', onScreenPanes }
}

export function chatOnScreen(
  state: Pick<ChatState, 'panes' | 'gridPanes'>,
  screen: ChatScreen,
  id: string,
): boolean {
  if (screen.chatViewActive && state.panes.includes(id)) return true
  for (const [pane, conv] of Object.entries(state.gridPanes))
    if (conv === id && screen.onScreenPanes.has(pane)) return true
  return false
}

function runningTask(blocks: readonly ChatBlock[], since: number): boolean {
  return blocks.some(
    (block) =>
      block.kind === 'tool' &&
      ((block.task?.status === 'running' && block.startedAt >= since) ||
        runningTask(block.children ?? [], since)),
  )
}

/**
 * Work started by this process that can still be under way while the turn is not busy: a `!`
 * command and background tasks (subagents, background shells) the agent reported as running.
 * Entries older than `since` belong to an earlier process, which took them down with it.
 */
export function conversationHasWork(conv: ChatConversation | undefined, since: number): boolean {
  if (!conv) return false
  // Runs on every store update for each off-screen chat; conversations are replaced, never mutated
  const cached = workCache.get(conv)
  if (cached?.since === since) return cached.work
  const work = scanForWork(conv, since)
  workCache.set(conv, { since, work })
  return work
}

const workCache = new WeakMap<ChatConversation, { since: number; work: boolean }>()

function scanForWork(conv: ChatConversation, since: number): boolean {
  return conv.messages.some((message) =>
    message.role === 'user'
      ? message.shell?.status === 'running' && message.at >= since
      : runningTask(message.blocks, since),
  )
}

/** Anything the chat is doing or waiting on; such a chat is never stopped. */
export function chatWorking(state: ChatIdleSlice, id: string, since: number): boolean {
  return (
    Boolean(state.live[id]?.busy) ||
    (state.approvals[id]?.length ?? 0) > 0 ||
    (state.queued[id]?.length ?? 0) > 0 ||
    conversationHasWork(
      state.conversations.find((conv) => conv.id === id),
      since,
    )
  )
}

export function idleAndHidden(
  state: ChatIdleSlice,
  screen: ChatScreen,
  id: string,
  since: number,
): boolean {
  return !chatOnScreen(state, screen, id) && !chatWorking(state, id, since)
}

/** Whether workers or shells this chat started through the orchestrator are still live. */
export function plannerWorking(snapshot: OrchestratorSnapshot, conversationId: string): boolean {
  const planner = chatPlannerId(conversationId)
  const jobs = snapshot.jobs.some(
    (job) =>
      job.plannerId === planner &&
      !job.supersededBy &&
      (job.status === 'running' ||
        job.status === 'queued' ||
        job.status === 'blocked' ||
        job.pendingApproval !== null),
  )
  const shells = snapshot.shells.some(
    (shell) =>
      shell.status === 'running' && shell.owner?.kind === 'planner' && shell.owner.id === planner,
  )
  return jobs || shells
}

export type IdleStopperDeps = {
  delayMs: number
  /** Conversation ids with a live agent process. */
  running: () => Iterable<string>
  read: () => { state: ChatIdleSlice; screen: ChatScreen }
  /** Resolves true while the chat's orchestration run still has live workers or shells. */
  plannerBusy: (id: string) => Promise<boolean>
  stop: (id: string) => void
  now?: () => number
}

/**
 * Arms one timer per running chat that is idle and off screen, cancels it the moment that stops
 * being true, and re-checks everything when it fires. Call `sync` on every relevant store change.
 */
export function createIdleStopper(deps: IdleStopperDeps) {
  const now = deps.now ?? Date.now
  const timers = new Map<string, { handle: ReturnType<typeof setTimeout> }>()
  const seenSince = new Map<string, number>()

  const idle = (id: string) => {
    const { state, screen } = deps.read()
    return idleAndHidden(state, screen, id, seenSince.get(id) ?? 0)
  }
  const isRunning = (id: string) => [...deps.running()].includes(id)

  const arm = (id: string) => {
    const entry = {
      handle: setTimeout(() => {
        void fire(id, entry)
      }, deps.delayMs),
    }
    timers.set(id, entry)
  }

  const fire = async (id: string, entry: { handle: ReturnType<typeof setTimeout> }) => {
    if (timers.get(id) !== entry) return
    if (!isRunning(id) || !idle(id)) {
      timers.delete(id)
      return
    }
    let busy: boolean
    try {
      busy = await deps.plannerBusy(id)
    } catch {
      busy = true
    }
    // A sync during the wait may have cancelled or replaced this timer
    if (timers.get(id) !== entry) return
    timers.delete(id)
    if (!isRunning(id) || !idle(id)) return
    if (busy) {
      arm(id)
      return
    }
    deps.stop(id)
  }

  const sync = () => {
    const running = new Set(deps.running())
    for (const id of seenSince.keys()) if (!running.has(id)) seenSince.delete(id)
    for (const id of running) if (!seenSince.has(id)) seenSince.set(id, now() - SEEN_MARGIN_MS)
    for (const [id, entry] of timers) {
      if (running.has(id) && idle(id)) continue
      clearTimeout(entry.handle)
      timers.delete(id)
    }
    for (const id of running) if (!timers.has(id) && idle(id)) arm(id)
  }

  const dispose = () => {
    for (const entry of timers.values()) clearTimeout(entry.handle)
    timers.clear()
    seenSince.clear()
  }

  return { sync, dispose, armed: (id: string) => timers.has(id) }
}
