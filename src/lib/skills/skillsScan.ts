import { type SkillAgentSnapshot, skillsScan } from '../tauri'

const CACHE_TTL_MS = 10_000

let cached: { value: SkillAgentSnapshot[]; loadedAt: number } | null = null
let inFlight: Promise<SkillAgentSnapshot[]> | null = null
let scanSequence = 0
const listeners = new Set<(value: SkillAgentSnapshot[]) => void>()

/** Shares short-lived skill scans between the panel and modal to avoid repeated filesystem walks. */
export function scanSkills(force = false): Promise<SkillAgentSnapshot[]> {
  if (!force && cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
    return Promise.resolve(cached.value)
  }
  if (inFlight && !force) return inFlight

  const sequence = ++scanSequence
  const request = skillsScan()
    .then((value) => {
      if (sequence !== scanSequence) return value
      cached = { value, loadedAt: Date.now() }
      for (const listener of listeners) listener(value)
      return value
    })
    .finally(() => {
      if (inFlight === request) inFlight = null
    })
  inFlight = request
  return request
}

export function subscribeSkillScans(listener: (value: SkillAgentSnapshot[]) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
