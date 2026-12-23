import type { DiscoveredModel } from '../tauri/agents'

/** A model of the Antigravity CLI and the thinking levels it takes. */
export type AntigravityModel = { id: string; name: string; efforts: string[] }

type ConfigOption = {
  id?: string
  currentValue?: string
  options?: { value?: string; name?: string }[]
}

const LEVELS = ['low', 'medium', 'high', 'xhigh']
const LEVEL_SUFFIX = new RegExp(`-(${LEVELS.join('|')})$`)

function readableName(id: string): string {
  return id
    .split('-')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

/** `agy models` lists every model once per thinking level; the chat picks the two apart. */
export function groupAntigravityModels(listed: DiscoveredModel[]): AntigravityModel[] {
  const efforts = new Map<string, Set<string>>()
  for (const { id } of listed) {
    const level = LEVEL_SUFFIX.exec(id)?.[1]
    const model = level ? id.slice(0, -level.length - 1) : id
    const known = efforts.get(model) ?? new Set<string>()
    if (level) known.add(level)
    efforts.set(model, known)
  }
  return Array.from(efforts, ([id, known]) => ({
    id,
    name: readableName(id),
    efforts: LEVELS.filter((level) => known.has(level)),
  }))
}

function optionOf(raw: unknown, id: string): ConfigOption | undefined {
  return (Array.isArray(raw) ? (raw as ConfigOption[]) : []).find((option) => option?.id === id)
}

/** The models an open session reports, which carry the names Antigravity itself shows. */
export function sessionAntigravityModels(
  configOptions: unknown,
  known: AntigravityModel[] | null,
): { models: AntigravityModel[]; current: string | undefined } {
  const model = optionOf(configOptions, 'model')
  const levels = (optionOf(configOptions, 'thought_level')?.options ?? []).flatMap((level) =>
    level.value ? [level.value] : [],
  )
  const models = (model?.options ?? []).flatMap((option) =>
    option.value
      ? [
          {
            id: option.value,
            name: option.name || readableName(option.value),
            efforts: known?.find((item) => item.id === option.value)?.efforts ?? levels,
          },
        ]
      : [],
  )
  return { models, current: models.find((item) => item.id === model?.currentValue)?.name }
}
