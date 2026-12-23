const MENTION_AT_CARET = /(^|\s)@([^\s@]*)$/

export type MentionQuery = { start: number; query: string }

export function mentionAt(text: string, caret: number): MentionQuery | null {
  const match = MENTION_AT_CARET.exec(text.slice(0, caret))
  if (!match) return null
  return { start: caret - match[2].length - 1, query: match[2] }
}

function subsequence(haystack: string, needle: string): boolean {
  let index = 0
  for (const char of haystack) {
    if (char === needle[index]) index += 1
    if (index === needle.length) return true
  }
  return needle.length === 0
}

export function rankFiles(files: string[], query: string, limit = 30): string[] {
  const needle = query.toLowerCase().replace(/\\/g, '/')
  if (!needle) return files.slice(0, limit)
  const scored: { file: string; score: number }[] = []
  for (const file of files) {
    const path = file.toLowerCase()
    const name = path.slice(path.lastIndexOf('/') + 1)
    let score: number
    if (name.startsWith(needle)) score = 0
    else if (name.includes(needle)) score = 1
    else if (path.includes(needle)) score = 2
    else if (subsequence(path, needle)) score = 3
    else continue
    scored.push({ file, score })
  }
  return scored
    .sort((a, b) => a.score - b.score || a.file.length - b.file.length)
    .slice(0, limit)
    .map((entry) => entry.file)
}

export function insertMention(text: string, mention: MentionQuery, file: string, caret: number) {
  const inserted = `@${file} `
  return {
    text: text.slice(0, mention.start) + inserted + text.slice(caret),
    caret: mention.start + inserted.length,
  }
}
