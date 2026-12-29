import type { Dispatch, SetStateAction } from 'react'

import type { ChatLive } from '../../lib/chat/chatStream'
import type { TFunction } from '../../lib/i18n'
import { openQuickShell } from '../../lib/sessions/quickSessions'
import { openInFileExplorer, openInVscode } from '../../lib/tauri'
import type { ChatAgent, ChatConversation, ChatPermissionMode } from '../../lib/types'
import type { ChatPaneKey } from '../../stores/chatStore'
import type { ChatState } from '../../stores/chatStore.types'
import { useProjectsStore } from '../../stores/projectsStore'
import type { useUiStore } from '../../stores/uiStore'
import type { MenuOption, SlashCommand } from './ChatComposer'
import { agentName } from './chatOptions'
import { quickShellTarget } from './chatPane.helpers'
import { reloadPluginsCommand } from './reloadPluginsCommand'
import { agentSlashCommands, matchOptions, type TerminalRunner } from './slashCommands'
import type { ChatPaneActions, ChatPaneState } from './useChatPaneStore'

const PARAGRAPH_BREAK = '\n\n'

export type ChatPaneCommandsInput = {
  t: TFunction
  pane: ChatPaneKey
  agent: ChatAgent
  conv: ChatConversation | null
  live: ChatLive
  state: ChatPaneState
  actions: ChatPaneActions
  catalog: ChatState['catalogs'][string] | undefined
  workCwd: string
  models: MenuOption[]
  modes: MenuOption[]
  effortChoices: MenuOption[]
  pickModel: (model: string) => void
  pushToast: ReturnType<typeof useUiStore.getState>['pushToast']
  setMcpOpen: (open: boolean) => void
  setHistoryRequest: Dispatch<SetStateAction<number>>
  exportMarkdown: () => Promise<void>
  rewindTo: (messageId: string) => Promise<void>
  compactCodex: () => void
  signIn: () => void
  openFolder: (opener: (path: string) => Promise<void>) => void
  openInTerminal: () => Promise<void>
  runInTerminal: TerminalRunner | null
}

