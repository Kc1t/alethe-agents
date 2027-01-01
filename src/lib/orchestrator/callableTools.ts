import type { WorkerAgent } from '../types'

/** One model a planner can ask for. `key` is what turns it off in the settings. */
export type CallableModel = {
  key: string
  name: string
  /** What a combo goes through, in order; absent on a single model. */
  chain?: CallableModel[]
}

/** The models of one provider, under a switch of their own. */
export type CallableGroup = { key: string; id: string; name: string; models: CallableModel[] }

/** One CLI of the map, with what it can run. */
export type CallableAgent = {
  agent: WorkerAgent
  /** Undefined until Alethe has looked for the CLI. */
  installed?: boolean
  loading: boolean
  models: CallableModel[]
  groups: CallableGroup[]
}

/** A line of the map. `isLocked`: what it hangs from is off, whatever its own switch says. */
export type CallableRow = { key: string; parent: string; isOff: boolean; isLocked: boolean } & (
  | { kind: 'model'; model: CallableModel }
  | { kind: 'group'; group: CallableGroup; isOpen: boolean }
  | { kind: 'more'; isOpen: boolean; hidden: number; hiddenOff: number }
  | { kind: 'install' }
)

/** How many models of a CLI the map starts with; the rest is one click away. */
const FEW = 3

export function withSwitch(turnedOff: readonly string[], key: string, on: boolean): string[] {
  const others = turnedOff.filter((entry) => entry !== key)
  return on ? others : [...others, key]
}

/** How many models of a CLI planners can call, out of all it has. */
export function countOn({ agent, models, groups }: CallableAgent, turnedOff: readonly string[]) {
  const off = new Set(turnedOff)
  const isOn = [
    ...models.map(({ key }) => !off.has(key)),
    ...groups.flatMap((group) =>
      group.models.map(({ key }) => !off.has(group.key) && !off.has(key)),
    ),
  ]
  return { on: off.has(agent) ? 0 : isOn.filter(Boolean).length, total: isOn.length }
}

/** Whether a combo that is on goes through a model that is off, which its switch cannot stop. */
export function hasComboPastSwitch({ agent, models }: CallableAgent, turnedOff: readonly string[]) {
  const off = new Set(turnedOff)
  const isOff = ({ key }: CallableModel) =>
    off.has(key) || off.has(key.slice(0, key.indexOf('/') + 1))
  return !off.has(agent) && models.some((combo) => !isOff(combo) && combo.chain?.some(isOff))
}

/**
 * The lines under a CLI. The combos are always there; the providers of OpenCode wait behind the
 * last line, as they can have hundreds of models. `open` has the CLIs and providers shown in full.
 */
export function rowsOf(
  { agent, installed, models, groups }: CallableAgent,
  turnedOff: readonly string[],
  open: ReadonlySet<string>,
): CallableRow[] {
  const off = new Set(turnedOff)
  const last = { key: `${agent}:`, parent: agent, isOff: false, isLocked: off.has(agent) }
  if (installed === false) return [{ kind: 'install', ...last }]

  const base = (key: string, parent: string) => {
    return { key, parent, isOff: off.has(key), isLocked: off.has(agent) || off.has(parent) }
  }
  const toRows = (list: CallableModel[], parent: string) =>
    list.map((model): CallableRow => ({ kind: 'model', ...base(model.key, parent), model }))

  // A last line that hides a single model would take as much room as the model.
  const fewModels = groups.length === 0 && models.length > FEW + 1 ? FEW : models.length
  const fewGroups = groups.length <= 1 || models.length === 0 ? FEW : 0
  const isFull = open.has(agent)
  const rows = toRows(isFull ? models : models.slice(0, fewModels), agent)
  for (const group of isFull ? groups : groups.slice(0, fewGroups)) {
    const isOpen = open.has(group.key)
    rows.push({ kind: 'group', ...base(group.key, agent), group, isOpen })
    if (isOpen) rows.push(...toRows(group.models, group.key))
  }

  const rest = [
    ...models.slice(fewModels).map(({ key }) => off.has(key)),
    ...groups
      .slice(fewGroups)
      .flatMap((group) => group.models.map(({ key }) => off.has(group.key) || off.has(key))),
  ]
  if (rest.length > 0) {
    const hiddenOff = rest.filter(Boolean).length
    rows.push({ kind: 'more', ...last, isOpen: isFull, hidden: rest.length, hiddenOff })
  }
  return rows
}
