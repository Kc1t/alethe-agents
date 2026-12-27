import { create } from 'zustand'

import { applyJobsUpdate } from '../lib/orchestrator/orchestratorFeed'
import {
  listenOrchestratorJobs,
  orchestratorJobs,
  type OrchestratorJobsUpdate,
  type OrchestratorSnapshot,
} from '../lib/tauri'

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
  let loading = false
  let missed: OrchestratorJobsUpdate[] = []
  let unlisten: (() => void) | undefined
  const receive = (snapshot: OrchestratorSnapshot) =>
    useOrchestratorFeedStore.setState({ snapshot, receivedAt: Date.now() })

  const loadBoard = async () => {
    if (loading || cancelled) return
    loading = true
    try {
      const board = await orchestratorJobs()
      if (cancelled) return
      receive(
        missed.reduce((snapshot, update) => applyJobsUpdate(snapshot, update) ?? snapshot, board),
      )
    } catch {
      // The next push asks again
    } finally {
      loading = false
      missed = []
    }
  }

  const onUpdate = (update: OrchestratorJobsUpdate) => {
    if (cancelled) return
    if (loading) missed.push(update)
    const merged = applyJobsUpdate(useOrchestratorFeedStore.getState().snapshot, update)
    if (merged) receive(merged)
    else void loadBoard()
  }

  // Loaded only once listening, so no change can fall between the board and the first push
  void listenOrchestratorJobs(onUpdate)
    .then((off) => {
      if (cancelled) off()
      else unlisten = off
    })
    .catch(() => {})
    .then(loadBoard)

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
