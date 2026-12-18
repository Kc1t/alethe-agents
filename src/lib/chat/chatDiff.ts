import type { ChatDiffHunk, ChatFileDiff } from '../types'

const MAX_DIFF_CELLS = 250_000
const MAX_DIFF_LINES = 400
const CONTEXT_LINES = 3

type Json = Record<string, unknown>

function asRecord(value: unknown): Json | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : null
}

function splitLines(text: string): string[] {
  if (!text) return []
  const lines = text.split(/\r?\n/)
  return lines[lines.length - 1] === '' ? lines.slice(0, -1) : lines
}

function editScript(before: string[], after: string[]): string[] {
  if (before.length * after.length > MAX_DIFF_CELLS) {
    return [...before.map((line) => `-${line}`), ...after.map((line) => `+${line}`)]
  }
  const rows = before.length + 1
  const cols = after.length + 1
  const table = new Uint32Array(rows * cols)
  for (let i = before.length - 1; i >= 0; i--) {
    for (let j = after.length - 1; j >= 0; j--) {
      table[i * cols + j] =
        before[i] === after[j]
          ? table[(i + 1) * cols + j + 1] + 1
          : Math.max(table[(i + 1) * cols + j], table[i * cols + j + 1])
    }
  }
  const script: string[] = []
  let i = 0
  let j = 0
  while (i < before.length && j < after.length) {
    if (before[i] === after[j]) {
      script.push(` ${before[i]}`)
      i++
      j++
    } else if (table[(i + 1) * cols + j] >= table[i * cols + j + 1]) {
      script.push(`-${before[i++]}`)
    } else {
      script.push(`+${after[j++]}`)
    }
  }
  while (i < before.length) script.push(`-${before[i++]}`)
  while (j < after.length) script.push(`+${after[j++]}`)
  return script
}

export function lineDiff(before: string, after: string, startLine = 1): ChatDiffHunk[] {
  const script = editScript(splitLines(before), splitLines(after))
  const changed = script.map((line) => !line.startsWith(' '))
  const hunks: ChatDiffHunk[] = []
  let oldLine = startLine
  let newLine = startLine
  let index = 0
  while (index < script.length) {
    if (!changed[index]) {
      oldLine++
      newLine++
      index++
      continue
    }
    const from = Math.max(0, index - CONTEXT_LINES)
    let to = index
    let lastChange = index
    while (to < script.length && to - lastChange <= CONTEXT_LINES * 2) {
      if (changed[to]) lastChange = to
      to++
    }
    const end = Math.min(script.length, lastChange + CONTEXT_LINES + 1)
    const lead = index - from
    hunks.push({
      oldStart: oldLine - lead,
      newStart: newLine - lead,
      lines: script.slice(from, end),
    })
    for (let k = index; k < end; k++) {
      if (script[k][0] !== '+') oldLine++
      if (script[k][0] !== '-') newLine++
    }
    index = end
  }
  return hunks
}

export function parseUnifiedDiff(diff: string): ChatDiffHunk[] {
  const hunks: ChatDiffHunk[] = []
  let current: ChatDiffHunk | null = null
  for (const line of diff.split(/\r?\n/)) {
    const header = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (header) {
      current = { oldStart: Number(header[1]), newStart: Number(header[2]), lines: [] }
      hunks.push(current)
      continue
    }
    if (!current || line.startsWith('---') || line.startsWith('+++')) continue
    if (line.startsWith('\\')) continue
    if (/^[ +-]/.test(line)) current.lines.push(line)
  }
  return hunks
}

export function codexChangeDiff(change: Json): ChatFileDiff | null {
  const path = typeof change.path === 'string' ? change.path : null
  if (!path) return null
  const diff = typeof change.diff === 'string' ? change.diff : ''
  const kind = asRecord(change.kind)?.type ?? change.kind
  if (/^@@ /m.test(diff)) return capDiff({ path, hunks: parseUnifiedDiff(diff) })
  if (kind === 'add') return capDiff({ path, hunks: lineDiff('', diff) })
  if (kind === 'delete') return capDiff({ path, hunks: lineDiff(diff, '') })
  return { path, hunks: [] }
}

function structuredHunks(patch: unknown): ChatDiffHunk[] {
  if (!Array.isArray(patch)) return []
  return patch.flatMap((raw) => {
    const hunk = asRecord(raw)
    if (!hunk || !Array.isArray(hunk.lines)) return []
    return [
      {
        oldStart: typeof hunk.oldStart === 'number' ? hunk.oldStart : 1,
        newStart: typeof hunk.newStart === 'number' ? hunk.newStart : 1,
        lines: hunk.lines.filter(
          (line): line is string => typeof line === 'string' && !line.startsWith('\\'),
        ),
      },
    ]
  })
}

export function claudeResultDiffs(name: string, result: unknown): ChatFileDiff[] | undefined {
  const record = asRecord(result)
  if (!record) return undefined
  const path = typeof record.filePath === 'string' ? record.filePath : null
  if (!path) return undefined
  const hunks = structuredHunks(record.structuredPatch)
  if (hunks.length > 0) return [capDiff({ path, hunks })]
  if (name === 'Write' && record.type === 'create' && typeof record.content === 'string') {
    return [capDiff({ path, hunks: lineDiff('', record.content) })]
  }
  return undefined
}

export function inputDiffs(name: string, input: Json): ChatFileDiff[] | undefined {
  const path = typeof input.file_path === 'string' ? input.file_path : null
  if (!path) return undefined
  const text = (value: unknown) => (typeof value === 'string' ? value : '')
  if (name === 'Edit') {
    return [capDiff({ path, hunks: lineDiff(text(input.old_string), text(input.new_string)) })]
  }
  if (name === 'MultiEdit' && Array.isArray(input.edits)) {
    const hunks = input.edits.flatMap((edit) => {
      const record = asRecord(edit) ?? {}
      return lineDiff(text(record.old_string), text(record.new_string))
    })
    return [capDiff({ path, hunks })]
  }
  if (name === 'Write') return [capDiff({ path, hunks: lineDiff('', text(input.content)) })]
  return undefined
}

export function capDiff(diff: ChatFileDiff): ChatFileDiff {
  let budget = MAX_DIFF_LINES
  const hunks: ChatDiffHunk[] = []
  for (const hunk of diff.hunks) {
    if (budget <= 0) break
    hunks.push(hunk.lines.length > budget ? { ...hunk, lines: hunk.lines.slice(0, budget) } : hunk)
    budget -= hunk.lines.length
  }
  return { path: diff.path, hunks }
}

export function diffStats(diffs: ChatFileDiff[]): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const diff of diffs) {
    for (const hunk of diff.hunks) {
      for (const line of hunk.lines) {
        if (line.startsWith('+')) added++
        else if (line.startsWith('-')) removed++
      }
    }
  }
  return { added, removed }
}
