import { describe, expect, it } from 'vitest'

import type { ChatMessage, ChatToolBlock } from '../types'
import { aletheAction, foldOrchestration, latestDelegateId } from './chatOrchestration'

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

describe('latestDelegateId', () => {
  const assistant = (blocks: ChatToolBlock[]): ChatMessage =>
    ({ id: blocks[0]?.id ?? 'm', role: 'assistant', blocks }) as unknown as ChatMessage
  const user = { id: 'u', role: 'user', text: 'go' } as unknown as ChatMessage

  it('picks the last delegate of the latest response that delegated', () => {
    const messages = [
      assistant([tool('d1', 'mcp__alethe__alethe_delegate')]),
      user,
      assistant([
        tool('d2', 'mcp__alethe__alethe_delegate'),
        tool('d3', 'alethe.alethe_delegate'),
        tool('c1', 'mcp__alethe__alethe_check'),
      ]),
      user,
      assistant([tool('r1', 'Read')]),
    ]
    expect(latestDelegateId(messages)).toBe('d3')
  })

  it('returns null when nothing was delegated', () => {
    expect(latestDelegateId([user, assistant([tool('r1', 'Read')])])).toBeNull()
  })
})
