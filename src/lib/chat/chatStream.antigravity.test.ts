import { describe, expect, it } from 'vitest'

import type { ChatConversation } from '../types'
import { aletheAction } from './chatOrchestration'
import { antigravityTool, applyAntigravityUpdate, finishAntigravityTurn } from './chatStream'
import { type ChatLive, IDLE_LIVE } from './chatStream.shared'

const conversation: ChatConversation = {
  id: 'conv-1',
  agent: 'antigravity',
  title: 'Chat',
  cwd: 'C:\\repo',
  projectId: null,
  model: '',
  permissionMode: 'default',
  sessionId: 'session-1',
  createdAt: 0,
  updatedAt: 0,
  messages: [
    { role: 'user', id: 'u', text: 'go', at: 0 },
    { role: 'assistant', id: 'a', blocks: [], startedAt: 0 },
  ],
}

type Update = Record<string, unknown>
const text = (sessionUpdate: string, value: string): Update => ({
  sessionUpdate,
  content: { type: 'text', text: value },
})

function play(updates: Update[], stopReason?: string) {
  let state: { conv: ChatConversation; live: ChatLive } = {
    conv: conversation,
    live: { ...IDLE_LIVE, busy: true },
  }
  updates.forEach((update, index) => {
    state = applyAntigravityUpdate(state.conv, state.live, update, 10 * (index + 1))
  })
  if (stopReason) state = finishAntigravityTurn(state.conv, state.live, { stopReason }, 1000)
  const reply = state.conv.messages.at(-1)
  if (reply?.role !== 'assistant') throw new Error('no reply')
  return { ...state, reply }
}

const mcpCall = (status: string, extra: Update = {}): Update => ({
  sessionUpdate: status === 'in_progress' ? 'tool_call' : 'tool_call_update',
  toolCallId: 'call-1',
  name: 'call_mcp_tool',
  status,
  rawInput: {
    ServerName: 'alethe_alethe',
    ToolName: 'alethe_delegate',
    Arguments: { agent: 'claude' },
  },
  ...extra,
})

describe('Antigravity stream', () => {
  it('keeps thinking, text and tools in the order they came', () => {
    const { reply, live } = play(
      [
        text('agent_thought_chunk', 'Let me '),
        text('agent_thought_chunk', 'see'),
        text('agent_message_chunk', 'On it.'),
        mcpCall('in_progress'),
        mcpCall('completed', { rawOutput: '{"jobId":"job-01"}' }),
        text('agent_message_chunk', 'Done.'),
      ],
      'end_turn',
    )
    expect(reply.blocks.map((block) => block.kind)).toEqual(['thinking', 'text', 'tool', 'text'])
    expect(reply.blocks[0]).toMatchObject({ text: 'Let me see' })
    expect(reply.blocks[2]).toMatchObject({ result: '{"jobId":"job-01"}', isError: false })
    expect(reply.endedAt).toBe(1000)
    expect(live.busy).toBe(false)
  })

  it('shows orchestrator calls under the name the orchestration cards look for', () => {
    const { name, input } = antigravityTool(mcpCall('in_progress'))
    expect(aletheAction(name)).toBe('delegate')
    expect(input).toEqual({ agent: 'claude' })
    const other = { name: 'call_mcp_tool', rawInput: { ServerName: 'github', ToolName: 'search' } }
    expect(antigravityTool(other).name).toBe('github.search')
  })

  it('reports a failed command with its output and exit code', () => {
    const call = { toolCallId: 'c', name: 'run_command', rawInput: { CommandLine: 'npm test' } }
    const { reply } = play([
      { ...call, sessionUpdate: 'tool_call', status: 'in_progress' },
      {
        ...call,
        sessionUpdate: 'tool_call_update',
        status: 'completed',
        rawOutput: {
          output: 'Command exited with code 1.\n\nCommand output:\nboom',
          exit_code: 1,
        },
      },
    ])
    expect(reply.blocks[0]).toMatchObject({
      name: 'Bash',
      input: { command: 'npm test' },
      result: 'boom',
      exitCode: 1,
      isError: true,
    })
  })

  it('turns an edit into a diff on a plain Windows path', () => {
    const call = {
      toolCallId: 'c',
      name: 'edit_file',
      rawInput: { Path: 'C:\\repo\\a.txt', Target: 'beta', Replacement: 'gamma' },
    }
    const { reply } = play([
      { ...call, sessionUpdate: 'tool_call', status: 'in_progress' },
      {
        ...call,
        sessionUpdate: 'tool_call_update',
        status: 'completed',
        content: [
          { type: 'diff', path: '/C:/repo/a.txt', oldText: 'x\nbeta\n', newText: 'x\ngamma\n' },
        ],
      },
    ])
    expect(reply.blocks[0]).toMatchObject({
      name: 'Edit',
      diffs: [{ path: 'C:/repo/a.txt', hunks: [{ lines: [' x', '-beta', '+gamma'] }] }],
    })
  })

  it('keeps one plan and updates its steps', () => {
    const steps = (status: string): Update => ({
      sessionUpdate: 'tool_call',
      toolCallId: status,
      name: 'update_steps',
      rawInput: { steps: [{ title: 'Write it', status }] },
    })
    const { reply } = play([steps('pending'), steps('in_progress')])
    expect(reply.blocks).toEqual([
      { kind: 'plan', steps: [{ text: 'Write it', status: 'inProgress' }] },
    ])
  })

  it('marks a cancelled turn as interrupted and closes its tools', () => {
    const { reply } = play([mcpCall('in_progress')], 'cancelled')
    expect(reply.interrupted).toBe(true)
    expect(reply.blocks[0]).toMatchObject({ endedAt: 1000 })
  })

  it('tracks how full the context is', () => {
    const { conv } = play([{ sessionUpdate: 'usage_update', used: 24174, size: 1048576 }])
    expect(conv.context).toEqual({ used: 24174, window: 1048576 })
  })
})
