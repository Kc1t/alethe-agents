import { useCallback, useEffect, useRef, useState } from 'react'

import { looksLikeChoicePrompt } from '../../lib/agentPromptDelivery'
import type { Disposable, TerminalSession, WorkspaceSnapshot } from '../../lib/plugins/types'
import {
  buildSeats,
  EMPTY_SIGNALS,
  type Ghost,
  isErrorExit,
  type Seat,
  type SeatSignals,
} from './officeState'
import type { OfficeSource } from './source'

const TICK_MS = 400
const SCREEN_POLL_MS = 1_500
const SCREEN_LINES = 40
const PERMISSION_CLEARED_BY = new Set([
  'PostToolUse',
  'PostToolUseFailure',
  'Stop',
  'UserPromptSubmit',
])

type Watch = { output: Disposable; exit: Disposable }

export type OfficeData = {
  seats: Seat[]
  snapshot: WorkspaceSnapshot | null
  now: number
  open: (seat: Seat) => void
}

/**
 * Follows every live session while the office is open: output timing, exits, choice menus on
 * screen, Claude permission hooks and working → waiting transitions. Re-renders on a short tick
 * rather than per byte of output.
 */
export function useOffice(source: OfficeSource): OfficeData {
  const openedAt = useRef(Date.now())
  const signals = useRef(new Map<string, SeatSignals>())
  const ghosts = useRef(new Map<string, Ghost>())
  const lastStatus = useRef(new Map<string, string>())
  const known = useRef(new Map<string, TerminalSession>())
  const watches = useRef(new Map<string, Watch>())
  const [data, setData] = useState<Omit<OfficeData, 'open'>>({
    seats: [],
    snapshot: null,
    now: Date.now(),
  })

  const patch = useCallback((id: string, change: Partial<SeatSignals>) => {
    const current = signals.current.get(id) ?? EMPTY_SIGNALS
    signals.current.set(id, { ...current, ...change })
  }, [])

  const refresh = useCallback(() => {
    const now = Date.now()
    let sessions: TerminalSession[] = []
    let snapshot: WorkspaceSnapshot | null = null
    try {
      sessions = source.sessions()
      snapshot = source.snapshot()
    } catch {
      // a disabled plugin context throws; the office simply shows what it last knew
    }

    const live = new Set(sessions.map((session) => session.id))
    for (const session of sessions) {
      known.current.set(session.id, session)
      const previous = lastStatus.current.get(session.id)
      if (previous === 'working' && session.status === 'waiting' && !session.shell) {
        patch(session.id, { completedAt: now, permissionPending: false })
      }
      lastStatus.current.set(session.id, session.status)
      if (watches.current.has(session.id)) continue
      try {
        const id = session.id
        watches.current.set(id, {
          output: source.onOutput(id, () => patch(id, { lastOutputAt: Date.now() })),
          exit: source.onExit(id, (exit) => {
            const last = known.current.get(id)
            if (last && isErrorExit(exit)) {
              ghosts.current.set(`ghost:${id}`, { session: last, exit, at: Date.now() })
            }
          }),
        })
      } catch {
        // the session ended between listing and subscribing
      }
    }
    for (const [id, watch] of watches.current) {
      if (live.has(id)) continue
      watch.output.dispose()
      watch.exit.dispose()
      watches.current.delete(id)
      signals.current.delete(id)
      lastStatus.current.delete(id)
    }

    setData({
      seats: buildSeats(sessions, signals.current, ghosts.current, now, openedAt.current),
      snapshot,
      now,
    })
  }, [patch, source])

  useEffect(() => {
    refresh()
    const change = source.onChange(refresh)
    const hook = source.onHook((event) => {
      if (event.hook_event_name === 'PermissionRequest') {
        patch(event.sessionId, { permissionPending: true })
      } else if (PERMISSION_CLEARED_BY.has(event.hook_event_name)) {
        patch(event.sessionId, { permissionPending: false })
      }
    })
    const tick = window.setInterval(refresh, TICK_MS)
    const poll = window.setInterval(() => {
      for (const id of watches.current.keys()) {
        const session = known.current.get(id)
        if (!session || session.shell) continue
        try {
          const screen = source.readScreen(id, SCREEN_LINES)
          // null: the tab is not mounted, so its screen cannot be read; keep the last answer
          if (screen !== null) patch(id, { promptOpen: looksLikeChoicePrompt(screen) })
        } catch {
          patch(id, { promptOpen: false })
        }
      }
    }, SCREEN_POLL_MS)
    const watching = watches.current
    return () => {
      change.dispose()
      hook.dispose()
      window.clearInterval(tick)
      window.clearInterval(poll)
      for (const watch of watching.values()) {
        watch.output.dispose()
        watch.exit.dispose()
      }
      watching.clear()
    }
  }, [patch, refresh, source])

  const open = useCallback(
    (seat: Seat) => {
      if (seat.exit) {
        ghosts.current.delete(seat.key)
        try {
          source.focusTerminal(seat.session.terminalId)
        } catch {
          // the terminal was closed after it failed
        }
        return
      }
      // focus selects the pane first, then waits for an agent input it may never get (shells)
      void source.focusSession(seat.session.id).catch(() => undefined)
    },
    [source],
  )

  return { ...data, open }
}
