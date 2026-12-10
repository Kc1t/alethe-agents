import type { TerminalExit, TerminalSession, WorkspaceSnapshot } from '../../lib/plugins/types'

/** What a character at a desk is acting out. */
export type Mood = 'typing' | 'question' | 'celebrating' | 'idle' | 'sleeping' | 'error' | 'off'

/** Output arriving within this window reads as typing, for agents and shells alike. */
export const TYPING_WINDOW_MS = 1_600
/** How long a character celebrates after its agent finishes a turn. */
export const CELEBRATE_MS = 7_000
/** No output for this long while waiting puts a character to sleep. */
export const SLEEP_AFTER_MS = 60_000
/** A desk whose process died with an error stays on the floor this long, unless opened. */
export const GHOST_TTL_MS = 5 * 60_000

/** What the office observed about one session while it was open. */
export type SeatSignals = {
  /** Last time output arrived through `terminals.onOutput`. */
  lastOutputAt: number | null
  /** The rendered screen shows an approval or choice menu. */
  promptOpen: boolean
  /** A Claude `PermissionRequest` hook is pending (only with conversation hooks on). */
  permissionPending: boolean
  /** Last time the session went from `working` to `waiting`. */
  completedAt: number | null
}

export const EMPTY_SIGNALS: SeatSignals = {
  lastOutputAt: null,
  promptOpen: false,
  permissionPending: false,
  completedAt: null,
}

export type Seat = {
  key: string
  session: TerminalSession
  mood: Mood
  /** Present on a desk whose process already ended with an error. */
  exit: TerminalExit | null
}

export function moodOf(
  session: TerminalSession,
  signals: SeatSignals,
  now: number,
  openedAt: number,
): Mood {
  if (session.disabled || session.status === 'disabled') return 'off'
  if (session.status === 'offline') return 'error'
  if (!session.shell && (signals.promptOpen || signals.permissionPending)) return 'question'
  const outputRecent =
    signals.lastOutputAt !== null && now - signals.lastOutputAt < TYPING_WINDOW_MS
  if (session.status === 'working' || outputRecent) return 'typing'
  if (signals.completedAt !== null && now - signals.completedAt < CELEBRATE_MS) return 'celebrating'
  const quietSince = Math.max(
    signals.lastOutputAt ?? 0,
    signals.completedAt ?? 0,
    session.startedAt || 0,
    openedAt,
  )
  return now - quietSince >= SLEEP_AFTER_MS ? 'sleeping' : 'idle'
}

/** A process exit worth keeping on screen: a real non-zero exit code. */
export function isErrorExit(exit: TerminalExit): boolean {
  return exit.code !== null && exit.code !== 0
}

export type Ghost = { session: TerminalSession; exit: TerminalExit; at: number }

export function buildSeats(
  sessions: TerminalSession[],
  signals: ReadonlyMap<string, SeatSignals>,
  ghosts: ReadonlyMap<string, Ghost>,
  now: number,
  openedAt: number,
): Seat[] {
  const seats: Seat[] = sessions.map((session) => ({
    key: session.id,
    session,
    mood: moodOf(session, signals.get(session.id) ?? EMPTY_SIGNALS, now, openedAt),
    exit: null,
  }))
  const liveTerminals = new Set(sessions.map((session) => session.terminalId))
  for (const [key, ghost] of ghosts) {
    // a restarted terminal takes its desk back
    if (liveTerminals.has(ghost.session.terminalId)) continue
    if (now - ghost.at > GHOST_TTL_MS) continue
    seats.push({ key, session: ghost.session, mood: 'error', exit: ghost.exit })
  }
  return seats.sort((a, b) => a.session.order - b.session.order)
}

export type OfficeCounters = {
  projects: number
  terminals: number
  agents: number
  shells: number
  working: number
  waiting: number
  idle: number
  errors: number
}

export function countersOf(seats: Seat[], snapshot: WorkspaceSnapshot | null): OfficeCounters {
  const live = seats.filter((seat) => seat.exit === null)
  const count = (moods: Mood[]) => seats.filter((seat) => moods.includes(seat.mood)).length
  return {
    projects: snapshot?.projects.length ?? 0,
    terminals: snapshot?.terminals.length ?? 0,
    agents: live.filter((seat) => !seat.session.shell).length,
    shells: live.filter((seat) => seat.session.shell).length,
    working: count(['typing']),
    waiting: count(['question']),
    idle: count(['idle', 'sleeping']),
    errors: count(['error']),
  }
}

/** Desks asking for attention, the one that has asked the longest first. */
export function alertsOf(seats: Seat[]): Seat[] {
  return seats.filter((seat) => seat.mood === 'question' || seat.mood === 'error')
}

export function elapsedParts(ms: number): { hours: number; minutes: number; seconds: number } {
  const total = Math.max(0, Math.floor(ms / 1000))
  return {
    hours: Math.floor(total / 3600),
    minutes: Math.floor((total % 3600) / 60),
    seconds: total % 60,
  }
}
