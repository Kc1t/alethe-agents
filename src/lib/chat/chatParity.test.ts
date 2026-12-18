import { describe, expect, it } from 'vitest'

import type { ChatAssistantMessage, ChatConversation, ChatToolBlock } from '../types'
import { codexChangeDiff, inputDiffs, lineDiff, parseUnifiedDiff } from './chatDiff'
import {
  applyClaudeEvent,
  applyCodexEvent,
  type ChatLive,
  codexTurnsToMessages,
  currentTodos,
  IDLE_LIVE,
} from './chatStream'

function conversation(agent: ChatConversation['agent'] = 'claude'): ChatConversation {
  return {
    id: 'c1',
    agent,
    title: 't',
    cwd: 'D:\\repo',
    projectId: null,
    model: 'opus',
    permissionMode: 'default',
    sessionId: 's1',
    createdAt: 0,
    updatedAt: 0,
    messages: [{ role: 'user', id: 'u1', text: 'go', at: 0 }],
  }
}

function run(events: Record<string, unknown>[], conv = conversation(), live?: ChatLive) {
  let state = { conv, live: live ?? { ...IDLE_LIVE, busy: true } }
  events.forEach((event, index) => {
    state = applyClaudeEvent(state.conv, state.live, event, 1000 + index * 1000)
  })
  return state
}

function runCodex(events: Record<string, unknown>[], conv = conversation('codex')) {
  let state = { conv, live: { ...IDLE_LIVE, busy: true } as ChatLive }
  events.forEach((event, index) => {
    state = applyCodexEvent(state.conv, state.live, event, 1000 + index * 1000)
  })
  return state
}

function lastAssistant(conv: ChatConversation): ChatAssistantMessage {
  const last = conv.messages[conv.messages.length - 1]
  if (last.role !== 'assistant') throw new Error('no assistant message')
  return last
}

function toolUse(id: string, name: string, input: Record<string, unknown>, parent?: string) {
  return {
    type: 'assistant',
    parent_tool_use_id: parent ?? null,
    message: { content: [{ type: 'tool_use', id, name, input }] },
  }
}

function toolResult(id: string, content: string, parent?: string, extra?: unknown) {
  return {
    type: 'user',
    parent_tool_use_id: parent ?? null,
    message: { content: [{ type: 'tool_result', tool_use_id: id, content }] },
    tool_use_result: extra,
  }
}

describe('lineDiff', () => {
  it('keeps context around a change and numbers both sides', () => {
    const hunks = lineDiff('a\nb\nc\nd\ne\nf\ng\nh\n', 'a\nb\nc\nd\nE\nf\ng\nh\n')
    expect(hunks).toEqual([
      { oldStart: 2, newStart: 2, lines: [' b', ' c', ' d', '-e', '+E', ' f', ' g', ' h'] },
    ])
  })

  it('treats a new file as all additions', () => {
    expect(lineDiff('', 'one\ntwo')).toEqual([
      { oldStart: 1, newStart: 1, lines: ['+one', '+two'] },
    ])
  })

  it('splits far-apart changes into separate hunks', () => {
    const before = Array.from({ length: 20 }, (_, index) => `l${index}`).join('\n')
    const after = before.replace('l1\n', 'X\n').replace('l18', 'Y')
    expect(lineDiff(before, after)).toHaveLength(2)
  })
})

describe('diff sources', () => {
  it('reads unified diffs from Codex file changes', () => {
    const diff = '--- a/x.ts\n+++ b/x.ts\n@@ -3,2 +3,2 @@\n keep\n-old\n+new\n'
    expect(parseUnifiedDiff(diff)).toEqual([
      { oldStart: 3, newStart: 3, lines: [' keep', '-old', '+new'] },
    ])
    expect(codexChangeDiff({ path: 'n.ts', kind: { type: 'add' }, diff: 'hi\n' })).toEqual({
      path: 'n.ts',
      hunks: [{ oldStart: 1, newStart: 1, lines: ['+hi'] }],
    })
  })

  it('previews an Edit from its input', () => {
    const [diff] = inputDiffs('Edit', { file_path: 'a.ts', old_string: 'x', new_string: 'y' }) ?? []
    expect(diff.hunks[0].lines).toEqual(['-x', '+y'])
  })

  it('uses the structured patch Claude returns after an Edit', () => {
    const { conv } = run([
      toolUse('t1', 'Edit', {
        file_path: 'D:\\repo\\a.txt',
        old_string: 'hi',
        new_string: 'hello',
      }),
      toolResult('t1', 'updated', undefined, {
        filePath: 'D:\\repo\\a.txt',
        structuredPatch: [
          { oldStart: 1, newStart: 1, lines: ['-hi', '\\ No newline at end of file', '+hello'] },
        ],
      }),
    ])
    const tool = lastAssistant(conv).blocks[0] as ChatToolBlock
    expect(tool.diffs).toEqual([
      { path: 'D:\\repo\\a.txt', hunks: [{ oldStart: 1, newStart: 1, lines: ['-hi', '+hello'] }] },
    ])
  })
})

