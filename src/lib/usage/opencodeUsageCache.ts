import { getOpenCodeUsage } from '../tauri'
import { makeTtlCache } from '../ttlCache'

export const getCachedOpenCodeUsage = makeTtlCache(getOpenCodeUsage, 60_000)
