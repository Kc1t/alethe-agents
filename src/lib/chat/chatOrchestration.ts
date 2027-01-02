import type { ChatMessage, ChatToolBlock } from '../types'

/** Claude Code, Codex and OpenCode each put the name of the server before that of the tool. */
export const ALETHE_TOOL = /^(?:mcp__alethe__|alethe[._])alethe_(\w+)$/

export type DiagramStyle = 'clean' | 'sketch' | 'explain'

export const DIAGRAM_STYLES: DiagramStyle[] = ['clean', 'sketch', 'explain']

const FOLDED_ACTIONS = new Set(['check', 'status'])

export function aletheAction(name: string): string | null {
  return ALETHE_TOOL.exec(name)?.[1] ?? null
}

export function firstLine(text: string, max: number): string {
  const line = text.trim().split('\n')[0] ?? ''
  return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

// Check/status calls after a delegate are counted on its card instead of listed as steps
export function foldOrchestration(tools: ChatToolBlock[]) {
  const checks = new Map<string, number>()
  const hidden = new Set<string>()
  let delegate: string | null = null
  for (const tool of tools) {
    const action = aletheAction(tool.name)
    if (action === 'delegate') {
      delegate = tool.id
      checks.set(tool.id, 0)
    } else if (delegate && action && FOLDED_ACTIONS.has(action) && !tool.isError) {
      hidden.add(tool.id)
      checks.set(delegate, (checks.get(delegate) ?? 0) + 1)
    }
  }
  return { checks, hidden }
}

export function latestDelegateId(messages: readonly ChatMessage[]): string | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i]
    if (message.role !== 'assistant') continue
    for (let j = message.blocks.length - 1; j >= 0; j--) {
      const block = message.blocks[j]
      if (block.kind === 'tool' && aletheAction(block.name) === 'delegate') return block.id
    }
  }
  return null
}
