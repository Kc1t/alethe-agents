import { describe, expect, it } from 'vitest'

import type { ChatMessage } from '../types'
import {
  agentMessageBefore,
  type ChatShellMessage,
  inShellMode,
  isShellInput,
  settledStatus,
  shellCommandOf,
  shellRunOf,
  shellRunsBefore,
  shellRunText,
  userMessageText,
  withShellContext,
} from './chatShell'

const RESULT = {
  exitCode: 0,
  output: 'ok',
  truncated: false,
  timedOut: false,
  cancelled: false,
  durationMs: 12,
}

function run(id: string, text: string, output = 'out', exitCode = 0): ChatShellMessage {
  const status = exitCode === 0 ? 'done' : 'failed'
  return { role: 'user', id, text, at: 1, shell: { status, exitCode, output } }
}

function prompt(id: string, text: string): ChatMessage {
  return { role: 'user', id, text, at: 1 }
}

function reply(id: string): ChatMessage {
  return { role: 'assistant', id, blocks: [], startedAt: 1, lastUuid: `uuid-${id}` }
}

describe('shell input', () => {
  it('is a line that starts with ! and has a command', () => {
    expect(isShellInput('!git status')).toBe(true)
    expect(isShellInput('  ! ls -la ')).toBe(true)
    expect(isShellInput('!')).toBe(false)
    expect(isShellInput('! ')).toBe(false)
    expect(isShellInput('why does !important fail?')).toBe(false)
  })

  it('puts the composer in shell mode as soon as ! is typed', () => {
    expect(inShellMode('!')).toBe(true)
    expect(inShellMode(' !npm')).toBe(true)
    expect(inShellMode('npm !')).toBe(false)
  })

  it('takes the command without the !', () => {
    expect(shellCommandOf('  !  npm test -- --run ')).toBe('npm test -- --run')
  })
})

describe('shellRunOf', () => {
  it('maps the exit code and how the run ended', () => {
    expect(shellRunOf(RESULT)).toEqual({
      status: 'done',
      exitCode: 0,
      output: 'ok',
      durationMs: 12,
    })
    expect(shellRunOf({ ...RESULT, exitCode: 2, output: '' }).status).toBe('failed')
    expect(shellRunOf({ ...RESULT, exitCode: null, timedOut: true }).status).toBe('timedOut')
    expect(shellRunOf({ ...RESULT, exitCode: null, cancelled: true }).status).toBe('cancelled')
    expect(shellRunOf({ ...RESULT, truncated: true }).truncated).toBe(true)
  })

  it('reads a run saved as running as stopped once nothing runs', () => {
    expect(settledStatus({ status: 'running' }, true)).toBe('running')
    expect(settledStatus({ status: 'running' }, false)).toBe('cancelled')
    expect(settledStatus({ status: 'done' }, false)).toBe('done')
  })
})

describe('shell runs in the conversation', () => {
  const messages: ChatMessage[] = [
    prompt('u1', 'hello'),
    reply('a1'),
    run('s1', '!git status'),
    run('s2', '!npm test', 'FAIL', 1),
    prompt('u2', 'fix the test'),
    reply('a2'),
  ]

  it('finds the runs typed since the last agent turn', () => {
    expect(shellRunsBefore(messages, 'u2').map((item) => item.id)).toEqual(['s1', 's2'])
    expect(shellRunsBefore(messages)).toEqual([])
    expect(shellRunsBefore(messages.slice(0, 4)).map((item) => item.id)).toEqual(['s1', 's2'])
  })

  it('skips shell runs when looking for what the agent saw before a prompt', () => {
    expect(agentMessageBefore(messages, 4)?.id).toBe('a1')
    expect(agentMessageBefore([run('s0', '!ls'), prompt('u1', 'hi')], 1)).toBeUndefined()
  })
})

describe('withShellContext', () => {
  it('leaves a prompt with no runs before it alone', () => {
    expect(withShellContext('hi', [])).toBe('hi')
  })

  it('puts each command, its output and exit code before the prompt', () => {
    const text = withShellContext('fix it', [run('s1', '!npm test', 'FAIL a.test.ts', 1)])
    expect(text).toBe(
      'Before this message I ran these commands in this folder:\n\n' +
        '```\n$ npm test\nFAIL a.test.ts\n```\n(exit code 1)\n\n---\n\nfix it',
    )
  })

  it('carries only the last runs and the end of a long output', () => {
    const runs = Array.from({ length: 7 }, (_, index) =>
      run(`s${index}`, `!echo ${index}`, index === 6 ? `${'x'.repeat(9000)}END` : 'ok'),
    )
    const text = withShellContext('go', runs)
    expect(text).toContain('I ran 7 commands in this folder; the last 5:')
    expect(text).not.toContain('$ echo 1\n')
    expect(text).toContain('$ echo 2')
    expect(text).toContain('END')
    expect(text).toContain('earlier output cut')
    expect(text.length).toBeLessThan(9000 + 1000)
  })

  it('uses a longer fence when the output has backticks', () => {
    const text = shellRunText(run('s1', '!cat README.md', 'see ```js\ncode\n```'))
    expect(text.startsWith('````\n$ cat README.md')).toBe(true)
  })

  it('says how a stopped or failed run ended', () => {
    const stopped: ChatShellMessage = { ...run('s1', '!sleep 9'), shell: { status: 'cancelled' } }
    expect(shellRunText(stopped)).toBe('```\n$ sleep 9\n```\n(stopped by the user)')
    const missing: ChatShellMessage = {
      ...run('s2', '!ls'),
      shell: { status: 'failed', error: 'directory_not_found' },
    }
    expect(shellRunText(missing)).toContain('(could not run: directory_not_found)')
  })
})

describe('userMessageText', () => {
  it('keeps a prompt as typed and adds the output to a shell run', () => {
    expect(userMessageText({ role: 'user', id: 'u', text: 'hi', at: 1 })).toBe('hi')
    expect(userMessageText(run('s', '!pwd', '/repo'))).toBe('```\n$ pwd\n/repo\n```\n(exit code 0)')
  })
})
