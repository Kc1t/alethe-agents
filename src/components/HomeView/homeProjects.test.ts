import { describe, expect, it } from 'vitest'

import type { ChatConversation, Project } from '../../lib/types'
import { homeProjects } from './homeProjects'
const project = (id: string): Project => ({ id, name: id, groupId: null, terminals: [] })
const chat = (id: string, projectId: string): ChatConversation => ({
  id,
  projectId,
  agent: 'codex',
  title: id,
  cwd: '',
  model: '',
  permissionMode: 'default',
  sessionId: null,
  createdAt: 1,
  updatedAt: 2,
  messages: [],
})
describe('Continue projects', () => {
  it('orders waiting chats before working and idle projects', () => {
    const rows = homeProjects(
      [project('idle'), project('working'), project('waiting')],
      {},
      [chat('w', 'waiting'), chat('b', 'working')],
      {
        w: [{ requestId: 1, agent: 'codex', tool: 'shell', detail: 'npm run migrate', input: {} }],
      },
      { b: { busy: true, thinkingSince: 1, draft: '', stderr: null } },
    )
    expect(rows.map((row) => row.project.id)).toEqual(['waiting', 'working', 'idle'])
    expect(rows[0].detail).toBe('npm run migrate')
  })
  it('never claims a terminal is asking permission', () => {
    expect(homeProjects([project('idle')], {}, [], {}, {})[0].status).toBe('idle')
  })
})
