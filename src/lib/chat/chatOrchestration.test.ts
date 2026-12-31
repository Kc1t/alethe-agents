import { describe, expect, it } from 'vitest'

import type { ChatToolBlock } from '../types'
import { aletheAction, foldOrchestration } from './chatOrchestration'

const tool = (id: string, name: string, isError = false): ChatToolBlock =>
  ({ kind: 'tool', id, name, input: {}, startedAt: 0, endedAt: 1, isError }) as ChatToolBlock

describe('chat orchestration', () => {
  it('reads the action from the tool names of each agent', () => {
    expect(aletheAction('mcp__alethe__alethe_delegate')).toBe('delegate')
    expect(aletheAction('alethe.alethe_check')).toBe('check')
    expect(aletheAction('alethe_alethe_status')).toBe('status')
    expect(aletheAction('Bash')).toBeNull()
  })

  it('folds checks after a delegate into its count', () => {
    const fold = foldOrchestration([
      tool('a', 'mcp__alethe__alethe_check'),
      tool('d', 'mcp__alethe__alethe_delegate'),
      tool('c1', 'mcp__alethe__alethe_check'),
      tool('b', 'Bash'),
      tool('c2', 'mcp__alethe__alethe_status'),
      tool('c3', 'mcp__alethe__alethe_check', true),
      tool('r', 'mcp__alethe__alethe_release'),
    ])
    expect([...fold.hidden]).toEqual(['c1', 'c2'])
    expect(fold.checks.get('d')).toBe(2)
  })
})
