import type { ClaudeCatalogCommand } from '../../lib/tauri'
import type { MenuOption, SlashCommand } from './ChatComposer'

export { inShellMode } from '../../lib/chat/chatShell'

// Claude Code answers these with "isn't available in this environment" when run headless
export const TERMINAL_ONLY_COMMANDS = new Set([
  'doctor',
  'color',
  'focus',
  'exit',
  'status',
  'logout',
  'memory',
  'hooks',
  'theme',
  'terminal-setup',
  'ide',
  'release-notes',
  'privacy-settings',
  'diff',
  'copy',
  'branch',
  'btw',
  'plugin',
  'tasks',
  'bashes',
  'feedback',
  'statusline',
  'vim',
])

/** Claude's own commands for the chat menu, minus the ones the chat answers itself. */
export function agentSlashCommands(
  commands: ClaudeCatalogCommand[],
  localNames: ReadonlySet<string>,
): SlashCommand[] {
  return commands
    .filter(
      (command) =>
        !TERMINAL_ONLY_COMMANDS.has(command.name) &&
        !localNames.has(command.name) &&
        !command.name.startsWith('_'),
    )
    .map((command) => ({
      name: command.name,
      description: command.description,
      hint: command.argumentHint || undefined,
    }))
}

function commandNames(command: SlashCommand): string[] {
  return [command.name, ...(command.aliases ?? [])].map((name) => name.toLowerCase())
}

export function matchCommands(commands: SlashCommand[], query: string): SlashCommand[] {
  const needle = query.toLowerCase()
  const starts = commands.filter((command) =>
    commandNames(command).some((name) => name.startsWith(needle)),
  )
  const contains = commands.filter(
    (command) =>
      !starts.includes(command) && commandNames(command).some((name) => name.includes(needle)),
  )
  return [...starts, ...contains]
}

export function findCommand(commands: SlashCommand[], name: string): SlashCommand | undefined {
  const needle = name.toLowerCase()
  return commands.find((command) => commandNames(command).includes(needle))
}

export function matchOptions(options: MenuOption[], query: string): MenuOption[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return options
  return options.filter((option) =>
    [option.value, option.label, option.description].some((field) =>
      field.toLowerCase().includes(needle),
    ),
  )
}
