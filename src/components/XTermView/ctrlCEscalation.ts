/** Presses of Ctrl+C that count as one streak must all land within this long of the first. */
export const CTRL_C_STREAK_WINDOW_MS = 2000
/** The press in a streak after which the terminal shows how to force-stop it. */
export const CTRL_C_HINT_PRESS = 2
/** The press in a streak that force-kills the PTY instead of reaching the program. */
export const CTRL_C_FORCE_KILL_PRESS = 3

export type CtrlCStreak = { firstAt: number; count: number }

/**
 * forward: send Ctrl+C to the program. hint: send it and show the force-stop hint.
 * kill: do not send it; force-kill the PTY.
 */
export type CtrlCAction = 'forward' | 'hint' | 'kill'

export const NO_CTRL_C_STREAK: CtrlCStreak = { firstAt: 0, count: 0 }

/**
 * Counts a Ctrl+C press. Programs read a double Ctrl+C as "really quit" (shells, Claude Code),
 * so two presses only interrupt; a third within the window of the first force-kills the PTY.
 */
export function nextCtrlCStreak(
  streak: CtrlCStreak,
  now: number,
): { streak: CtrlCStreak; action: CtrlCAction } {
  const continues = streak.count > 0 && now - streak.firstAt <= CTRL_C_STREAK_WINDOW_MS
  const next = continues
    ? { firstAt: streak.firstAt, count: streak.count + 1 }
    : { firstAt: now, count: 1 }
  if (next.count >= CTRL_C_FORCE_KILL_PRESS) return { streak: NO_CTRL_C_STREAK, action: 'kill' }
  return { streak: next, action: next.count === CTRL_C_HINT_PRESS ? 'hint' : 'forward' }
}
