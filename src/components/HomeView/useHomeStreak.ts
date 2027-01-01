import { useState } from 'react'

import { usePolling } from '../../hooks/usePolling'
import { getCachedActivity } from '../../lib/usage/activityCache'
import { computeStreak } from './activityStreak'

const ACTIVITY_DAYS = 91
const REFRESH_MS = 5 * 60 * 1000
export function useHomeStreak(): number | null {
  const [streak, setStreak] = useState<number | null>(null)
  usePolling((isCancelled) => {
    void getCachedActivity(ACTIVITY_DAYS).then(
      (days) => {
        if (!isCancelled()) setStreak(computeStreak(days))
      },
      () => {
        if (!isCancelled()) setStreak(null)
      },
    )
  }, REFRESH_MS)
  return streak
}
