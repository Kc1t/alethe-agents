import type { TFunction } from '../../lib/i18n'
import type { ChatAgent, ChatConversation } from '../../lib/types'
import { useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { agentName } from './chatOptions'
import type { TerminalRunner } from './slashCommands'

const TERMINAL_NAME_CHARS = 32

export type ChatTerminalActions = {
  openInTerminal: (initialInput?: string) => Promise<void>
  runInTerminal: TerminalRunner | null
  signIn: () => void
}

function showWorkspace(): void {
  const ui = useUiStore.getState()
  ui.setLeftSidebarTab('projects')
  ui.setActiveView('workspace')
}

export function chatTerminalActions({
  t,
  agent,
  conv,
  workCwd,
  release,
}: {
  t: TFunction
  agent: ChatAgent
  conv: ChatConversation | null
  workCwd: string
  release: (conversationId: string) => Promise<void>
}): ChatTerminalActions {
  const openInTerminal = async (initialInput?: string) => {
    if (!conv?.sessionId || !conv.projectId) return
    const projectsState = useProjectsStore.getState()
    const created = projectsState.createTerminal(conv.projectId, {
      name: conv.title.slice(0, TERMINAL_NAME_CHARS),
      cwd: conv.cwd,
      firstTab: { type: conv.agent, cwd: conv.cwd, initialInput },
    })
    projectsState.setSubTabSessionId(
      conv.projectId,
      created.id,
      created.activeTabId,
      conv.sessionId,
    )
    projectsState.setActiveProject(conv.projectId)
    await release(conv.id)
    showWorkspace()
  }

  const projectId = conv?.projectId ?? useProjectsStore.getState().activeProjectId
  const runInTerminal: TerminalRunner | null =
    agent === 'claude' && projectId
      ? (input, withSession) => {
          if (withSession && conv?.sessionId && conv.projectId) {
            void openInTerminal(input)
            return
          }
          const projectsState = useProjectsStore.getState()
          const cwd = workCwd || conv?.cwd || ''
          projectsState.createTerminal(projectId, {
            name: input.slice(0, TERMINAL_NAME_CHARS),
            cwd,
            firstTab: { type: 'claude', cwd, initialInput: input },
          })
          projectsState.setActiveProject(projectId)
          showWorkspace()
        }
      : null

  const signIn = () => {
    const projectsState = useProjectsStore.getState()
    const target = conv?.projectId ?? projectsState.activeProjectId
    if (!conv || !target) return
    projectsState.createTerminal(target, {
      name: t('chatMode.signIn', { agent: agentName(t, conv.agent) }).slice(0, TERMINAL_NAME_CHARS),
      cwd: conv.cwd,
      firstTab: { type: conv.agent, cwd: conv.cwd },
    })
    projectsState.setActiveProject(target)
    showWorkspace()
  }

  return { openInTerminal, runInTerminal, signIn }
}
