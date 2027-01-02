import { describe, expect, it } from 'vitest'

import type { ChatBlock, ChatToolBlock } from '../../lib/types'
import { groupPreview, groupSteps } from './toolGroups'

let nextId = 0
const tool = (name: string, input: Record<string, unknown> = {}): ChatToolBlock => ({
  kind: 'tool',
  id: `t${nextId++}`,
  name,
  input,
  startedAt: 0,
  endedAt: 1,
})
const thought = (text: string, durationMs = 2000): ChatBlock => ({
  kind: 'thinking',
  text,
  durationMs,
})
const shape = (blocks: ChatBlock[]) =>
  groupSteps(blocks, () => false).map((item) =>
    item.kind === 'group'
      ? `${item.family}:${item.blocks.length}`
      : item.block.kind === 'tool'
        ? item.block.name
        : item.block.kind,
  )

describe('groupSteps', () => {
  it('joins neighbours of one family with the thoughts between them', () => {
    expect(
      shape([
        thought('a'),
        tool('AskUserQuestion'),
        thought('b'),
        tool('Grep'),
        tool('Glob'),
        thought('', 0),
        tool('Read'),
        tool('Read'),
        thought('c'),
        tool('Read'),
        thought('d'),
      ]),
    ).toEqual(['thinking', 'AskUserQuestion', 'thinking', 'search:2', 'read:4', 'thinking'])
  })

  it('keeps single calls, agents, images and different MCP servers apart', () => {
    expect(
      shape([
        tool('Read'),
        tool('Bash'),
        tool('Task'),
        tool('Task'),
        tool('Read', { file_path: 'a.png' }),
        tool('Read', { file_path: 'b.png' }),
        tool('mcp__figma__whoami'),
        tool('mcp__playwright__browser_click'),
        tool('mcp__playwright__browser_type'),
      ]),
    ).toEqual(['Read', 'Bash', 'Task', 'Task', 'Read', 'Read', 'mcp__figma__whoami', 'other:2'])
  })

  it('ignores hidden calls', () => {
    const hidden = tool('Bash')
    const items = groupSteps([tool('Read'), hidden, tool('Read')], (block) => block === hidden)
    expect(items).toHaveLength(1)
  })

  it('previews file names once each', () => {
    const read = (file_path: string) => tool('Read', { file_path })
    expect(groupPreview([read('src/a.ts'), read('src/b.ts'), read('src/a.ts')], '/w')).toBe(
      'a.ts, b.ts',
    )
  })
})
