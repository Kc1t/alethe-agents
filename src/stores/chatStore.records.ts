/** A copy of `record` without `key`, or the same object when it has no such key. */
export function withoutKey<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record
  const { [key]: _removed, ...rest } = record
  return rest
}

type WithId = { id: string; sessionId?: string | null }

/** `list` with the item that shares `next`'s id replaced, or `list` itself when nothing changed. */
export function withConversation<T extends WithId>(list: T[], next: T): T[] {
  const at = list.findIndex((item) => item.id === next.id)
  if (at < 0 || list[at] === next) return list
  const copy = [...list]
  copy[at] = next
  return copy
}

const indexes = new WeakMap<readonly WithId[], Map<string, WithId>>()

/**
 * Looks a conversation up by id through an index built once per version of the list, so
 * selectors in every pane can call it on each store change without a linear scan each.
 */
export function conversationById<T extends WithId>(
  list: readonly T[],
  id: string | null,
): T | null {
  if (!id) return null
  let index = indexes.get(list)
  if (!index) {
    index = new Map(list.map((item) => [item.id, item]))
    indexes.set(list, index)
  }
  return (index.get(id) as T | undefined) ?? null
}

const sessionSets = new WeakMap<readonly WithId[], ReadonlySet<string>>()
let lastSessions: { key: string; ids: ReadonlySet<string> } = { key: '', ids: new Set() }

/** The session ids the list already holds, as the same set object until that set changes. */
export function knownSessionIds(list: readonly WithId[]): ReadonlySet<string> {
  const cached = sessionSets.get(list)
  if (cached) return cached
  const ids = list.flatMap((item) => (item.sessionId ? [item.sessionId] : []))
  const key = ids.join('\n')
  if (key !== lastSessions.key) lastSessions = { key, ids: new Set(ids) }
  sessionSets.set(list, lastSessions.ids)
  return lastSessions.ids
}
