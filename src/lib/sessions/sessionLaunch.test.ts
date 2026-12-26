import { describe, expect, it } from 'vitest'

import { buildAgentLaunch } from './sessionLaunch'

describe('buildAgentLaunch', () => {
  it('new Claude panes receive distinct deterministic session ids', () => {
    const ids = ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222']
    const first = buildAgentLaunch(
      'claude',
      ['--dangerously-skip-permissions'],
      undefined,
      () => ids[0],
    )
    const second = buildAgentLaunch(
      'claude',
      ['--dangerously-skip-permissions'],
      undefined,
      () => ids[1],
    )

    expect(first.sessionId).not.toBe(second.sessionId)
    expect(first.args).toEqual(['--session-id', ids[0], '--dangerously-skip-permissions'])
    expect(second.args).toEqual(['--session-id', ids[1], '--dangerously-skip-permissions'])
  })

  it('hands Claude the folder with its command joined to the flag, before a prompt', () => {
    const launch = buildAgentLaunch(
      'claude',
      ['fix the login'],
      'pane-session',
      undefined,
      ['orchestrator.json'],
      'hooks.json',
      'C:/Alethe/claude-commands',
    )

    expect(launch.args).toEqual([
      '--resume',
      'pane-session',
      '--mcp-config',
      'orchestrator.json',
      '--settings',
      'hooks.json',
      '--add-dir=C:/Alethe/claude-commands',
      'fix the login',
    ])
  })

  it('Claude resumes only the session assigned to its pane', () => {
    const launch = buildAgentLaunch(
      'claude',
      ['--continue', '--resume', 'stale', '--session-id', 'stale-too', '--model', 'sonnet'],
      'pane-session',
    )

    expect(launch.args).toEqual(['--resume', 'pane-session', '--model', 'sonnet'])
    expect(launch.createdSession).toBe(false)
  })

  it('Codex without a known id starts a new chat instead of resuming last', () => {
    const launch = buildAgentLaunch('codex', ['resume', '--last', '--search'])
    expect(launch.args).toEqual(['--search'])
  })

  it('Codex and OpenCode use their pane-specific resume syntax', () => {
    expect(buildAgentLaunch('codex', ['resume', 'old', '--search'], 'codex-pane').args).toEqual([
      'resume',
      'codex-pane',
      '--search',
    ])
    expect(
      buildAgentLaunch('opencode', ['--continue', '--session', 'old', '--model', 'x'], 'open-pane')
        .args,
    ).toEqual(['--session', 'open-pane', '--model', 'x'])
  })

  it('Cursor resumes the chat its pane owns and drops every stale resume flag', () => {
    expect(
      buildAgentLaunch(
        'cursor',
        ['--continue', '--resume', 'old', '--resume=older', '--force'],
        'cursor-chat',
      ).args,
    ).toEqual(['--resume', 'cursor-chat', '--force'])
  })

  it('Cursor without a chat id starts fresh instead of continuing the last one', () => {
    const launch = buildAgentLaunch('cursor', ['--continue', '--force'])
    expect(launch.args).toEqual(['--force'])
    expect(launch.sessionId).toBeUndefined()
  })

  it('Antigravity keeps agy flags and uses its pane-specific conversation', () => {
    expect(
      buildAgentLaunch(
        'antigravity',
        ['--continue', '--conversation', 'old', '--dangerously-skip-permissions'],
        'agy-pane',
      ).args,
    ).toEqual(['--conversation', 'agy-pane', '--dangerously-skip-permissions'])
  })

  it('Grok Build resumes by --resume when a pane session id is known', () => {
    expect(
      buildAgentLaunch('grok', ['--continue', '--resume', 'old', '--yolo'], 'grok-pane').args,
    ).toEqual(['--resume', 'grok-pane', '--yolo'])
  })

  it('Grok Build without a session id starts fresh instead of continuing last', () => {
    const launch = buildAgentLaunch('grok', ['--continue', '--yolo'])
    expect(launch.args).toEqual(['--yolo'])
    expect(launch.sessionId).toBeUndefined()
  })

  it('Codewhale uses the resume subcommand like Codex', () => {
    expect(
      buildAgentLaunch('codewhale', ['resume', 'old', '--model', 'auto'], 'whale-pane').args,
    ).toEqual(['resume', 'whale-pane', '--model', 'auto'])
  })

  it('Codewhale without a session id drops stale resume/continue flags', () => {
    const launch = buildAgentLaunch('codewhale', ['--continue', '--resume', 'stale'])
    expect(launch.args).toEqual([])
    expect(launch.sessionId).toBeUndefined()
  })
})
