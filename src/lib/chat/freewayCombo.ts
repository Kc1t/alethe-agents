import type { FreewayStatus } from '../tauri'

/** OpenCode lists each combo of Freeway as a model of this provider. */
const COMBO_PROVIDER = 'freeway/'

export type FreewayCombo = FreewayStatus['combos'][number]

export function comboModel(id: string): string {
  return COMBO_PROVIDER + id
}

export function isCombo(model: string): boolean {
  return model.startsWith(COMBO_PROVIDER)
}

/** Until when Freeway leaves a model that failed alone, or 0. */
export function pausedUntil({ state }: FreewayStatus, ref: string): number {
  return state?.spent?.[ref]?.until ?? 0
}

export function isPaused(freeway: FreewayStatus, ref: string): boolean {
  return pausedUntil(freeway, ref) > Date.now()
}

/** What the panel of Freeway is on: one model, or the active combo. */
function panelChoice(freeway: FreewayStatus | null): string {
  if (!freeway) return ''
  const { model, active, state } = freeway
  // A combo goes past what is paused by itself
  if (model) return isPaused(freeway, model) ? (state?.effective ?? model) : model
  return active ? comboModel(active) : ''
}

/** What a chat goes on: its own pick, or that of the panel when it has none or its combo is gone. */
export function sessionModel(picked: string, freeway: FreewayStatus | null): string {
  const isGone =
    freeway && isCombo(picked) && !freeway.combos.some(({ id }) => comboModel(id) === picked)
  return picked && !isGone ? picked : panelChoice(freeway)
}

/** The combo a chat goes through, or undefined when it is on a single model. */
export function comboOf(picked: string, freeway: FreewayStatus | null): FreewayCombo | undefined {
  const model = sessionModel(picked, freeway)
  return freeway?.combos.find(({ id }) => comboModel(id) === model)
}

/** The names of the models a combo still has to go through, in order. */
export function modelsLeft(combo: FreewayCombo, freeway: FreewayStatus, tried: string[]): string[] {
  const names = new Map(freeway.state?.models.map(({ ref, name }) => [ref, name]))
  return combo.order
    .filter((ref) => !isPaused(freeway, ref))
    .flatMap((ref) => names.get(ref) ?? [])
    .filter((name) => !tried.includes(name))
}

/** The names of the models a combo went past to get to `current`, as they cannot call tools. */
export function withoutTools(
  { order }: FreewayCombo,
  freeway: FreewayStatus,
  current: string,
): string[] {
  const { models = [], noTools = [], spent } = freeway.state ?? {}
  const failed = models.filter(
    ({ ref }) => spent?.[ref]?.reason === 'noTools' && isPaused(freeway, ref),
  )
  const skipped = new Map([...noTools, ...failed].map(({ ref, name }) => [ref, name]))
  const at = order.findIndex((ref) => models.some((m) => m.ref === ref && m.name === current))
  return order.slice(0, at < 0 ? undefined : at).flatMap((ref) => skipped.get(ref) ?? [])
}

/** How long, in ms, a model may take to start before Freeway goes on with the next one. */
export function silenceLimit(
  { state }: FreewayStatus,
  name: string,
  combo?: FreewayCombo,
): number | undefined {
  if (combo?.wait) return combo.wait * 1000
  const [provider] = state?.models.find((model) => model.name === name)?.ref.split('/') ?? []
  return provider ? state?.silence?.[provider] : undefined
}
