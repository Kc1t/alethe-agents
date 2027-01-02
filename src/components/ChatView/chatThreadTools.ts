import {
  Bot,
  FilePen,
  FilePlus,
  FileText,
  Globe,
  ListChecks,
  type LucideIcon,
  MessageCircleQuestion,
  Network,
  Search,
  Sparkles,
  SquareTerminal,
  Wrench,
} from 'lucide-react'

import { diffStats, inputDiffs } from '../../lib/chat/chatDiff'
import { isImagePath } from '../../lib/chat/chatMedia'
import { ALETHE_TOOL } from '../../lib/chat/chatOrchestration'
import { useT } from '../../lib/i18n'
import type { ChatToolBlock } from '../../lib/types'
import { relativePath } from './chatPaths'

type T = ReturnType<typeof useT>

const TOOL_ICONS: Record<string, LucideIcon> = {
  Read: FileText,
  Edit: FilePen,
  MultiEdit: FilePen,
  Write: FilePlus,
  NotebookEdit: FilePen,
  Grep: Search,
  Glob: Search,
  Bash: SquareTerminal,
  WebFetch: Globe,
  WebSearch: Globe,
  TodoWrite: ListChecks,
  TaskCreate: ListChecks,
  TaskUpdate: ListChecks,
  TaskList: ListChecks,
  Patch: FilePen,
  Task: Bot,
  Agent: Bot,
  AskUserQuestion: MessageCircleQuestion,
}

const MCP_TOOL = /^mcp__(.+?)__(.+)$/

export function mcpTool(name: string): { server: string; tool: string } | null {
  const match = MCP_TOOL.exec(name)
  return match ? { server: match[1].replace(/_/g, ' '), tool: match[2].replace(/_/g, ' ') } : null
}

export function toolLabel(name: string): string {
  const alethe = ALETHE_TOOL.exec(name)
  if (alethe) return `Alethe ${alethe[1].replace(/_/g, ' ')}`
  const mcp = mcpTool(name)
  return mcp ? `${mcp.server} · ${mcp.tool}` : name
}

export function toolIcon(name: string): LucideIcon {
  if (ALETHE_TOOL.test(name)) return Network
  if (name === 'Skill') return Sparkles
  return TOOL_ICONS[name] ?? Wrench
}

const FILE_TOOLS = new Set(['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit', 'Patch'])
export const AGENT_TOOLS = new Set(['Task', 'Agent'])

export function formatSeconds(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000))
  return seconds < 60 ? `${seconds}s` : `${Math.floor(seconds / 60)}m ${seconds % 60}s`
}

const STOPPED_CLOCK = 0

function isTicking(tool: ChatToolBlock): boolean {
  if (tool.endedAt === undefined || tool.task?.status === 'running') return true
  return (tool.children ?? []).some((child) => child.kind === 'tool' && isTicking(child))
}

export function toolClock(tool: ChatToolBlock, now: number): number {
  return isTicking(tool) ? now : STOPPED_CLOCK
}

function lineCount(text: unknown): number {
  return typeof text === 'string' && text.length > 0 ? text.split('\n').length : 0
}

export function toolArgument(tool: ChatToolBlock, cwd: string): string {
  const input = tool.input
  const path = input.file_path ?? input.notebook_path ?? input.path
  if (typeof input.command === 'string') return input.command
  if (typeof input.skill === 'string') return input.skill
  if (tool.name === 'AskUserQuestion' && Array.isArray(input.questions)) {
    return input.questions
      .flatMap((item: { question?: unknown } | null) =>
        typeof item?.question === 'string' ? [item.question] : [],
      )
      .join(' · ')
  }
  if (Array.isArray(input.tasks)) {
    const label = typeof input.label === 'string' ? input.label : String(input.tasks[0] ?? '')
    return `${input.tasks.length} × ${label}`
  }
  if (typeof input.name === 'string' && ALETHE_TOOL.test(tool.name)) return input.name
  if (typeof input.pattern === 'string') {
    return typeof path === 'string'
      ? `${input.pattern} · ${relativePath(path, cwd)}`
      : input.pattern
  }
  if (typeof path === 'string') return relativePath(path, cwd)
  if (typeof input.url === 'string') return input.url
  if (typeof input.query === 'string') return input.query
  if (typeof input.description === 'string') return input.description
  if (typeof input.subject === 'string') return input.subject
  if (tool.name === 'TaskUpdate' && input.taskId !== undefined) {
    return `#${String(input.taskId)}${typeof input.status === 'string' ? ` → ${input.status}` : ''}`
  }
  return ''
}

export function toolDiffs(tool: ChatToolBlock) {
  return tool.diffs ?? (tool.endedAt !== undefined ? inputDiffs(tool.name, tool.input) : undefined)
}

export function toolPath(tool: ChatToolBlock): string | null {
  const path = tool.input.file_path ?? tool.input.notebook_path
  return FILE_TOOLS.has(tool.name) && typeof path === 'string' && path ? path : null
}

export function toolImage(tool: ChatToolBlock): string | null {
  const path = toolPath(tool)
  if (!path || !isImagePath(path) || tool.isError || tool.endedAt === undefined) return null
  return tool.name === 'Read' || tool.name === 'Write' ? path : null
}

export function toolSummary(tool: ChatToolBlock, t: T): string | null {
  if (tool.endedAt === undefined) return null
  if (tool.isError) return t('chatMode.tool.failed')
  const input = tool.input
  const diffs = toolDiffs(tool)
  if (diffs && diffs.length > 0 && tool.name !== 'Read') {
    const { added, removed } = diffStats(diffs)
    return `+${added} −${removed}`
  }
  if (tool.exitCode !== undefined && tool.exitCode !== 0) {
    return t('chatMode.tool.exit', { code: tool.exitCode })
  }
  switch (tool.name) {
    case 'Read':
      return tool.result ? t('chatMode.tool.lines', { count: lineCount(tool.result) }) : null
    case 'Grep':
    case 'Glob': {
      const count = tool.result?.trim() ? tool.result.trim().split('\n').length : 0
      return t('chatMode.tool.results', { count })
    }
    case 'Edit':
      return `+${lineCount(input.new_string)} −${lineCount(input.old_string)}`
    case 'Write':
      return t('chatMode.tool.lines', { count: lineCount(input.content) })
    default:
      return formatSeconds(tool.endedAt - tool.startedAt)
  }
}
