export type PlaybookPick = {
  key: string
  name: string
  when: string
  // The strategies its worker waves run with, in phase order
  runners: string[]
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '')

function runnersOf(playbook: Record<string, unknown>): string[] {
  const phases = Array.isArray(playbook.phases) ? playbook.phases : []
  const runners = phases
    .filter(isRecord)
    .filter((phase) => phase.who !== 'lead')
    .map((phase) => text(phase.runner))
    .filter(Boolean)
  return [...new Set(runners)]
}

export function playbookPicks(document: unknown): PlaybookPick[] {
  if (!isRecord(document)) return []
  const playbooks = isRecord(document.playbooks) ? document.playbooks : {}
  const order = Array.isArray(document.pickOrder) ? document.pickOrder : []
  return order.filter(isRecord).flatMap((pick) => {
    const key = text(pick.playbook)
    const playbook = playbooks[key]
    if (!key || !isRecord(playbook)) return []
    return [
      {
        key,
        name: text(playbook.name) || key,
        when: text(pick.when),
        runners: runnersOf(playbook),
      },
    ]
  })
}