/** The pane's slash commands: local ones first, then the agent's own and Codex skills. */
export function chatPaneCommands({
  t,
  pane,
  agent,
  conv,
  live,
  state,
  actions,
  catalog,
  workCwd,
  models,
  modes,
  effortChoices,
  pickModel,
  pushToast,
  setMcpOpen,
  setHistoryRequest,
  exportMarkdown,
  rewindTo,
  compactCodex,
  signIn,
  openFolder,
  openInTerminal,
  runInTerminal,
}: ChatPaneCommandsInput): SlashCommand[] {
  const runOption = (
    command: string,
    options: MenuOption[],
    value: string,
    apply: (v: string) => void,
  ) => {
    const needle = value.trim().toLowerCase()
    if (!needle) return
    const exact = options.find(
      (option) => option.value.toLowerCase() === needle || option.label.toLowerCase() === needle,
    )
    const matches = matchOptions(options, value)
    const picked = exact ?? (matches.length === 1 ? matches[0] : undefined)
    if (picked) apply(picked.value)
    else
      pushToast({ title: t('chatMode.slash.noMatch', { command, value: value.trim() }), body: '' })
  }

  const lastUserMessage = [...(conv?.messages ?? [])]
    .reverse()
    .find((message) => message.role === 'user')

  const lastReply = [...(conv?.messages ?? [])]
    .reverse()
    .find((message) => message.role === 'assistant')
  const lastReplyText =
    lastReply?.role === 'assistant'
      ? lastReply.blocks
          .flatMap((block) => (block.kind === 'text' ? [block.text] : []))
          .join(PARAGRAPH_BREAK)
          .trim()
      : ''

  const localCommands: SlashCommand[] = [
    {
      name: 'new',
      description: t('chatMode.slash.new'),
      run: () => actions.newConversation(pane),
    },
    {
      name: 'clear',
      aliases: ['reset'],
      description: t('chatMode.slash.clear'),
      run: () => actions.newConversation(pane),
    },
    {
      name: 'model',
      description: t('chatMode.slash.model'),
      options: models,
      run: (value) => runOption('model', models, value, pickModel),
    },
    ...(effortChoices.length > 0
      ? [
          {
            name: 'effort',
            description: t('chatMode.slash.effort'),
            options: effortChoices,
            run: (value: string) =>
              runOption('effort', effortChoices, value, (level) => actions.setEffort(pane, level)),
          },
        ]
      : []),
    {
      name: 'permissions',
      aliases: agent === 'codex' ? ['approvals', 'mode'] : ['mode'],
      description: t('chatMode.slash.permissions'),
      options: modes,
      run: (value) =>
        runOption('permissions', modes, value, (mode) =>
          actions.setPermissionMode(pane, mode as ChatPermissionMode),
        ),
    },
    {
      name: 'plan',
      description: t('chatMode.slash.plan'),
      run: () => actions.setPermissionMode(pane, 'plan'),
    },
    // The same words for every agent that can plan: the orchestrator's own instructions say how.
    ...(agent !== 'opencode' && useProjectsStore.getState().preferences.enabledFeatures.orchestrator
      ? [
          {
            name: 'orchestrate',
            description: t('chatMode.slash.orchestrate'),
            hint: t('chatMode.slash.orchestrateHint'),
            run: (value: string) => {
              const task = value.trim() || t('chatMode.slash.orchestrateThis')
              void actions.send(
                pane,
                `${t('chatMode.slash.orchestratePrompt')}${PARAGRAPH_BREAK}${task}`,
              )
            },
          },
        ]
      : []),
    {
      name: 'mcp',
      aliases: ['agents', 'skills', 'help'],
      description: t('chatMode.slash.tools'),
      run: () => setMcpOpen(true),
    },
    ...(agent === 'claude' && workCwd ? [reloadPluginsCommand(t, conv?.id ?? null, workCwd)] : []),
    ...(typeof pane === 'string'
      ? [
          {
            name: 'resume',
            description: t('chatMode.slash.resume'),
            run: () => setHistoryRequest((value) => value + 1),
          },
        ]
      : []),
    ...(conv
      ? [
          {
            name: 'rename',
            description: t('chatMode.slash.rename'),
            hint: t('chatMode.slash.renameHint'),
            run: (value: string) => {
              if (value.trim()) actions.rename(conv.id, value)
            },
          },
        ]
      : []),
    ...(conv && conv.messages.length > 0
      ? [
          {
            name: 'export',
            description: t('chatMode.slash.export'),
            run: () => void exportMarkdown(),
          },
        ]
      : []),
    ...(lastUserMessage && !live.busy
      ? [
          {
            name: 'rewind',
            description: t('chatMode.slash.rewind'),
            run: () => void rewindTo(lastUserMessage.id),
          },
        ]
      : []),
    ...(conv && agent === 'codex' && conv.sessionId
      ? [
          {
            name: 'compact',
            description: t('chatMode.slash.compact'),
            run: () => compactCodex(),
          },
        ]
      : []),
    ...((conv?.projectId ?? useProjectsStore.getState().activeProjectId)
      ? [
          {
            name: 'login',
            description: t('chatMode.slash.login', { agent: agentName(t, agent) }),
            run: () => signIn(),
          },
        ]
      : []),
    ...(workCwd
      ? [
          {
            name: 'code',
            description: t('chatMode.slash.code'),
            run: () => openFolder(openInVscode),
          },
          {
            name: 'folder',
            description: t('chatMode.slash.folder'),
            run: () => openFolder(openInFileExplorer),
          },
          {
            name: 'shell',
            description: t('chatMode.slash.shell'),
            run: () => void openQuickShell(quickShellTarget(conv, state.draftTarget)),
          },
        ]
      : []),
    ...(lastReplyText
      ? [
          {
            name: 'copy',
            description: t('chatMode.copyReply'),
            run: () =>
              void navigator.clipboard
                .writeText(lastReplyText)
                .then(() => pushToast({ title: t('chatMode.slash.copied'), body: '' })),
          },
        ]
      : []),
    ...(conv
      ? [
          {
            name: 'exit',
            aliases: ['quit'],
            description: t('chatMode.slash.exit'),
            run: () => void actions.release(conv.id),
          },
        ]
      : []),
    ...(conv?.sessionId && conv.projectId
      ? [
          {
            name: 'terminal',
            description: t('chatMode.openInTerminal'),
            run: () => void openInTerminal(),
          },
        ]
      : []),
  ]
  const localNames = new Set(
    localCommands.flatMap((command) => [command.name, ...(command.aliases ?? [])]),
  )
  const listed =
    agent === 'opencode'
      ? state.openCodeCommands[workCwd]
      : typeof catalog === 'object'
        ? catalog.commands
        : undefined
  const agentCommands: SlashCommand[] = listed
    ? agentSlashCommands(listed, localNames, runInTerminal, (description) =>
        t('chatMode.slash.inTerminal', { description }),
      )
    : []
  const codexCommands: SlashCommand[] =
    agent === 'codex'
      ? (state.codexSkills ?? []).map((skill) => ({
          name: skill.name,
          description: skill.description,
          insert: `$${skill.name} `,
        }))
      : []
  const commands = [...localCommands, ...agentCommands, ...codexCommands]
  return commands
}
