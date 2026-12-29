import { modelLabel } from '../../lib/chat/chatStream'
import type { MessageKey, useT } from '../../lib/i18n'
import type { ChatModelInfo, ClaudeCatalog, CodexModelOption } from '../../lib/tauri'
import type { ChatAgent, ChatPermissionMode } from '../../lib/types'
import type { MenuOption } from './ChatComposer'

type T = ReturnType<typeof useT>

const AGENT_NAMES: Record<ChatAgent, MessageKey> = {
  claude: 'chatMode.agent.claude',
  codex: 'chatMode.agent.codex',
  opencode: 'chatMode.agent.opencode',
}

export function agentName(t: T, agent: ChatAgent): string {
  return t(AGENT_NAMES[agent])
}

export type ChatModelLists = {
  claudeModels: ChatModelInfo[] | null
  codexModels: CodexModelOption[] | null
  openCodeModels: ChatModelInfo[] | null
}

function openCodeModelOptions(t: T, models: ChatModelInfo[] | null): MenuOption[] {
  return [
    {
      value: '',
      label: t('chatMode.model.opencodeDefault'),
      description: t('chatMode.model.opencodeDefaultHint'),
    },
    ...(models ?? []).map(({ id, name }) => ({ value: id, label: name, description: id })),
  ]
}

export function modelOptions(
  t: T,
  agent: ChatAgent,
  { claudeModels, codexModels, openCodeModels }: ChatModelLists,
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
      : agent === 'opencode'
        ? openCodeModelOptions(t, openCodeModels)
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
    {
      value: 'opencode',
      label: agentName(t, 'opencode'),
      description: t('chatMode.agent.opencodeHint'),
    },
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
const FALLBACK_EFFORTS = {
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
  openCodeEfforts: Record<string, string[]> = {},
): string[] {
  // Known only once a session has been open on the model
  if (agent === 'opencode') return openCodeEfforts[model] ?? []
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

const ACCEPT_EDITS_HINTS: Record<ChatAgent, MessageKey> = {
  claude: 'chatMode.mode.acceptEditsHint',
  codex: 'chatMode.mode.acceptEditsCodexHint',
  opencode: 'chatMode.mode.acceptEditsOpencodeHint',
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
      description: t(ACCEPT_EDITS_HINTS[agent]),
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
