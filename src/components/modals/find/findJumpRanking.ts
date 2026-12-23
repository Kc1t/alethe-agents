/**
 * Matching and ranking for quick open (Ctrl+P). A query is split on spaces and every word must
 * appear in an entry's name, its context (project) or its extra text (cwd, keywords), ignoring case
 * and accents. Entries whose name is the whole query, then whose name starts with it, rank above
 * the rest; ties go terminals, projects, chats, commands, and within a kind the most recently used
 * first.
 */

export const JUMP_KIND_ORDER = ['terminal', 'project', 'chat', 'command'] as const
export type JumpKind = (typeof JUMP_KIND_ORDER)[number]

/** The most entries the list shows at once. */
export const MAX_JUMP_RESULTS = 100

export type JumpCandidate = {
  kind: JumpKind
  key: string
  name: string
  /** Shown beside the name and matched like it: the project of a terminal or a chat. */
  context?: string
  /** Matched but not ranked on: a terminal's cwd, a command's keywords. */
  extra?: string
  /** Last use in ms; higher ranks first within a kind. */
  recency?: number
}

/** How well an entry matches: lower is better, null is no match. */
export type JumpMatch = 0 | 1 | 2 | 3

/** Lower-cases and strips accents, so "Ação" matches "acao". */
export function normalizeForJump(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
}

export function queryWords(query: string): string[] {
  return normalizeForJump(query).split(/\s+/).filter(Boolean)
}

/**
 * 0 when the name is the query, 1 when the name starts with it, 2 when every word is in the name,
 * 3 when every word is in the name, context or extra text, and null otherwise. An empty query
 * matches everything at 3.
 */
export function matchJump(candidate: JumpCandidate, words: string[]): JumpMatch | null {
  if (words.length === 0) return 3
  const name = normalizeForJump(candidate.name)
  const phrase = words.join(' ')
  if (name === phrase) return 0
  if (name.startsWith(phrase)) return 1
  if (words.every((word) => name.includes(word))) return 2
  const rest = normalizeForJump(`${candidate.context ?? ''} ${candidate.extra ?? ''}`)
  return words.every((word) => name.includes(word) || rest.includes(word)) ? 3 : null
}

/** The candidates that match `query`, best first, at most `limit` of them. */
export function rankJumpCandidates<T extends JumpCandidate>(
  candidates: readonly T[],
  query: string,
  limit: number = MAX_JUMP_RESULTS,
): T[] {
  const words = queryWords(query)
  const scored: { candidate: T; match: JumpMatch; index: number }[] = []
  candidates.forEach((candidate, index) => {
    const match = matchJump(candidate, words)
    if (match !== null) scored.push({ candidate, match, index })
  })
  // Exact and prefix hits lead whatever their kind; the word matches keep the kind order.
  const band = (match: JumpMatch): number => (match <= 1 ? match : 2)
  scored.sort(
    (a, b) =>
      band(a.match) - band(b.match) ||
      JUMP_KIND_ORDER.indexOf(a.candidate.kind) - JUMP_KIND_ORDER.indexOf(b.candidate.kind) ||
      a.match - b.match ||
      (b.candidate.recency ?? 0) - (a.candidate.recency ?? 0) ||
      a.index - b.index,
  )
  return scored.slice(0, limit).map((entry) => entry.candidate)
}
