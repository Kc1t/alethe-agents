import { describe, expect, it } from 'vitest'

import { type AgentExit, agentExitAction, agentExitNotice, EARLY_EXIT_MS } from './agentExit'

const exit = (overrides: Partial<AgentExit> = {}): AgentExit => ({
  command: 'claude',
  resumable: true,
  elapsedMs: 500,
  usedResume: true,
  alreadyRetried: false,
  launcherResolved: true,
  code: 1,
  ...overrides,
})

describe('agentExitAction', () => {
  it('keeps the conversation when the CLI was not found', () => {
    expect(agentExitAction(exit({ launcherResolved: false }))).toBe('cliMissing')
    expect(agentExitAction(exit({ code: 127 }))).toBe('cliMissing')
    expect(agentExitAction(exit({ code: 127, usedResume: false }))).toBe('cliMissing')
  })

  it('does not call a CLI missing after it ran for a while', () => {
    const late = { elapsedMs: EARLY_EXIT_MS * 10 }
    expect(agentExitAction(exit({ ...late, launcherResolved: false }))).toBe('exited')
    expect(agentExitAction(exit({ ...late, code: 127 }))).toBe('exited')
  })

  it('retries a resumed agent that quit at once, only once', () => {
    expect(agentExitAction(exit())).toBe('retryFresh')
    expect(agentExitAction(exit({ alreadyRetried: true }))).toBe('exitedImmediately')
    expect(agentExitAction(exit({ usedResume: false }))).toBe('exitedImmediately')
  })

  it('treats a late or non-agent exit as ordinary', () => {
    expect(agentExitAction(exit({ elapsedMs: EARLY_EXIT_MS }))).toBe('exited')
    expect(agentExitAction(exit({ resumable: false, command: 'aider' }))).toBe('exited')
  })

  it('never calls a plain shell missing', () => {
    expect(agentExitAction(exit({ command: undefined, resumable: false, code: 127 }))).toBe(
      'exited',
    )
    expect(
      agentExitAction(exit({ command: 'shell', resumable: false, launcherResolved: false })),
    ).toBe('exited')
  })

  it('keeps the old behaviour when the backend does not report the launcher', () => {
    expect(agentExitAction(exit({ launcherResolved: undefined }))).toBe('retryFresh')
  })
})

describe('agentExitNotice', () => {
  it('names the missing CLI', () => {
    expect(agentExitNotice('cliMissing', 'claude', 127, 'en')).toContain(
      'claude was not found. Check that it is installed and on PATH',
    )
  })

  it('writes nothing for an ordinary exit', () => {
    expect(agentExitNotice('exited', 'claude', 0, 'en')).toBeNull()
  })

  it('shows the exit code of an immediate exit', () => {
    expect(agentExitNotice('exitedImmediately', 'codex', 2, 'en')).toContain('(code 2)')
  })
})
