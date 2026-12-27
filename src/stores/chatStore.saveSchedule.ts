const SOON = { debounceMs: 500, maxWaitMs: 5_000 } as const
const MID_TURN = { debounceMs: 4_000, maxWaitMs: 20_000 } as const

export type SaveUrgency = 'soon' | 'midTurn'

export type SaveSchedule = {
  schedule: (urgency: SaveUrgency) => void
  flush: () => Promise<void>
}

export function createSaveSchedule(save: () => Promise<void>): SaveSchedule {
  let timer: ReturnType<typeof setTimeout> | null = null
  let since = 0
  let pending: SaveUrgency = 'midTurn'

  const run = (): Promise<void> => {
    if (timer) clearTimeout(timer)
    timer = null
    pending = 'midTurn'
    return save()
  }

  return {
    schedule: (urgency) => {
      const now = Date.now()
      if (timer) clearTimeout(timer)
      else since = now
      if (urgency === 'soon') pending = 'soon'
      const { debounceMs, maxWaitMs } = pending === 'soon' ? SOON : MID_TURN
      const dueAt = Math.min(now + debounceMs, since + maxWaitMs)
      timer = setTimeout(() => void run(), Math.max(0, dueAt - now))
    },
    flush: () => (timer ? run() : Promise.resolve()),
  }
}
