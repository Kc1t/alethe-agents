import { create } from 'zustand'

import type { TFunction } from '../../lib/i18n'
import type { PluginStorage } from '../../lib/plugins'
import { type CodexModelOption, orchestratorCodexModels } from '../../lib/tauri'

export type SuggestAgent = 'claude' | 'codex'

export type SuggestEngine = {
  agent: SuggestAgent
  model: string
  effort: string
}

const STORAGE_KEY = 'commitSuggest'
const CLAUDE_CHEAPEST = { model: 'haiku', label: 'Haiku', effort: '' } as const
const CODEX_EFFORT = 'low'

type SettingsState = {
  agent: SuggestAgent
  codexModel: CodexModelOption | null
  pick: (agent: SuggestAgent) => void
}

let storage: PluginStorage | null = null
let codexLookup: Promise<void> | null = null

// The Codex list has no prices; its mini model is the cheap one, otherwise the CLI default
export function cheapestCodexModel(models: readonly CodexModelOption[]): CodexModelOption | null {
  const minis = models.filter((model) => /mini/i.test(model.model))
  return minis.sort((a, b) => a.model.length - b.model.length)[0] ?? null
}

export const useCommitSuggestSettings = create<SettingsState>((set) => ({
  agent: 'claude',
  codexModel: null,
  pick: (agent) => {
    set({ agent })
    void storage?.set(STORAGE_KEY, { agent })
    if (agent === 'codex') void findCodexModel()
  },
}))

export function findCodexModel(): Promise<void> {
  codexLookup ??= orchestratorCodexModels()
    .then((models) => useCommitSuggestSettings.setState({ codexModel: cheapestCodexModel(models) }))
    .catch(() => undefined)
  return codexLookup
}

export function loadCommitSuggestSettings(pluginStorage: PluginStorage): void {
  storage = pluginStorage
  void pluginStorage
    .get<unknown>(STORAGE_KEY, null)
    .then((value) => {
      const agent: SuggestAgent =
        value && typeof value === 'object' && (value as { agent?: unknown }).agent === 'codex'
          ? 'codex'
          : 'claude'
      useCommitSuggestSettings.setState({ agent })
      if (agent === 'codex') void findCodexModel()
    })
    .catch(() => undefined)
}

export async function suggestEngine(agent: SuggestAgent): Promise<SuggestEngine> {
  if (agent === 'claude')
    return { agent, model: CLAUDE_CHEAPEST.model, effort: CLAUDE_CHEAPEST.effort }
  await findCodexModel()
  return {
    agent,
    model: useCommitSuggestSettings.getState().codexModel?.model ?? '',
    effort: CODEX_EFFORT,
  }
}

export function suggestModelLabel(
  t: TFunction,
  agent: SuggestAgent,
  codexModel: CodexModelOption | null,
): string {
  if (agent === 'claude') return CLAUDE_CHEAPEST.label
  return codexModel ? codexModel.name || codexModel.model : t('git.suggest.codexDefault')
}

export function suggestEngineLabel(
  t: TFunction,
  agent: SuggestAgent,
  codexModel: CodexModelOption | null,
): string {
  return `${t(`chatMode.agent.${agent}`)} · ${suggestModelLabel(t, agent, codexModel)}`
}
