import { EFFORTS } from './catalog'
import { isMap, recordedModels } from './state.helpers'
import type { PlaybooksState } from './state.types'

export function modelEfforts(
  s: PlaybooksState,
  id: string,
  model: string | null | undefined,
): string[] | null {
  if (!model) return null
  const found = recordedModels(s, id).find((entry) => isMap(entry) && entry.id === model)
  if (!isMap(found) || !Array.isArray(found.efforts)) return null
  return found.efforts.filter((item): item is string => typeof item === 'string')
}

export function effortOptionsFor(
  s: PlaybooksState,
  id: string,
  model: string | null | undefined,
  current?: string | null,
): string[] {
  const base = modelEfforts(s, id, model) ?? EFFORTS
  return current && !base.includes(current) ? [...base, current] : base
}
