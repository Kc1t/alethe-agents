import { beforeEach, describe, expect, it } from 'vitest'

import { type AgentNode, useAgentCanvasStore } from './agentCanvasStore'
import { MAX_FINISHED_CANVAS_NODES, pruneFinishedNodes } from './agentCanvasStore.prune'

function node(id: string, overrides: Partial<AgentNode> = {}): AgentNode {
  return {
    id,
    agentType: 'general-purpose',
    kind: 'subagent',
    plannerId: 'pty-1',
    sourceAgent: 'claude',
    team: null,
    turns: 0,
    prompt: null,
    status: 'done',
    startedAt: 0,
    endedAt: 0,
    result: null,
    transcriptPath: null,
    feed: [],
    ...overrides,
  }
}

beforeEach(() => {
  useAgentCanvasStore.getState().clear()
})

describe('pruneFinishedNodes', () => {
  it('returns the same array while under the cap', () => {
    const nodes = [node('a'), node('b', { status: 'running', endedAt: null })]
    expect(pruneFinishedNodes(nodes, null, 2)).toBe(nodes)
  })

  it('drops the finished nodes that ended first', () => {
    const nodes = [
      node('old', { endedAt: 1 }),
      node('new', { endedAt: 3 }),
      node('mid', { endedAt: 2 }),
    ]
    expect(pruneFinishedNodes(nodes, null, 2).map((n) => n.id)).toEqual(['new', 'mid'])
  })

  it('keeps running and idle nodes, teammates and the selected node', () => {
    const nodes = [
      node('selected', { endedAt: 1 }),
      node('teammate', { kind: 'teammate', endedAt: 1 }),
      node('running', { status: 'running', endedAt: null }),
      node('idle', { status: 'idle', endedAt: 1 }),
      node('older', { endedAt: 2 }),
      node('newest', { endedAt: 3 }),
    ]
    expect(pruneFinishedNodes(nodes, 'selected', 2).map((n) => n.id)).toEqual([
      'selected',
      'teammate',
      'running',
      'idle',
      'newest',
    ])
  })
})

describe('canvas node pruning', () => {
  it('caps finished subagents as they end', () => {
    for (let index = 0; index <= MAX_FINISHED_CANVAS_NODES; index++) {
      const store = useAgentCanvasStore.getState()
      store.ingest({
        hook_event_name: 'SubagentStart',
        agent_id: `agent-${index}`,
        plannerId: 'pty-1',
      })
      store.ingest({
        hook_event_name: 'SubagentStop',
        agent_id: `agent-${index}`,
        plannerId: 'pty-1',
      })
    }
    useAgentCanvasStore.getState().ingest({
      hook_event_name: 'SubagentStart',
      agent_id: 'live',
      plannerId: 'pty-1',
    })

    const { nodes } = useAgentCanvasStore.getState()
    expect(nodes.filter((n) => n.status === 'done')).toHaveLength(MAX_FINISHED_CANVAS_NODES)
    expect(nodes.some((n) => n.id === 'live')).toBe(true)
    expect(nodes.length).toBe(MAX_FINISHED_CANVAS_NODES + 1)
  })
})
