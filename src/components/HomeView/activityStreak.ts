import type { ActivityDay } from '../../lib/tauri'

export function computeStreak(days: ActivityDay[]): number {
  let i = days.length - 1
  while (i >= 0 && days[i].count === 0) i--
  let streak = 0
  while (i >= 0 && days[i].count > 0) {
    streak++
    i--
  }
  return streak
}