describe('subagents', () => {
  it('nests subagent work under its Agent step, even after the turn ended', () => {
    const { conv } = run([
      toolUse('agent-1', 'Agent', { description: 'count files' }),
      toolResult('agent-1', 'Async agent launched'),
      { type: 'system', subtype: 'task_started', tool_use_id: 'agent-1' },
      { type: 'result', subtype: 'success' },
      toolUse('b1', 'Bash', { command: 'ls' }, 'agent-1'),
      {
        type: 'system',
        subtype: 'task_progress',
        tool_use_id: 'agent-1',
        description: 'Running ls',
      },
      toolResult('b1', '12', 'agent-1'),
      { type: 'system', subtype: 'task_notification', tool_use_id: 'agent-1', status: 'completed' },
    ])
    const reply = lastAssistant(conv)
    expect(reply.blocks).toHaveLength(1)
    const agent = reply.blocks[0] as ChatToolBlock
    expect(agent.task).toEqual({ status: 'completed', progress: undefined })
    expect(agent.children).toMatchObject([
      { kind: 'tool', name: 'Bash', input: { command: 'ls' }, result: '12' },
    ])
  })

  it('reopens the turn when the CLI continues on its own', () => {
    const { live } = run(
      [{ type: 'system', subtype: 'status', status: 'requesting' }],
      conversation(),
      IDLE_LIVE,
    )
    expect(live.busy).toBe(true)
  })
})

describe('stream fidelity', () => {
  it('shows a tool as soon as it starts and fills its target while streaming', () => {
    const { conv } = run([
      {
        type: 'stream_event',
        event: {
          type: 'content_block_start',
          content_block: { type: 'tool_use', id: 't1', name: 'Write' },
        },
      },
      {
        type: 'stream_event',
        event: {
          type: 'content_block_delta',
          delta: {
            type: 'input_json_delta',
            partial_json: '{"file_path":"D:\\\\repo\\\\n.ts","con',
          },
        },
      },
    ])
    expect(lastAssistant(conv).blocks).toMatchObject([
      { kind: 'tool', name: 'Write', input: { file_path: 'D:\\repo\\n.ts' } },
    ])
    const done = run(
      [toolUse('t1', 'Write', { file_path: 'D:\\repo\\n.ts', content: 'x' })],
      conv,
    ).conv
    expect(lastAssistant(done).blocks).toHaveLength(1)
  })

  it('streams thinking text and keeps it on the block', () => {
    const { conv } = run([
      {
        type: 'stream_event',
        event: { type: 'content_block_start', content_block: { type: 'thinking' } },
      },
      {
        type: 'stream_event',
        event: { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } },
      },
      { type: 'assistant', message: { content: [{ type: 'thinking', thinking: '' }] } },
    ])
    expect(lastAssistant(conv).blocks).toMatchObject([{ kind: 'thinking', text: 'hmm' }])
  })

  it('tracks retries, compaction, cost and permission mode changes', () => {
    const retrying = run([{ type: 'system', subtype: 'api_retry', attempt: 2, max_retries: 10 }])
    expect(retrying.live.retry).toEqual({ attempt: 2, max: 10 })
    const { conv } = run([
      { type: 'system', subtype: 'status', permissionMode: 'acceptEdits' },
      { type: 'system', subtype: 'compact_boundary', compact_metadata: { pre_tokens: 150000 } },
      { type: 'result', subtype: 'success', total_cost_usd: 0.0646 },
    ])
    expect(conv.permissionMode).toBe('acceptEdits')
    expect(lastAssistant(conv)).toMatchObject({
      costUsd: 0.0646,
      blocks: [{ kind: 'notice', notice: 'compacted', tokens: 150000 }],
    })
  })

  it('remembers the last message id for rewinding and drops it on the next init', () => {
    const { conv } = run([
      { type: 'assistant', uuid: 'm-1', message: { content: [{ type: 'text', text: 'ok' }] } },
    ])
    expect(lastAssistant(conv).lastUuid).toBe('m-1')
    const resumed = run([{ type: 'system', subtype: 'init', session_id: 's2' }], {
      ...conv,
      resumeAt: 'm-1',
    }).conv
    expect(resumed.resumeAt).toBeUndefined()
    expect(resumed.sessionId).toBe('s2')
  })
})

