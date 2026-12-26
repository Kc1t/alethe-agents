import { afterEach, describe, expect, it } from 'vitest'

import {
  CHOICE_PROMPT_TAIL_CHARS,
  forgetPtyChoicePrompt,
  ptyAwaitingChoice,
  recordPtyChoicePromptOutput,
} from './ptyChoicePrompt'
import { forgetPty } from './ptyForgetters'

const CLAUDE_PERMISSION_MENU = [
  '\x1b[2K\x1b[1A\x1b[2K\x1b[G',
  '\x1b[1mDo you want to proceed?\x1b[22m\r\n',
  '\x1b[36m❯ 1. Yes\x1b[39m\r\n',
  "  2. Yes, and don't ask again this session\r\n",
  '  3. No, and tell Claude what to do differently (esc)\r\n',
].join('')

describe('ptyChoicePrompt', () => {
  afterEach(() => {
    forgetPtyChoicePrompt('pty-1')
  })

  it('spots a permission menu drawn with terminal controls', () => {
    recordPtyChoicePromptOutput('pty-1', 'Running the tests…\r\n')
    recordPtyChoicePromptOutput('pty-1', CLAUDE_PERMISSION_MENU)

    expect(ptyAwaitingChoice('pty-1')).toBe(true)
  })

  it('spots a menu split across chunks', () => {
    const half = Math.floor(CLAUDE_PERMISSION_MENU.length / 2)
    recordPtyChoicePromptOutput('pty-1', CLAUDE_PERMISSION_MENU.slice(0, half))
    recordPtyChoicePromptOutput('pty-1', CLAUDE_PERMISSION_MENU.slice(half))

    expect(ptyAwaitingChoice('pty-1')).toBe(true)
  })

  it('clears once enough later output pushes the menu out', () => {
    recordPtyChoicePromptOutput('pty-1', CLAUDE_PERMISSION_MENU)
    recordPtyChoicePromptOutput('pty-1', `${'x'.repeat(CHOICE_PROMPT_TAIL_CHARS)}\r\n> `)

    expect(ptyAwaitingChoice('pty-1')).toBe(false)
  })

  it('reports plain output as not waiting', () => {
    recordPtyChoicePromptOutput('pty-1', 'Done. 3 files changed.\r\n> ')

    expect(ptyAwaitingChoice('pty-1')).toBe(false)
  })

  it('forgets a PTY that is closed', () => {
    recordPtyChoicePromptOutput('pty-1', CLAUDE_PERMISSION_MENU)
    forgetPty('pty-1')

    expect(ptyAwaitingChoice('pty-1')).toBe(false)
  })
})
