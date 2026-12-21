import { describe, expect, it } from 'vitest'

import type { ChatConversation } from '../../lib/types'
import { chatKeysByProject, projectChatEntries } from './projectChatList'

const conv = (patch: Partial<ChatConversation> & { id: string }): ChatConversation => ({
  agent: 'claude',
  title: patch.id,
  cwd: 'C:/repo',
  projectId: 'p1',
  model: 'm',
  permissionMode: 'default' as ChatConversation['permissionMode'],
  sessionId: `s-${patch.id}`,
  createdAt: 0,
  updatedAt: 0,
  messages: [],
  ...patch,
})

describe('chatKeysByProject', () => {
  it('groups resumable chats per project, newest first', () => {
    const keys = chatKeysByProject([
      conv({ id: 'old', updatedAt: 1 }),
      conv({ id: 'new', updatedAt: 5, agent: 'codex', title: 'Fix login' }),
      conv({ id: 'other', projectId: 'p2', updatedAt: 3 }),
      conv({ id: 'loose', projectId: null, updatedAt: 9 }),
      conv({ id: 'draft', sessionId: null, updatedAt: 9 }),
    ])
    expect(keys.get('p1')).toEqual(['new', 'codex', 'Fix login', 'old', 'claude', 'old'])
    expect(keys.get('p2')).toEqual(['other', 'claude', 'other'])
    expect(keys.size).toBe(2)
  })

  it('reuses the result for the same conversations array', () => {
    const list = [conv({ id: 'a' })]
    expect(chatKeysByProject(list)).toBe(chatKeysByProject(list))
    expect(chatKeysByProject(list).get('p1')).toBe(chatKeysByProject(list).get('p1'))
  })
})

describe('projectChatEntries', () => {
  it('decodes entries and skips chats already shown as a pane', () => {
    const keys = ['a', 'claude', 'First', 'b', 'codex', 'Second', 'c', 'claude', '']
    expect(projectChatEntries(keys, new Set(['b']))).toEqual([
      { id: 'a', agent: 'claude', title: 'First' },
      { id: 'c', agent: 'claude', title: '' },
    ])
  })
})
