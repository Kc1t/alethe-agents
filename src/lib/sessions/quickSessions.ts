import { useChatStore } from '../../stores/chatStore'
import { getProjectDefaultCwd, useProjectsStore } from '../../stores/projectsStore'
import { useUiStore } from '../../stores/uiStore'
import { agentLabel } from '../agents/agentProviders'
import { getLocale, translate } from '../i18n'
import { activeProjectGrid, DEFAULT_GRID_ID } from '../layout/projectGrids'
import type { ChatAgent, Project } from '../types'

export function visibleGridId(project: Project): string | undefined {
  const id = activeProjectGrid(project).id
  return id === DEFAULT_GRID_ID ? undefined : id
}

export function openChatPane(
  projectId: string,
  options: { agent?: ChatAgent; model?: string; cwd?: string; gridId?: string } = {},
): void {
  const projects = useProjectsStore.getState()
  const project = projects.projects.find((item) => item.id === projectId)
  if (!project) return
  const chat = useChatStore.getState()
  const cwd = options.cwd || getProjectDefaultCwd(project, projects.projects)
  const conversationId = chat.createConversation({
    agent: options.agent ?? chat.draftAgent,
    model: options.model,
    cwd,
    projectId,
  })
  projects.createChatPane(projectId, {
    conversationId,
    name: translate(getLocale(), 'chatMode.new'),
    cwd,
    gridId: options.gridId ?? visibleGridId(project),
  })
  useUiStore.getState().setActiveView('workspace')
}

export function duplicateTerminal(projectId: string, terminalId: string): boolean {
  const projects = useProjectsStore.getState()
  const project = projects.projects.find((item) => item.id === projectId)
  const terminal = project?.terminals.find((item) => item.id === terminalId)
  if (!project || !terminal) return false
  if (terminal.kind === 'chat') {
    const conv = useChatStore
      .getState()
      .conversations.find((item) => item.id === terminal.chatConversationId)
    openChatPane(projectId, {
      agent: conv?.agent,
      model: conv?.model,
      cwd: conv?.cwd ?? terminal.cwd,
      gridId: terminal.gridId,
    })
    return true
  }
  if (terminal.kind && terminal.kind !== 'terminal') return false
  const tab = terminal.tabs.find((item) => item.id === terminal.activeTabId) ?? terminal.tabs[0]
  if (!tab) return false
  void projects
    .createAgentTerminal(projectId, {
      name: terminal.customName ? terminal.name : agentLabel(tab.type),
      gridId: terminal.gridId,
      cwd: tab.cwd || terminal.cwd,
      firstTab: {
        type: tab.type,
        cwd: tab.cwd || terminal.cwd,
        extraArgs: tab.extraArgs?.slice(),
        runAsAdmin: tab.runAsAdmin,
        runtimeProfile: tab.runtimeProfile,
      },
    })
    .catch((error) => {
      useUiStore.getState().pushToast({
        title: translate(getLocale(), 'term.repeatCreationFailed'),
        body: String(error),
      })
    })
  return true
}
