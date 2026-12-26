import { describe, expect, it } from 'vitest'

import type { Project, Terminal } from '../types'
import { orchestrationWasChosen, terminalPlannerIds } from './plannerIds'

function terminal(id: string, patch: Partial<Terminal> = {}): Terminal {
  return {
    id,
    name: id,
    cwd: 'D:/repo',
    tabs: [{ id: `${id}-tab`, type: 'claude', name: 'claude', cwd: 'D:/repo', ptyId: `${id}-pty` }],
    activeTabId: `${id}-tab`,
    disabled: false,
    laneVisible: null,
    ...patch,
  } as Terminal
}

const project = (terminals: Terminal[], patch: Partial<Project> = {}) =>
  ({ id: 'project', name: 'project', terminals, ...patch }) as Project

describe('planner ids', () => {
  it('are the ptys of a terminal and the conversation of a chat', () => {
    expect(terminalPlannerIds(terminal('a'))).toEqual(['a-pty'])
    expect(
      terminalPlannerIds(terminal('b', { kind: 'chat', tabs: [], chatConversationId: 'conv-1' })),
    ).toEqual(['chat-conv-1'])
  })

  it('know a session that was created to orchestrate, before and after its first spawn', () => {
    const fresh = terminal('a', { orchestrate: true })
    fresh.tabs[0].ptyId = null
    expect(orchestrationWasChosen([project([fresh])], 'a-tab')).toBe(true)
    expect(orchestrationWasChosen([project([terminal('a', { orchestrate: true })])], 'a-pty')).toBe(
      true,
    )

    const chat = terminal('b', {
      kind: 'chat',
      tabs: [],
      chatConversationId: 'conv-1',
      orchestrate: true,
    })
    expect(orchestrationWasChosen([project([chat])], 'chat-conv-1')).toBe(true)
  })

  it('count a session with a board, and nothing else', () => {
    const boarded = project([terminal('a'), terminal('board'), terminal('c')], {
      paneGroups: [{ id: 'g', paneIds: ['a', 'board'], kind: 'orchestration', plannerId: 'a' }],
    })
    expect(orchestrationWasChosen([boarded], 'a-pty')).toBe(true)
    expect(orchestrationWasChosen([boarded], 'c-pty')).toBe(false)
    expect(orchestrationWasChosen([boarded], 'unknown')).toBe(false)

    const plainGroup = project([terminal('a'), terminal('b')], {
      paneGroups: [{ id: 'g', paneIds: ['a', 'b'] }],
    })
    expect(orchestrationWasChosen([plainGroup], 'a-pty')).toBe(false)
  })
})
