import type { MenuOption, SlashCommand } from './ChatComposer'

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