describe('todos', () => {
  it('follows TaskCreate and TaskUpdate', () => {
    const { conv } = run([
      toolUse('c1', 'TaskCreate', { subject: 'Read the code' }),
      toolResult('c1', 'Task #1 created successfully: Read the code'),
      toolUse('c2', 'TaskCreate', { subject: 'Fix it' }),
      toolResult('c2', 'Task #2 created successfully: Fix it'),
      toolUse('u1', 'TaskUpdate', { taskId: '1', status: 'completed' }),
      toolResult('u1', 'Updated'),
      toolUse('u2', 'TaskUpdate', { taskId: '2', status: 'in_progress' }),
      toolResult('u2', 'Updated'),
    ])
    expect(currentTodos(conv)).toEqual([
      { id: '1', text: 'Read the code', status: 'completed' },
      { id: '2', text: 'Fix it', status: 'inProgress' },
    ])
  })

  it('takes the whole list from TodoWrite', () => {
    const { conv } = run([
      toolUse('w1', 'TodoWrite', {
        todos: [
          { content: 'Plan', activeForm: 'Planning', status: 'in_progress' },
          { content: 'Ship', activeForm: 'Shipping', status: 'pending' },
        ],
      }),
    ])
    expect(currentTodos(conv)).toEqual([
      { text: 'Planning', status: 'inProgress' },
      { text: 'Ship', status: 'pending' },
    ])
  })

  it('shows the Codex plan', () => {
    const { conv } = runCodex([
      {
        method: 'turn/plan/updated',
        params: {
          plan: [
            { step: 'Look', status: 'completed' },
            { step: 'Fix', status: 'inProgress' },
          ],
        },
      },
    ])
    expect(currentTodos(conv)).toEqual([
      { text: 'Look', status: 'completed' },
      { text: 'Fix', status: 'inProgress' },
    ])
  })
})

describe('codex', () => {
  it('tags the prompt with its turn so it can be rewound', () => {
    const { conv } = runCodex([{ method: 'turn/started', params: { turn: { id: 'turn-7' } } }])
    expect(conv.messages[0]).toMatchObject({ role: 'user', turnId: 'turn-7' })
    const history = codexTurnsToMessages(conversation('codex'), [
      {
        id: 'turn-1',
        items: [{ type: 'userMessage', id: 'i', content: [{ type: 'text', text: 'hi' }] }],
      },
    ])
    expect(history.messages[0]).toMatchObject({ turnId: 'turn-1' })
  })

  it('keeps file diffs and exit codes', () => {
    const change = { path: 'a.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b\n' }
    const { conv } = runCodex([
      {
        method: 'item/started',
        params: { item: { type: 'fileChange', id: 'f1', changes: [change] } },
      },
      {
        method: 'item/completed',
        params: {
          item: {
            type: 'fileChange',
            id: 'f1',
            status: 'completed',
            changes: [{ path: 'a.ts', kind: { type: 'update' }, diff: '@@ -1 +1 @@\n-a\n+b\n' }],
          },
        },
      },
      {
        method: 'item/started',
        params: { item: { type: 'commandExecution', id: 'c1', command: 'npm test' } },
      },
      {
        method: 'item/completed',
        params: { item: { type: 'commandExecution', id: 'c1', exitCode: 1, status: 'failed' } },
      },
    ])
    const blocks = lastAssistant(conv).blocks as ChatToolBlock[]
    expect(blocks.find((block) => block.id === 'f1')?.diffs).toEqual([
      { path: 'a.ts', hunks: [{ oldStart: 1, newStart: 1, lines: ['-a', '+b'] }] },
    ])
    expect(blocks.find((block) => block.id === 'c1')).toMatchObject({
      input: { command: 'npm test' },
      exitCode: 1,
      isError: true,
    })
  })
})
