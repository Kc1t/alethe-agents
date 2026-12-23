import { create } from 'zustand'

import { listenOrchestratorJobs, orchestratorJobs, type OrchestratorSnapshot } from '../lib/tauri'

type OrchestratorFeed = {
  snapshot: OrchestratorSnapshot | null
  receivedAt: number
}

const EMPTY_FEED: OrchestratorFeed = { snapshot: null, receivedAt: 0 }

export const useOrchestratorFeedStore = create<OrchestratorFeed>(() => EMPTY_FEED)

let holders = 0
let stopFeed: (() => void) | null = null

function startFeed(): () => void {
  let cancelled = false
  let pushed = false
  let unlisten: (() => void) | undefined
  const receive = (snapshot: OrchestratorSnapshot) =>
    useOrchestratorFeedStore.setState({ snapshot, receivedAt: Date.now() })

  void listenOrchestratorJobs((snapshot) => {
    if (cancelled) return
    pushed = true
    receive(snapshot)
  })
    .then((off) => {
      if (cancelled) off()
      else unlisten = off
    })
    .catch(() => {})

  void orchestratorJobs()
    .then((snapshot) => {
      // A push that landed first is newer than this answer.
      if (!cancelled && !pushed) receive(snapshot)
    })
    .catch(() => {})

  return () => {
    cancelled = true
    unlisten?.()
  }
}

export function retainOrchestratorFeed(): () => void {
  holders += 1
  if (holders === 1) stopFeed = startFeed()
  let released = false
  return () => {
    if (released) return
    released = true
    holders -= 1
    if (holders > 0) return
    stopFeed?.()
    stopFeed = null
    useOrchestratorFeedStore.setState(EMPTY_FEED)
  }
}
