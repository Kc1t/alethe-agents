import { describe, expect, it } from 'vitest'

import type { MenuOption, SlashCommand } from './ChatComposer'
import { agentSlashCommands, findCommand, matchCommands, matchOptions } from './slashCommands'

const commands: SlashCommand[] = [
  { name: 'clear', aliases: ['reset'], description: 'New conversation' },
  { name: 'model', description: 'Switch model' },
  { name: 'permissions', aliases: ['approvals', 'mode'], description: 'Permission mode' },
  { name: 'review', description: 'Review a PR' },
]

const models: MenuOption[] = [
  { value: 'claude-opus-5-5', label: 'Opus 5.5', description: 'Most capable' },
  { value: 'claude-sonnet-5-5', label: 'Sonnet 5.5', description: 'Fast and capable' },
]

describe('slash commands', () => {
  it('ranks names and aliases that start with the query before ones that contain it', () => {
    expect(matchCommands(commands, 're').map((command) => command.name)).toEqual([
      'clear',
      'review',
    ])
    expect(matchCommands(commands, 'ode').map((command) => command.name)).toEqual([
      'model',
      'permissions',
    ])
  })

  it('finds a command by its name or an alias, ignoring case', () => {
    expect(findCommand(commands, 'RESET')?.name).toBe('clear')
    expect(findCommand(commands, 'approvals')?.name).toBe('permissions')
    expect(findCommand(commands, 'nope')).toBeUndefined()
  })

  it('filters argument options by value, label or description', () => {
    expect(matchOptions(models, 'sonnet').map((option) => option.value)).toEqual([
      'claude-sonnet-5-5',
    ])
    expect(matchOptions(models, 'capable')).toHaveLength(2)
    expect(matchOptions(models, '  ')).toHaveLength(2)
  })

  const label = (description: string) => `${description} (terminal)`
  const agent = ['review', 'reload-plugins', 'doctor', 'diff', '_internal'].map((name) => ({
    name,
    description: name,
  }))

  it('drops terminal-only commands when no terminal can run them', () => {
    expect(
      agentSlashCommands(agent, new Set(['reload-plugins']), null, label).map((c) => c.name),
    ).toEqual(['review'])
  })

  it('runs terminal-only commands in a terminal, moving the session for conversation ones', () => {
    const calls: [string, boolean][] = []
    const commands = agentSlashCommands(
      agent,
      new Set(['reload-plugins']),
      (input, withSession) => calls.push([input, withSession]),
      label,
    )
    expect(commands.map((c) => c.name)).toEqual(['review', 'doctor', 'diff'])
    expect(commands[0].run).toBeUndefined()
    expect(commands[1].description).toBe('doctor (terminal)')
    commands[1].run?.('')
    commands[2].run?.(' HEAD~1 ')
    expect(calls).toEqual([
      ['/doctor', false],
      ['/diff HEAD~1', true],
    ])
  })
})
