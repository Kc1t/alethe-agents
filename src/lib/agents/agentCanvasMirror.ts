import { listen } from '@tauri-apps/api/event'
import { useEffect } from 'react'

import { useAgentCanvasStore } from '../../stores/agentCanvasStore'
import { agentCanvasMirror, setAgentCanvasMirror } from '../tauri'

const MIRROR_EVENT = 'agent-canvas://mirror'
const PUBLISH_DEBOUNCE_MS = 300

/** How long a board that is being opened may still be missing before publishing stops. */
const BOARD_OPEN_GRACE_MS = 10_000

let stopPublishing: (() => void) | null = null
let publishedSeq = 0

function snapshot(): string {
  const { nodes, tasks, teamName, incarnations, pendingPrompts } = useAgentCanvasStore.getState()
  // Clock-based so a reloaded main window still publishes newer snapshots than before.
  publishedSeq = Math.max(publishedSeq + 1, Date.now())
  return JSON.stringify({ seq: publishedSeq, nodes, tasks, teamName, incarnations, pendingPrompts })
}

/**
 * Publishes the canvas on every change until no detached board is left open, then frees the
 * backend's copy. A board being opened gets a grace period, since the first snapshot goes out
 * before its window exists.
 */
function publishWhileBoardOpen(graceMs: number): void {
  if (stopPublishing) return
  const graceUntil = Date.now() + graceMs
  let timer: ReturnType<typeof setTimeout> | null = null
  const stop = () => {
    unsubscribe()
    if (timer) clearTimeout(timer)
    if (stopPublishing === stop) stopPublishing = null
    void setAgentCanvasMirror(null).catch(() => undefined)
  }
  const publish = () =>
    void setAgentCanvasMirror(snapshot())
      .then((boardOpen) => {
        if (!boardOpen && Date.now() > graceUntil && stopPublishing === stop) stop()
      })
      .catch(() => undefined)
  const unsubscribe = useAgentCanvasStore.subscribe(() => {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => {
      timer = null
      publish()
    }, PUBLISH_DEBOUNCE_MS)
  })
  stopPublishing = stop
  publish()
}

/**
 * Starts publishing the main window's subagent canvas so a detached orchestration board shows the
 * same subagents, including the ones that started before it opened (#247). Idempotent; it only
 * runs while a board is detached, so nothing is published while none is.
 */
export function startAgentCanvasMirror(): void {
  publishWhileBoardOpen(BOARD_OPEN_GRACE_MS)
}

/**
 * Resumes publishing after the main window reloads. The backend keeps the last snapshot for the
 * whole run, so one being there means a board was detached and may still be open; without this,
 * that board's canvas would stop updating until another board is detached.
 */
export function resumeAgentCanvasMirror(): void {
  void agentCanvasMirror()
    .then((raw) => {
      if (raw) publishWhileBoardOpen(0)
    })
    .catch(() => undefined)
}

/**
 * Keeps a detached board's canvas equal to what the main window publishes. The first read and the
 * live updates can arrive in either order, so only a newer snapshot replaces the one on screen.
 */
export function useAgentCanvasMirror(): void {
  useEffect(() => {
    let cancelled = false
    let unlisten: (() => void) | undefined
    let appliedSeq = 0
    const apply = (raw: string | null) => {
      if (cancelled || !raw) return
      try {
        const { seq, ...state } = JSON.parse(raw) as { seq: number } & Record<string, unknown>
        if (seq <= appliedSeq) return
        appliedSeq = seq
        useAgentCanvasStore.setState(state)
      } catch {
        // A malformed snapshot leaves the last good one on screen.
      }
    }
    void listen<string>(MIRROR_EVENT, (event) => apply(event.payload)).then((off) => {
      if (cancelled) off()
      else unlisten = off
    })
    void agentCanvasMirror()
      .then(apply)
      .catch(() => undefined)
    return () => {
      cancelled = true
      unlisten?.()
    }
  }, [])
}
