import { type Cond, type PlaybooksState } from './state.types'

export const isMap = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value)

export const condList = (cond: Cond | undefined | null): string[] =>
  cond === undefined || cond === null ? [] : Array.isArray(cond) ? cond : [cond]

const DEFAULT_PROVIDERS = ['claude', 'codex']

export const listedProviders = (data: Record<string, unknown>): unknown[] =>
  Array.isArray(data.providers) ? data.providers : DEFAULT_PROVIDERS

export function inventory(s: PlaybooksState): string[] {
  return listedProviders(s.data).filter(
    (id): id is string => typeof id === 'string' && Boolean(s.catalog[id]),
  )
}

export const providerLabel = (s: PlaybooksState, id: string) => s.catalog[id]?.label ?? id

const modelIdOf = (model: unknown) =>
  isMap(model) ? (model.id as string | undefined) : (model as string | undefined)

export function recordedModels(s: PlaybooksState, id: string): unknown[] {
  const models = isMap(s.data.models) ? s.data.models[id] : undefined
  return Array.isArray(models) ? models : []
}

export function modelsOf(s: PlaybooksState, id: string): string[] {
  const listed = recordedModels(s, id)
    .map(modelIdOf)
    .filter((model): model is string => typeof model === 'string')
  return [...new Set([...(s.catalog[id]?.models ?? []), ...listed])]
}

export function modelCost(s: PlaybooksState, id: string, model: string): number | null {
  const found = recordedModels(s, id).find((entry) => isMap(entry) && entry.id === model)
  return isMap(found) && typeof found.cost === 'number' ? found.cost : null
}

export const modelOwner = (s: PlaybooksState, model: string) =>
  Object.keys(s.catalog).find((id) => modelsOf(s, id).includes(model)) ?? null
