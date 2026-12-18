import { beforeEach, describe, expect, it } from 'vitest'

import { forgetPty } from '../lib/pty/ptyForgetters'
import type { SessionCost } from '../lib/tauri'
import { type AgentNode, useAgentCanvasStore } from './agentCanvasStore'
import { useNodeCostStore } from './nodeCostStore'

function node(id: string, overrides: Partial<AgentNode> = {}): AgentNode {
  return {
    id,
    agentType: 'general-purpose',
    kind: 'subagent',
    plannerId: 'pty-1',
    sourceAgent: 'claude',
    team: null,
    turns: 1,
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

function cost(totalTokens: number): SessionCost {
  return {
    session_id: 'session',
    agent: 'claude',
    input: totalTokens,
    output: 0,
    cache_read: 0,
    cache_write_5m: 0,
    cache_write_1h: 0,
    total_tokens: totalTokens,
    cost_usd: null,
    model: null,
    by_model: [],
  }
}

beforeEach(() => {
  useAgentCanvasStore.getState().clear()
  useNodeCostStore.getState().clear()
})

describe('agent canvas retention', () => {
  it('drops a closed terminal’s nodes, its selection and their costs', () => {
    useAgentCanvasStore.setState({
      nodes: [node('a'), node('b', { plannerId: 'pty-2' })],
      selectedId: 'a',
      incarnations: { 'agent-a': 'a', 'agent-b': 'b' },
    })
    useNodeCostStore.setState({ byNodeId: { a: cost(1), b: cost(2) } })

    forgetPty('pty-1')

    const canvas = useAgentCanvasStore.getState()
    expect(canvas.nodes.map((entry) => entry.id)).toEqual(['b'])
    expect(canvas.selectedId).toBeNull()
    expect(canvas.incarnations).toEqual({ 'agent-b': 'b' })
    expect(Object.keys(useNodeCostStore.getState().byNodeId)).toEqual(['b'])
  })
})
