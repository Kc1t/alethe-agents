import { describe, expect, it } from 'vitest'

import {
  CTRL_C_STREAK_WINDOW_MS,
  type CtrlCAction,
  nextCtrlCStreak,
  NO_CTRL_C_STREAK,
} from './ctrlCEscalation'

function press(times: number[]): CtrlCAction[] {
  let streak = NO_CTRL_C_STREAK
  return times.map((now) => {
    const result = nextCtrlCStreak(streak, now)
    streak = result.streak
    return result.action
  })
}

describe('Ctrl+C escalation', () => {
  it('only interrupts on a double Ctrl+C, with a hint on the second', () => {
    expect(press([1_000, 1_200])).toEqual(['forward', 'hint'])
  })

  it('force-kills on the third press within the window of the first', () => {
    expect(press([1_000, 1_200, 1_000 + CTRL_C_STREAK_WINDOW_MS])).toEqual([
      'forward',
      'hint',
      'kill',
    ])
  })

  it('starts over when the third press comes too late', () => {
    expect(press([1_000, 1_200, 1_001 + CTRL_C_STREAK_WINDOW_MS])).toEqual([
      'forward',
      'hint',
      'forward',
    ])
  })

  it('starts a new streak after a kill', () => {
    expect(press([0, 100, 200, 300])).toEqual(['forward', 'hint', 'kill', 'forward'])
  })
})
