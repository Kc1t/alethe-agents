import type { McpServerRecord } from '../../../lib/types'

/** Must identify the exact value: two servers of one agent can share an env key name. */
export function revealKey(record: McpServerRecord, key: string, header: boolean): string {
  return `${record.agent}:${record.sourceKind}:${record.server.name}:${header ? 'h' : 'e'}:${key}`
}
