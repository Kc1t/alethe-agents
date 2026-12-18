import { modelLabel } from '../../lib/chat/chatStream'
import type { MessageKey, useT } from '../../lib/i18n'
import type { ChatModelInfo, ClaudeCatalog, CodexModelOption } from '../../lib/tauri'
import type { ChatAgent, ChatPermissionMode } from '../../lib/types'
import type { MenuOption } from './ChatComposer'

type T = ReturnType<typeof useT>

export function agentName(t: T, agent: ChatAgent): string {
  return agent === 'codex' ? t('chatMode.agent.codex') : t('chatMode.agent.claude')
}

export function modelOptions(
  t: T,
  agent: ChatAgent,
  claudeModels: ChatModelInfo[] | null,
  codexModels: CodexModelOption[] | null,
  current: string,
): MenuOption[] {
  const options: MenuOption[] =
    agent === 'claude'
      ? claudeModels && claudeModels.length > 0
        ? claudeModels.map((model) => ({
            value: model.id,
            label: model.name.replace(/^Claude\s+/, ''),
            description: model.id,
          }))
        : [
            {
              value: 'opus',
              label: t('chatMode.model.opus'),
              description: t('chatMode.model.opusHint'),
            },
            {
              value: 'sonnet',
              label: t('chatMode.model.sonnet'),
              description: t('chatMode.model.sonnetHint'),
            },
            {
              value: 'haiku',
              label: t('chatMode.model.haiku'),
              description: t('chatMode.model.haikuHint'),
            },
          ]
      : [
          {
            value: '',
            label: t('chatMode.model.codexDefault'),
            description: t('chatMode.model.codexDefaultHint'),
          },
          ...(codexModels ?? []).map((model) => ({
            value: model.model,
            label: model.name,
            description: model.model,
          })),
        ]
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: modelLabel(current) || current, description: current })
  }
  return options
}

export function agentOptions(t: T): MenuOption[] {
  return [
    { value: 'claude', label: agentName(t, 'claude'), description: t('chatMode.agent.claudeHint') },
    { value: 'codex', label: agentName(t, 'codex'), description: t('chatMode.agent.codexHint') },
  ]
}

const EFFORT_LABELS: Record<string, MessageKey> = {
  none: 'chatMode.effort.none',
  minimal: 'chatMode.effort.minimal',
  low: 'chatMode.effort.low',
  medium: 'chatMode.effort.medium',
  high: 'chatMode.effort.high',
  xhigh: 'chatMode.effort.xhigh',
  max: 'chatMode.effort.max',
}

export function effortLabel(t: T, level: string): string {
  const key = EFFORT_LABELS[level]
  return key ? t(key) : level
}

// Used until the CLI lists its models, or when it lists none matching the chat's model
const FALLBACK_EFFORTS: Record<ChatAgent, string[]> = {
  claude: ['low', 'medium', 'high', 'xhigh', 'max'],
  codex: ['low', 'medium', 'high'],
}

function bareModel(model: string | undefined): string {
  return (model ?? '').replace(/\[.*\]$/, '').toLowerCase()
}

export function effortLevels(
  agent: ChatAgent,
  model: string,
  catalog: ClaudeCatalog | null,
  codexModels: CodexModelOption[] | null,
): string[] {
  if (agent === 'codex') {
    const match = codexModels?.find((option) => option.model === model)
    return match ? match.efforts : FALLBACK_EFFORTS.codex
  }
  const wanted = bareModel(model)
  const match = catalog?.models.find(
    (option) => bareModel(option.value) === wanted || bareModel(option.resolvedModel) === wanted,
  )
  return match ? (match.supportedEffortLevels ?? []) : FALLBACK_EFFORTS.claude
}

export function effortOptions(t: T, levels: string[]): MenuOption[] {
  return [
    {
      value: '',
      label: t('chatMode.effort.default'),
      description: t('chatMode.effort.defaultHint'),
    },
    ...levels.map((level) => ({ value: level, label: effortLabel(t, level), description: '' })),
  ]
}

export function startPermissionMode(
  fullAccess: boolean,
  draft: ChatPermissionMode,
): ChatPermissionMode {
  if (fullAccess) return 'bypassPermissions'
  return draft === 'bypassPermissions' ? 'default' : draft
}

export function modeOptions(t: T, agent: ChatAgent): MenuOption[] {
  const codex = agent === 'codex'
  return [
    {
      value: 'default',
      label: t('chatMode.mode.ask'),
      description: codex ? t('chatMode.mode.askCodexHint') : t('chatMode.mode.askHint'),
    },
    {
      value: 'acceptEdits',
      label: t('chatMode.mode.acceptEdits'),
      description: codex
        ? t('chatMode.mode.acceptEditsCodexHint')
        : t('chatMode.mode.acceptEditsHint'),
    },
    {
      value: 'plan',
      label: t('chatMode.mode.plan'),
      description: codex ? t('chatMode.mode.planCodexHint') : t('chatMode.mode.planHint'),
    },
    {
      value: 'bypassPermissions',
      label: t('chatMode.mode.bypass'),
      description: codex ? t('chatMode.mode.bypassCodexHint') : t('chatMode.mode.bypassHint'),
    },
  ]
}
