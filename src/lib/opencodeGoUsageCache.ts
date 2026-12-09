import { getOpenCodeGoUsage } from './tauri'
import { makeTtlCache } from './ttlCache'

export const getCachedOpenCodeGoUsage = makeTtlCache(getOpenCodeGoUsage, 60_000)
