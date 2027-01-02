import { isImagePath } from '../../lib/chat/chatMedia'
import { ALETHE_TOOL } from '../../lib/chat/chatOrchestration'
import type { ChatBlock, ChatThinkingBlock, ChatToolBlock } from '../../lib/types'
import { relativePath } from './chatPaths'
import { AGENT_TOOLS, mcpTool, toolArgument, toolPath } from './chatThreadTools'

type NamedFamily = 'read' | 'search' | 'edit' | 'command' | 'web'

const TOOL_FAMILIES = new Map<string, NamedFamily>([
  ['Read', 'read'],
  ['Grep', 'search'],
  ['Glob', 'search'],
  ['Edit', 'edit'],
  ['MultiEdit', 'edit'],
  ['Write', 'edit'],
  ['NotebookEdit', 'edit'],
  ['Patch', 'edit'],
  ['Bash', 'command'],
  ['WebFetch', 'web'],
  ['WebSearch', 'web'],
])

const UNGROUPED_TOOLS = new Set(['AskUserQuestion', 'ExitPlanMode', 'Skill'])
const MIN_VISIBLE_THOUGHT_MS = 500

export type ToolFamily = NamedFamily | 'other'
export type GroupedBlock = ChatToolBlock | ChatThinkingBlock
export type ToolGroupItem = {
  kind: 'group'
  key: string
  family: ToolFamily
  tools: ChatToolBlock[]
  blocks: GroupedBlock[]
}
export type StepItem = { kind: 'block'; key: string; block: ChatBlock } | ToolGroupItem

function familyOf(name: string): ToolFamily {
  return TOOL_FAMILIES.get(name) ?? 'other'
}

function groupId(tool: ChatToolBlock): string | null {
  if (AGENT_TOOLS.has(tool.name) || UNGROUPED_TOOLS.has(tool.name)) return null
  if (ALETHE_TOOL.test(tool.name) || tool.task || tool.children?.length) return null
  const path = toolPath(tool)
  if (path && isImagePath(path)) return null
  const mcp = mcpTool(tool.name)
  if (mcp) return `mcp:${mcp.server}`
  const family = familyOf(tool.name)
  return family === 'other' ? tool.name : family
}

function isEmptyThought(block: ChatBlock): boolean {
  return (
    block.kind === 'thinking' &&
    !block.text.trim() &&
    (block.durationMs ?? 0) < MIN_VISIBLE_THOUGHT_MS
  )
}

export function groupSteps(blocks: ChatBlock[], isHidden: (block: ChatBlock) => boolean) {
  const items: StepItem[] = []
  let run: { id: string; start: number; tools: ChatToolBlock[]; blocks: GroupedBlock[] } | null =
    null
  blocks.forEach((block, index) => {
    if (isHidden(block) || isEmptyThought(block)) return
    const id = block.kind === 'tool' ? groupId(block) : null
    if (block.kind === 'tool' && id && run?.id === id) {
      const thoughts = items
        .slice(run.start + 1)
        .flatMap((item) =>
          item.kind === 'block' && item.block.kind === 'thinking' ? [item.block] : [],
        )
      run.tools.push(block)
      run.blocks.push(...thoughts, block)
      items.length = run.start
      items.push({
        kind: 'group',
        key: `group-${run.tools[0].id}`,
        family: familyOf(block.name),
        tools: run.tools,
        blocks: run.blocks,
      })
      return
    }
    if (block.kind === 'tool') {
      run = id ? { id, start: items.length, tools: [block], blocks: [block] } : null
    } else if (block.kind !== 'thinking') {
      run = null
    }
    items.push({
      kind: 'block',
      key: block.kind === 'tool' ? block.id : `${block.kind}-${index}`,
      block,
    })
  })
  return items
}

function shortArgument(tool: ChatToolBlock, cwd: string): string {
  const path = toolPath(tool)
  if (path) return relativePath(path, cwd).split('/').pop() ?? path
  if (typeof tool.input.pattern === 'string') return tool.input.pattern
  const argument = toolArgument(tool, cwd)
  return argument || (mcpTool(tool.name)?.tool ?? '')
}

export function groupPreview(tools: ChatToolBlock[], cwd: string): string {
  return [...new Set(tools.map((tool) => shortArgument(tool, cwd)).filter(Boolean))].join(', ')
}
