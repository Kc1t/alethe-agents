import { agentLabel } from '../../../lib/agents/agentProviders'
import { themeLabel } from '../../../lib/appearance/themes'
import type { TFunction } from '../../../lib/i18n'
import { type ImportedSettings, settingsFrom } from '../../../lib/onboarding/otherAppSettings'
import type { AppSetup } from '../../../lib/tauri'

const NAMES_SHOWN = 6
const SEPARATOR = ' · '

function projectNames({ projects }: AppSetup): string {
  const names = projects.slice(0, NAMES_SHOWN).map((project) => project.name)
  const more = projects.length - names.length
  return names.join(', ') + (more > 0 ? ` +${more}` : '')
}

function lookName(t: TFunction, look: NonNullable<ImportedSettings['look']>): string {
  return look.mode === 'system' ? t('prefs.themeModeSystem') : themeLabel(t, look.themes[look.mode])
}

function terminalText(t: TFunction, { terminalTheme, terminalFont }: ImportedSettings): string {
  return [terminalTheme ? themeLabel(t, terminalTheme) : '', terminalFont ?? '']
    .filter(Boolean)
    .join(', ')
}

export function settingsText(t: TFunction, imported: ImportedSettings): string {
  const { look, agent } = imported
  const terminal = terminalText(t, imported)
  return [
    look ? t('onboarding.setup.importTheme', { name: lookName(t, look) }) : '',
    terminal ? t('onboarding.setup.importTerminal', { name: terminal }) : '',
    agent ? t('onboarding.setup.importAgent', { name: agentLabel(agent) }) : '',
  ]
    .filter(Boolean)
    .join(SEPARATOR)
}

export type SetupItem = { name: string; value: string }

export function setupItems(t: TFunction, setup: AppSetup): SetupItem[] {
  const imported = settingsFrom(setup)
  const { look, agent } = imported
  const shortcuts = setup.settings.customShortcuts
  return [
    { name: t('onboarding.import.projects'), value: projectNames(setup) },
    { name: t('onboarding.import.theme'), value: look ? lookName(t, look) : '' },
    { name: t('onboarding.import.terminal'), value: terminalText(t, imported) },
    { name: t('onboarding.import.agent'), value: agent ? agentLabel(agent) : '' },
    {
      name: t('onboarding.import.shortcuts'),
      value: shortcuts > 0 ? t('onboarding.import.shortcutsLater', { count: shortcuts }) : '',
    },
  ].filter(({ value }) => value)
}
