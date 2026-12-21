import { create } from 'zustand'

import { modelLabel } from '../../lib/chat/chatStream'
import type { TFunction } from '../../lib/i18n'
import type { PluginStorage } from '../../lib/plugins'

export type SuggestAgent = 'claude' | 'codex'

export type CommitSuggestSettings = {
  agent: SuggestAgent
  model: string
  effort: string
}

const STORAGE_KEY = 'commitSuggest'

export const DEFAULT_SUGGEST_SETTINGS: CommitSuggestSettings = {
  agent: 'claude',
  model: 'haiku',
  effort: '',
}

export const SUGGEST_DEFAULT_MODEL: Record<SuggestAgent, string> = {
  claude: 'haiku',
  codex: '',
}

export const SUGGEST_EFFORTS = ['', 'low', 'medium', 'high'] as const

type SettingsState = {
  settings: CommitSuggestSettings
  update: (patch: Partial<CommitSuggestSettings>) => void
}

let storage: PluginStorage | null = null

function readSettings(value: unknown): CommitSuggestSettings {
  if (!value || typeof value !== 'object') return DEFAULT_SUGGEST_SETTINGS
  const record = value as Record<string, unknown>
  const agent: SuggestAgent = record.agent === 'codex' ? 'codex' : 'claude'
  return {
    agent,
    model: typeof record.model === 'string' ? record.model : SUGGEST_DEFAULT_MODEL[agent],
    effort: typeof record.effort === 'string' ? record.effort : '',
  }
}

export const useCommitSuggestSettings = create<SettingsState>((set, get) => ({
  settings: DEFAULT_SUGGEST_SETTINGS,
  update: (patch) => {
    const settings = { ...get().settings, ...patch }
    set({ settings })
    void storage?.set(STORAGE_KEY, settings)
  },
}))

export function loadCommitSuggestSettings(pluginStorage: PluginStorage): void {
  storage = pluginStorage
  void pluginStorage
    .get<unknown>(STORAGE_KEY, null)
    .then((value) => useCommitSuggestSettings.setState({ settings: readSettings(value) }))
    .catch(() => undefined)
}

export function suggestEngineLabel(t: TFunction, agent: SuggestAgent, model: string): string {
  const name = t(`chatMode.agent.${agent}`)
  return model ? `${name} · ${modelLabel(model) || model}` : name
}
