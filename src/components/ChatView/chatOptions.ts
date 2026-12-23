import type { AntigravityModel } from '../../lib/chat/antigravityModels'
import { CHAT_AGENTS } from '../../lib/chat/chatAgents'
import { modelLabel } from '../../lib/chat/chatStream'
import type { MessageKey, useT } from '../../lib/i18n'
import type { ChatModelInfo, ClaudeCatalog, CodexModelOption } from '../../lib/tauri'
import type { ChatAgent, ChatPermissionMode } from '../../lib/types'
import type { MenuOption } from './ChatComposer'

type T = ReturnType<typeof useT>

const AGENT_TEXT: Record<ChatAgent, { name: MessageKey; hint: MessageKey }> = {
  claude: { name: 'chatMode.agent.claude', hint: 'chatMode.agent.claudeHint' },
  codex: { name: 'chatMode.agent.codex', hint: 'chatMode.agent.codexHint' },
  antigravity: { name: 'chatMode.agent.antigravity', hint: 'chatMode.agent.antigravityHint' },
}

export function agentName(t: T, agent: ChatAgent): string {
  return t(AGENT_TEXT[agent].name)
}

export function modelOptions(
  t: T,
  agent: ChatAgent,
  claudeModels: ChatModelInfo[] | null,
  codexModels: CodexModelOption[] | null,
  antigravityModels: AntigravityModel[] | null,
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
            description:
              agent === 'codex'
                ? t('chatMode.model.codexDefaultHint')
                : t('chatMode.model.antigravityDefaultHint'),
          },
          ...(agent === 'codex'
            ? (codexModels ?? []).map((model) => ({
                value: model.model,
                label: model.name,
                description: model.model,
              }))
            : (antigravityModels ?? []).map((model) => ({
                value: model.id,
                label: model.name,
                description: model.id,
              }))),
        ]
  if (current && !options.some((option) => option.value === current)) {
    options.push({ value: current, label: modelLabel(current) || current, description: current })
  }
  return options
}

export function agentOptions(t: T): MenuOption[] {
  return CHAT_AGENTS.map((agent) => ({
    value: agent,
    label: agentName(t, agent),
    description: t(AGENT_TEXT[agent].hint),
  }))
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
  antigravity: ['low', 'medium', 'high', 'xhigh'],
}

function bareModel(model: string | undefined): string {
  return (model ?? '').replace(/\[.*\]$/, '').toLowerCase()
}

export function effortLevels(
  agent: ChatAgent,
  model: string,
  catalog: ClaudeCatalog | null,
  codexModels: CodexModelOption[] | null,
  antigravityModels: AntigravityModel[] | null,
): string[] {
  if (agent === 'antigravity') {
    const match = antigravityModels?.find((option) => option.id === model)
    return match ? match.efforts : FALLBACK_EFFORTS.antigravity
  }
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

const MODE_HINTS: Record<ChatAgent, Record<ChatPermissionMode, MessageKey>> = {
  claude: {
    default: 'chatMode.mode.askHint',
    acceptEdits: 'chatMode.mode.acceptEditsHint',
    plan: 'chatMode.mode.planHint',
    bypassPermissions: 'chatMode.mode.bypassHint',
  },
  codex: {
    default: 'chatMode.mode.askCodexHint',
    acceptEdits: 'chatMode.mode.acceptEditsCodexHint',
    plan: 'chatMode.mode.planCodexHint',
    bypassPermissions: 'chatMode.mode.bypassCodexHint',
  },
  antigravity: {
    default: 'chatMode.mode.askAntigravityHint',
    acceptEdits: 'chatMode.mode.acceptEditsAntigravityHint',
    plan: 'chatMode.mode.planHint',
    bypassPermissions: 'chatMode.mode.bypassHint',
  },
}

export function modeHint(t: T, agent: ChatAgent, mode: ChatPermissionMode): string {
  return t(MODE_HINTS[agent][mode])
}

export function modeOptions(t: T, agent: ChatAgent): MenuOption[] {
  const labels: [ChatPermissionMode, MessageKey][] = [
    ['default', 'chatMode.mode.ask'],
    ['acceptEdits', 'chatMode.mode.acceptEdits'],
    ['plan', 'chatMode.mode.plan'],
    ['bypassPermissions', 'chatMode.mode.bypass'],
  ]
  return labels.map(([value, label]) => ({
    value,
    label: t(label),
    description: modeHint(t, agent, value),
  }))
}
